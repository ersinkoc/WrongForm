import { v } from '@oxog/vld'
import { exportScheduleIdSchema, responseExportRequestSchema, submissionAssigneeIdSchema } from '@wrongform/builder-core/query'
import { Outbox, tenantIdSchema, WfError } from '@wrongform/kernel'
import type { CronScheduleClock, DatabasePools, PluginJobQueue, WorkerJobQueue, WrongformKernel } from '@wrongform/kernel'
import { withTenantJobPlacement } from '../tenancy/job-placement.js'
import type { TenantJobAssignment } from '../tenancy/job-placement.js'
import { enqueueResponseExport, planResponseExport } from './export-request.js'
import { requireExportJobAccess } from './job-access.js'

const userId = submissionAssigneeIdSchema
const due = v.strictObject({ tenantId: tenantIdSchema, id: exportScheduleIdSchema, nextAt: v.date() })
const storedSchedule = v.strictObject({
  formId: v.string(), createdBy: userId, cron: v.string(), timeZone: v.string(), format: v.string(), query: v.record(v.unknown()),
  recipientIds: v.array(userId).min(1).max(20),
})
const member = v.strictObject({ id: userId, locale: v.string() })
const queueName = 'core.exports.dispatchSchedules'
const trigger = v.strictObject({ kind: v.literal('cron') })
const batchSize = 100
const scheduledBacklogLimit = 100

function unavailable(error: unknown): string | undefined {
  if (!(error instanceof WfError)) return
  const { code } = error
  switch (code) {
    case 'auth.forbidden': case 'tenant.suspended': case 'tenant.not_found': case 'forms.not_found':
    case 'workspace.not_found': case 'conflict.form_not_published': case 'plugin.unavailable': case 'validation.export_columns': case 'validation.submission_query':
      return code
  }
}

type ScheduleKernel = Pick<WrongformKernel, 'events' | 'registries' | 'isCurrentPlugin'>

export function createExportScheduleDispatcher({ database, kernel, clock, storageAvailable, report, assignment }: {
  readonly database: DatabasePools
  readonly kernel: ScheduleKernel
  readonly clock: CronScheduleClock
  readonly storageAvailable: boolean
  readonly report: () => void
  readonly assignment?: TenantJobAssignment
}) {
  const transactionalEvents = kernel.events.outbox
  if (!transactionalEvents) throw new WfError('server.infrastructure_unavailable', 'Export schedules require the event outbox')
  const outbox = assignment ? new Outbox(database, kernel.events.catalog) : transactionalEvents
  const primary = assignment?.primary ?? database

  function dispatchOne({ tenantId, id }: v.infer<typeof due>, now: Date, signal: AbortSignal) {
    return withTenantJobPlacement(database, assignment, tenantId, async (sql, authority) => {
      const tx = outbox.bind(sql, { tenantId, requestId: id, actor: { kind: 'system' }, now })
      const policy = sql === authority ? tx : authority
      const [row] = await tx.query(`
        SELECT form_id AS "formId", created_by AS "createdBy", cron, time_zone AS "timeZone", format, query, recipient_ids AS "recipientIds"
        FROM core.export_schedules WHERE tenant_id = $1 AND id = $2 AND enabled AND next_at <= $3
        FOR UPDATE SKIP LOCKED
      `, [tenantId, id, now])
      if (!row) return false
      const schedule = storedSchedule.parse(row)
      const next = clock.nextCronOccurrence(schedule.cron, schedule.timeZone, now)
      if (!next) throw new WfError('validation.export_schedule_cron', 'The schedule must have a valid next occurrence')
      let queuedCount = 0
      let failureCode: string | null = null
      const parsed = responseExportRequestSchema.safeParse({ ...schedule.query, format: schedule.format })
      if (!parsed.success || parsed.data.ids) failureCode = 'validation.export_schedule_query'
      else {
        const { format, ...query } = parsed.data
        const origin = { tenantId, requestId: id, now, locale: 'en', actor: { kind: 'user', id: schedule.createdBy } as const }
        try {
          const access = await requireExportJobAccess(primary, tx, origin, schedule.formId, policy)
          const plan = await planResponseExport(tx, kernel, tenantId, access.form, origin.locale, format, query, storageAvailable, undefined, policy)
          const recipients = await policy.query(`
            SELECT user_id AS id, locale FROM core.tenant_member_directory
            WHERE tenant_id = $1 AND user_id = ANY($2::text[]) AND status = 'active' AND user_active ORDER BY user_id
          `, [tenantId, schedule.recipientIds])
          const eligible: v.infer<typeof member>[] = []
          for (const raw of recipients) {
            signal.throwIfAborted()
            const recipient = member.parse(raw)
            const scope = { ...origin, actor: { kind: 'user', id: recipient.id } as const, locale: recipient.locale }
            try { await requireExportJobAccess(primary, tx, scope, schedule.formId, policy) } catch (error) {
              if (unavailable(error)) continue
              throw error
            }
            eligible.push(recipient)
          }
          if (eligible.length) {
            const [lock] = await tx.query(`SELECT pg_try_advisory_xact_lock(
              hashtextextended('wrongform:scheduled-export-capacity:' || $1::text, 0)) AS acquired`, [tenantId])
            if (lock?.acquired !== true) return false
            const [pending] = await tx.query(`SELECT count(*)::int AS count FROM (
              SELECT 1 FROM core.exports WHERE tenant_id = $1 AND status IN ('queued', 'running') LIMIT $2
            ) jobs`, [tenantId, scheduledBacklogLimit])
            if (v.number().int().parse(pending?.count) + eligible.length > scheduledBacklogLimit) return false
            for (const { id: user, locale } of eligible) {
              signal.throwIfAborted()
              await enqueueResponseExport(tx, plan, { ...origin, actor: { kind: 'user', id: user }, locale })
              queuedCount++
            }
          }
          if (queuedCount === 0) failureCode = 'export.no_recipients'
        } catch (error) {
          const code = unavailable(error)
          if (!code) throw error
          failureCode = code
        }
      }
      signal.throwIfAborted()
      await tx.query(`
        UPDATE core.export_schedules SET next_at = $3, last_run_at = $4, last_queued_count = $5,
          last_failure_code = $6, updated_at = $4 WHERE tenant_id = $1 AND id = $2
      `, [tenantId, id, next, now, queuedCount, failureCode])
      await tx.emit('export.schedule_fired', { queuedCount, failureCode }, { subject: { type: 'export_schedule', id } })
      signal.throwIfAborted()
      return true
    })
  }

  return {
    async dispatchDue(now: Date, signal: AbortSignal) {
      let count = 0
      let position: Pick<v.infer<typeof due>, 'id' | 'nextAt'> | undefined
      for (;;) {
        signal.throwIfAborted()
        const placement = assignment ? 'AND s.tenant_id = $5'
          : "AND EXISTS (SELECT 1 FROM core.tenants t WHERE t.id = s.tenant_id AND t.db_target = 'shared')"
        const candidates = await database.withPlatform('jobs', tx => tx.query(`
          SELECT s.tenant_id AS "tenantId", s.id, s.next_at AS "nextAt" FROM core.export_schedules s
          WHERE s.enabled AND s.next_at <= $1 AND ($2::timestamptz IS NULL OR (s.next_at,s.id) > ($2,$3::text))
            ${placement}
          ORDER BY s.next_at, s.id LIMIT $4
        `, [now, position?.nextAt ?? null, position?.id ?? '', batchSize, ...(assignment ? [assignment.tenantId] : [])]))
        for (const raw of candidates) {
          signal.throwIfAborted()
          const entry = due.parse(raw)
          position = entry
          try { if (await dispatchOne(entry, now, signal)) count++ } catch {
            signal.throwIfAborted()
            report()
          }
        }
        if (candidates.length < batchSize) return count
      }
    },
  }
}

type ScheduleQueue = Pick<PluginJobQueue, 'configureCron' | 'work'> & Pick<WorkerJobQueue, 'ensureQueue'>

export async function startExportScheduleWorker(queue: ScheduleQueue, dispatcher: ReturnType<typeof createExportScheduleDispatcher>,
  database: Pick<DatabasePools, 'withPlatform'>) {
  await queue.ensureQueue(queueName)
  await queue.configureCron(queueName, '* * * * *', 'core')
  return queue.work(queueName, async ({ data, signal }) => {
    trigger.parse(data)
    signal.throwIfAborted()
    const [time] = await database.withPlatform('jobs', tx => tx.query('SELECT clock_timestamp() AS now'))
    await dispatcher.dispatchDue(v.date().parse(time?.now), signal)
  })
}

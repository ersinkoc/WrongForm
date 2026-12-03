import { v } from '@oxog/vld'
import { responseExportRequestSchema } from '@wrongform/builder-core/query'
import { tenantIdSchema, WfError } from '@wrongform/kernel'
import type { CronScheduleClock, DatabasePools, PluginJobQueue, WorkerJobQueue, WrongformKernel } from '@wrongform/kernel'
import { enqueueResponseExport, planResponseExport } from './export-request.js'
import { requireExportJobAccess } from './job-access.js'

const scheduleId = v.string().regex(/^esc_[0-9A-HJKMNP-TV-Z]{26}$/u)
const userId = v.string().regex(/^usr_[0-9A-HJKMNP-TV-Z]{26}$/u)
const due = v.strictObject({ tenantId: tenantIdSchema, id: scheduleId, nextAt: v.date() })
const storedSchedule = v.strictObject({
  formId: v.string(), createdBy: userId, cron: v.string(), timeZone: v.string(), format: v.string(), query: v.record(v.unknown()),
  recipientIds: v.array(userId).min(1).max(20),
})
const member = v.strictObject({ id: userId, locale: v.string() })
const queueName = 'core.exports.dispatchSchedules'
const trigger = v.strictObject({ kind: v.literal('cron') })
const batchSize = 100

function unavailable(error: unknown): string | undefined {
  if (!(error instanceof WfError)) return
  const { code } = error
  switch (code) {
    case 'auth.forbidden': case 'tenant.suspended': case 'tenant.not_found': case 'forms.not_found':
    case 'conflict.form_not_published': case 'plugin.unavailable': case 'validation.export_columns': case 'validation.submission_query':
      return code
  }
}

type ScheduleKernel = Pick<WrongformKernel, 'events' | 'registries' | 'isCurrentPlugin'>

export function createExportScheduleDispatcher({ database, kernel, clock, storageAvailable, report }: {
  readonly database: DatabasePools
  readonly kernel: ScheduleKernel
  readonly clock: CronScheduleClock
  readonly storageAvailable: boolean
  readonly report: () => void
}) {
  const transactionalEvents = kernel.events.outbox
  if (!transactionalEvents) throw new WfError('server.infrastructure_unavailable', 'Export schedules require the event outbox')
  const outbox = transactionalEvents

  function dispatchOne({ tenantId, id }: v.infer<typeof due>, now: Date, signal: AbortSignal) {
    return outbox.transaction({ tenantId, requestId: id, actor: { kind: 'system' }, now }, async tx => {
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
          const authority = await requireExportJobAccess(database, tx, origin, schedule.formId)
          const plan = await planResponseExport(tx, kernel, tenantId, authority.form, origin.locale, format, query, storageAvailable)
          const recipients = await tx.query(`
            SELECT user_id AS id, locale FROM core.tenant_member_directory
            WHERE tenant_id = $1 AND user_id = ANY($2::text[]) AND status = 'active' ORDER BY user_id
          `, [tenantId, schedule.recipientIds])
          for (const raw of recipients) {
            signal.throwIfAborted()
            const { id: user, locale } = member.parse(raw)
            const scope = { ...origin, actor: { kind: 'user', id: user } as const, locale }
            try { await requireExportJobAccess(database, tx, scope, schedule.formId) } catch (error) {
              if (unavailable(error)) continue
              throw error
            }
            await enqueueResponseExport(tx, plan, scope)
            queuedCount++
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
        const candidates = await database.withPlatform('jobs', tx => tx.query(`
          SELECT tenant_id AS "tenantId", id, next_at AS "nextAt" FROM core.export_schedules
          WHERE enabled AND next_at <= $1 AND ($2::timestamptz IS NULL OR (next_at,id) > ($2,$3::text))
          ORDER BY next_at, id LIMIT $4
        `, [now, position?.nextAt ?? null, position?.id ?? '', batchSize]))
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

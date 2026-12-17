import { v } from '@oxog/vld'
import { dashboardDefinitionSchema, dashboardIdSchema, dashboardReportRequestedSchema, dashboardReportRequestedType,
  dashboardReportScheduleSchema, Outbox, tenantIdSchema, WfError } from '@wrongform/kernel'
import type { CronScheduleClock, DatabasePools, PluginJobQueue, WorkerJobQueue, WrongformKernel } from '@wrongform/kernel'
import { effectivePluginInstallations } from '../plugins/effective-installations.js'
import { withTenantJobPlacement } from '../tenancy/job-placement.js'
import type { TenantJobAssignment } from '../tenancy/job-placement.js'
import { readDashboardReportRecipients } from './dashboard-scheduling.js'

const due = v.strictObject({ tenantId: tenantIdSchema, id: dashboardIdSchema, nextAt: v.date() })
const pending = v.strictObject({
  definition: dashboardDefinitionSchema,
  createdBy: dashboardReportRequestedSchema.shape.userId,
  schedule: dashboardReportScheduleSchema,
  scheduleRevision: dashboardReportRequestedSchema.shape.scheduleRevision,
})
const queueName = 'core.dashboards.dispatchReports'
const trigger = v.strictObject({ kind: v.literal('cron') })
const batchSize = 100
type ScheduleKernel = Pick<WrongformKernel, 'events' | 'isCurrentPlugin'>

export function createDashboardReportDispatcher({ database, kernel, clock, report, assignment }: {
  readonly database: DatabasePools
  readonly kernel: ScheduleKernel
  readonly clock: CronScheduleClock
  readonly report: () => void
  readonly assignment?: TenantJobAssignment
}) {
  const sharedOutbox = kernel.events.outbox
  if (!sharedOutbox) throw new WfError('server.infrastructure_unavailable', 'Dashboard reports require the event outbox')
  const outbox = assignment ? new Outbox(database, kernel.events.catalog) : sharedOutbox

  async function dispatchOne({ tenantId, id, nextAt }: v.infer<typeof due>, now: Date, signal: AbortSignal) {
    return withTenantJobPlacement(database, assignment, tenantId, async (sql, authority) => {
      const [tenant] = await authority.query("SELECT id FROM core.tenants WHERE id = $1 AND status = 'active' FOR SHARE", [tenantId])
      if (!tenant) return false
      const analytics = (await effectivePluginInstallations(authority, tenantId)).get('analytics')
      if (!analytics || !kernel.isCurrentPlugin?.('analytics', analytics.candidate)) return false
      const tx = outbox.bind(sql, { tenantId, requestId: id, actor: { kind: 'system' }, now })
      const [row] = await tx.query(`
        SELECT definition, created_by AS "createdBy", report_schedule AS schedule, report_schedule_revision::text AS "scheduleRevision"
        FROM plugin_analytics.dashboards WHERE tenant_id = $1 AND id = $2 AND next_report_at = $3
        FOR UPDATE SKIP LOCKED
      `, [tenantId, id, nextAt])
      if (!row) return false
      const { definition, createdBy, schedule, scheduleRevision } = pending.parse(row)
      const next = clock.nextCronOccurrence(schedule.cron, schedule.timeZone, now)
      if (!next || next <= now) throw new WfError('validation.dashboard_report_cron', 'The schedule must have a valid next occurrence')
      const recipients = await readDashboardReportRecipients(authority, tenantId, { definition, createdBy }, schedule.recipients)
      for (const userId of recipients) {
        signal.throwIfAborted()
        await tx.emit(dashboardReportRequestedType, { userId, dueAt: nextAt.toISOString(), scheduleRevision },
          { subject: { type: 'dashboard', id } })
      }
      signal.throwIfAborted()
      await tx.query('UPDATE plugin_analytics.dashboards SET next_report_at = $3 WHERE tenant_id = $1 AND id = $2', [tenantId, id, next])
      return true
    })
  }

  return {
    async dispatchDue(now: Date, signal: AbortSignal) {
      signal.throwIfAborted()
      const [installed] = await database.withPlatform('jobs', tx =>
        tx.query("SELECT to_regclass('plugin_analytics.dashboards') IS NOT NULL AS ready"))
      if (installed?.ready !== true) return 0
      let dispatched = 0
      let position: Pick<v.infer<typeof due>, 'id' | 'nextAt'> | undefined
      for (;;) {
        signal.throwIfAborted()
        const placement = assignment ? 'AND d.tenant_id = $5'
          : "AND EXISTS (SELECT 1 FROM core.tenants t WHERE t.id = d.tenant_id AND t.status = 'active' AND t.db_target = 'shared')"
        const candidates = await database.withPlatform('jobs', tx => tx.query(`
          SELECT d.tenant_id AS "tenantId", d.id, d.next_report_at AS "nextAt" FROM plugin_analytics.dashboards d
          WHERE d.next_report_at <= $1 AND ($2::timestamptz IS NULL OR (d.next_report_at, d.id) > ($2, $3::text))
            ${placement}
          ORDER BY d.next_report_at, d.id LIMIT $4
        `, [now, position?.nextAt ?? null, position?.id ?? '', batchSize, ...(assignment ? [assignment.tenantId] : [])]))
        for (const raw of candidates) {
          signal.throwIfAborted()
          const entry = due.parse(raw)
          position = entry
          try { if (await dispatchOne(entry, now, signal)) dispatched++ } catch {
            signal.throwIfAborted()
            report()
          }
        }
        if (candidates.length < batchSize) return dispatched
      }
    },
  }
}

type ScheduleQueue = Pick<PluginJobQueue, 'configureCron' | 'work'> & Pick<WorkerJobQueue, 'ensureQueue'>

export async function startDashboardReportDispatcher(queue: ScheduleQueue, dispatcher: ReturnType<typeof createDashboardReportDispatcher>,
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

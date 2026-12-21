import { v } from '@oxog/vld'
import { tenantIdSchema, WfError } from '@wrongform/kernel'
import type { DatabasePools, PluginJobQueue, TenantContentRouter, WorkerJobQueue } from '@wrongform/kernel'

const name = 'core.analytics.rollup'
const tenantBatchSize = 100
const maxDaysPerTenant = 32
const cronPayload = v.strictObject({ kind: v.literal('cron') })
const tenants = v.array(v.strictObject({ id: tenantIdSchema }))
type Queue = Pick<PluginJobQueue, 'configureCron' | 'work'> & Pick<WorkerJobQueue, 'ensureQueue'>

export async function startAnalyticsRollupWorker(queue: Queue, database: DatabasePools, enabled: boolean,
  content?: Pick<TenantContentRouter, 'write'>) {
  if (!enabled) {
    await queue.configureCron(name, null, 'core')
    return async () => {}
  }
  await queue.ensureQueue(name)
  await queue.configureCron(name, '10 3 * * *', 'core')
  return queue.work(name, async ({ data, signal }) => {
    cronPayload.parse(data)
    const cutoff = new Date().toISOString().slice(0, 10)
    let after = ''
    let failures = 0
    for (;;) {
      signal.throwIfAborted()
      const batch = tenants.parse(await database.withPlatform('tenancy', sql => sql.query(
        "SELECT id FROM core.tenants WHERE id > $1 AND status = 'active' ORDER BY id LIMIT $2", [after, tenantBatchSize],
      )))
      for (const { id } of batch) {
        after = id
        try {
          for (let day = 0; day < maxDaysPerTenant; day++) {
            signal.throwIfAborted()
            const processed = await database.withTenant(id, authority => {
              const rollUp = async (tx: typeof authority) => {
                const [row] = await tx.query('SELECT plugin_analytics.roll_up_next_day($1, $2::date) IS NOT NULL AS processed',
                  [id, cutoff])
                return v.boolean().parse(row?.processed)
              }
              return content ? content.write(id, authority, rollUp) : rollUp(authority)
            })
            if (!processed) break
          }
        } catch {
          signal.throwIfAborted()
          failures++
        }
      }
      if (batch.length < tenantBatchSize) break
    }
    if (failures) throw new WfError('db.analytics_rollup_failed', 'Analytics totals could not be calculated for every organization', { failures })
  })
}

const retentionName = 'core.analytics.retention'

export async function startAnalyticsEventRetentionWorker(queue: Queue, database: DatabasePools,
  retention: unknown, content?: Pick<TenantContentRouter, 'write'>): Promise<() => Promise<void>> {
  if (typeof retention !== 'function') {
    await queue.configureCron(retentionName, null, 'core')
    return async () => {}
  }
  return (retention as (queue: Queue, database: DatabasePools,
    content?: Pick<TenantContentRouter, 'write'>) => Promise<() => Promise<void>>)(queue, database, content)
}

import { v } from '@oxog/vld'

export interface SqlExecutor {
  query(statement: string, parameters?: readonly unknown[]): Promise<readonly Record<string, unknown>[]>
}

export interface Job {
  readonly data: unknown
  readonly signal: AbortSignal
}

export interface Queue {
  ensureQueue(name: string): Promise<void>
  configureCron(name: string, cron: string | null, scope: 'plugin' | 'core'): Promise<void>
  work(name: string, run: (job: Job) => Promise<void>): Promise<() => Promise<void>>
}

export interface Databases {
  withPlatform<Value>(operation: string, run: (sql: SqlExecutor) => Promise<Value>): Promise<Value>
  withTenant<Value>(tenantId: string, run: (authority: SqlExecutor) => Promise<Value>): Promise<Value>
}

export interface ContentRouter {
  write<Value>(tenantId: string, authority: SqlExecutor, run: (sql: SqlExecutor) => Promise<Value>): Promise<Value>
}

export const analyticsRetentionSettings = v.strictObject({
  enabled: v.boolean().meta({ title: 'Purge raw analytics events after 90 days' }).default(false),
})

const name = 'core.analytics.retention'
const cronPayload = v.strictObject({ kind: v.literal('cron') })
const tenants = v.array(v.strictObject({ id: v.string().min(1) }))
const purgeBatches = v.array(v.strictObject({ day: v.string(), deleted: v.number() }))
const retentionDays = 90
const millisecondsPerDay = 86_400_000
const tenantBatchSize = 100
const maxBatchesPerTenant = 256
const batchLimit = 1000

export async function startAnalyticsEventRetentionWorker(queue: Queue, database: Databases, enabled: boolean,
  content?: Pick<ContentRouter, 'write'>): Promise<() => Promise<void>> {
  if (!enabled) {
    await queue.configureCron(name, null, 'core')
    return async () => {}
  }
  await queue.ensureQueue(name)
  await queue.configureCron(name, '40 3 * * *', 'core')
  return queue.work(name, async ({ data, signal }) => {
    cronPayload.parse(data)
    const cutoff = new Date(Date.now() - retentionDays * millisecondsPerDay).toISOString().slice(0, 10)
    let after = ''
    let failures = 0
    for (;;) {
      signal.throwIfAborted()
      const batch = tenants.parse(await database.withPlatform('tenancy', sql => sql.query(
        "SELECT id FROM core.tenants WHERE id > $1 AND status = 'active' ORDER BY id LIMIT $2", [after, tenantBatchSize])))
      for (const { id } of batch) {
        after = id
        try {
          await database.withTenant(id, authority => {
            let afterDay: string | null = null
            const purge = (sql: SqlExecutor) => sql.query(
              'SELECT day::text AS day, deleted FROM plugin_analytics.purge_expired_events($1, $2::date, $3, $4::date)',
              [id, cutoff, batchLimit, afterDay])
            const run = async (sql: SqlExecutor) => {
              for (let attempt = 0; attempt < maxBatchesPerTenant; attempt++) {
                signal.throwIfAborted()
                const rows = purgeBatches.parse(await purge(sql))
                const [row] = rows
                if (!row) break
                if (row.deleted < batchLimit) afterDay = row.day
              }
            }
            return content ? content.write(id, authority, run) : run(authority)
          })
        } catch {
          signal.throwIfAborted()
          failures++
        }
      }
      if (batch.length < tenantBatchSize) break
    }
    if (failures) throw new Error('Analytics event retention could not be completed for every organization')
  })
}

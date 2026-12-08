import { v } from '@oxog/vld'
import { tenantIdSchema } from '@wrongform/kernel'
import type { DatabasePools, PluginJobQueue, TenantResponseKeyStore, WorkerJobQueue } from '@wrongform/kernel'
import { rewriteProtectedResponseBatch } from './rewrite-protected-values.js'

const name = 'core.submission.rewrite-encryption'
const cron = '17 * * * *'
const tenantsPerPage = 100
const responsesPerBatch = 100
const batchesPerTenant = 10
const cronPayload = v.strictObject({ kind: v.literal('cron') })

type Database = Pick<DatabasePools, 'withTenant' | 'withPlatform'>
type Queue = Pick<PluginJobQueue, 'configureCron' | 'work'> & Pick<WorkerJobQueue, 'ensureQueue'>
type Keys = Pick<TenantResponseKeyStore, 'current' | 'forVersion'>

export async function startResponseKeyMaintenance(queue: Queue, database: Database, keys: Keys, reportFailure: () => void) {
  await queue.ensureQueue(name)
  await queue.configureCron(name, cron, 'core')
  return queue.work(name, async ({ data, signal }) => {
    cronPayload.parse(data)
    let after = ''
    for (;;) {
      signal.throwIfAborted()
      const tenants = await database.withPlatform('jobs', tx => tx.query(`
        SELECT k.tenant_id FROM core.encryption_keys k
        WHERE k.retired_at IS NULL AND k.tenant_id > $1 AND EXISTS (
          SELECT 1 FROM core.submissions s WHERE s.tenant_id = k.tenant_id AND s.key_version < k.version
        )
        ORDER BY k.tenant_id LIMIT $2
      `, [after, tenantsPerPage]))
      for (const tenant of tenants) {
        after = tenantIdSchema.parse(tenant.tenant_id)
        try {
          for (let batch = 0; batch < batchesPerTenant; batch += 1) {
            signal.throwIfAborted()
            const rewritten = await rewriteProtectedResponseBatch(database, keys, after, responsesPerBatch)
            if (rewritten < responsesPerBatch) break
          }
        } catch {
          signal.throwIfAborted()
          reportFailure()
        }
      }
      if (tenants.length < tenantsPerPage) return
    }
  })
}

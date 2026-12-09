import { v } from '@oxog/vld'
import { tenantIdSchema } from '@wrongform/kernel'
import type { DatabasePools, EventCatalog, PluginJobQueue, TenantResponseKeyStore, WorkerJobQueue } from '@wrongform/kernel'
import type { TenantJobAssignment } from '../tenancy/job-placement.js'
import { rewriteAssignedResponseBatch, rewriteProtectedResponseBatch } from './rewrite-protected-values.js'

const name = 'core.submission.rewrite-encryption'
const cron = '17 * * * *'
const tenantsPerPage = 100
const responsesPerBatch = 100
const batchesPerTenant = 10
const cronPayload = v.strictObject({ kind: v.literal('cron') })
type Database = Pick<DatabasePools, 'withTenant' | 'withPlatform'>

type Queue = Pick<PluginJobQueue, 'configureCron' | 'work'> & Pick<WorkerJobQueue, 'ensureQueue'>
type Keys = Pick<TenantResponseKeyStore, 'current' | 'forVersion'>

export async function startResponseKeyMaintenance(queue: Queue, database: Database, keys: Keys, reportFailure: () => void,
  assigned?: { readonly assignment: TenantJobAssignment; readonly catalog: EventCatalog }) {
  async function rewrite(tenantId: string, signal: AbortSignal) {
    try {
      for (let batch = 0; batch < batchesPerTenant; batch += 1) {
        signal.throwIfAborted()
        const rewritten = assigned
          ? await rewriteAssignedResponseBatch(database, keys, assigned.assignment, assigned.catalog, responsesPerBatch)
          : await rewriteProtectedResponseBatch(database, keys, tenantId, responsesPerBatch)
        if (rewritten < responsesPerBatch) return
      }
    } catch {
      signal.throwIfAborted()
      reportFailure()
    }
  }
  await queue.ensureQueue(name)
  await queue.configureCron(name, cron, 'core')
  return queue.work(name, async ({ data, signal }) => {
    cronPayload.parse(data)
    if (assigned) return rewrite(assigned.assignment.tenantId, signal)
    let after = ''
    for (;;) {
      signal.throwIfAborted()
      const tenants = await database.withPlatform('jobs', tx => tx.query(`
        SELECT k.tenant_id FROM core.encryption_keys k
        JOIN core.tenants t ON t.id = k.tenant_id AND t.db_target = 'shared'
        WHERE k.retired_at IS NULL AND k.tenant_id > $1 AND EXISTS (
          SELECT 1 FROM core.submissions s WHERE s.tenant_id = k.tenant_id AND s.key_version < k.version
        )
        ORDER BY k.tenant_id LIMIT $2
      `, [after, tenantsPerPage]))
      for (const tenant of tenants) {
        after = tenantIdSchema.parse(tenant.tenant_id)
        await rewrite(after, signal)
      }
      if (tenants.length < tenantsPerPage) return
    }
  })
}

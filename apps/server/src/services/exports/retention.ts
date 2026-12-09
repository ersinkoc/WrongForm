import { v } from '@oxog/vld'
import { appendAudit, Outbox, tenantIdSchema } from '@wrongform/kernel'
import type { DatabasePools, EventCatalog, PluginJobQueue, SqlExecutor, WorkerJobQueue } from '@wrongform/kernel'
import { respondentFileIdSchema } from '../files/tus-protocol.js'
import { uploadStorageFor, uploadStorageNames } from '../files/upload-records.js'
import type { UploadStorage, UploadStorageSelection } from '../files/upload-records.js'
import { withTenantJobPlacement } from '../tenancy/job-placement.js'
import type { TenantJobAssignment } from '../tenancy/job-placement.js'
import { exportIdSchema, exportRetentionMs } from './export-query.js'

const queueName = 'core.exports.removeExpired'
const batchSize = 100
const jobPayload = v.strictObject({ kind: v.literal('cron') })
const candidateRow = v.strictObject({ fileId: respondentFileIdSchema, tenantId: tenantIdSchema, adapter: v.string(), expiry: v.string() })
const storageRow = v.strictObject({ exportId: exportIdSchema, storageKey: v.string() })
type Queue = Pick<PluginJobQueue, 'configureCron' | 'work'> & Pick<WorkerJobQueue, 'ensureQueue'>
type AssignedCleanup = { readonly assignment: TenantJobAssignment; readonly catalog: EventCatalog }

const expiredExports = `
  FROM core.files f
  JOIN core.exports e ON e.tenant_id = f.tenant_id AND e.file_id = f.id AND e.id = f.owner_id
  JOIN core.tenants t ON t.id = f.tenant_id
  WHERE f.owner_type = 'export' AND f.status = 'clean' AND e.status = 'ready'
    AND f.expires_at <= $1 AND e.completed_at <= $2
`

async function removeExpiredExport(database: DatabasePools, storage: UploadStorage, tenantId: string, fileId: string,
  cutoff: Date, completedBefore: Date, signal: AbortSignal,
  assigned: { readonly assignment: TenantJobAssignment; readonly outbox: Outbox } | undefined) {
  async function remove(tx: SqlExecutor) {
    const [row] = await tx.query(`
      SELECT e.id AS "exportId", f.storage_key AS "storageKey" ${expiredExports}
      AND f.tenant_id = $3 AND f.id = $4 AND f.adapter = $5 AND ($6::boolean OR t.db_target = 'shared')
      FOR UPDATE OF e, f SKIP LOCKED FOR SHARE OF t SKIP LOCKED
    `, [cutoff, completedBefore, tenantId, fileId, storage.name, assigned !== undefined])
    if (!row) return
    const { exportId, storageKey } = storageRow.parse(row)
    await tx.query(`UPDATE core.files SET status = 'deleted'
      WHERE tenant_id = $1 AND id = $2 AND owner_type = 'export' AND owner_id = $3`, [tenantId, fileId, exportId])
    const subject = { type: 'export', id: exportId }
    if (assigned) {
      const events = assigned.outbox.bind(tx, { tenantId, actor: { kind: 'system' }, requestId: exportId, now: cutoff })
      await events.emit('export.output_expired', { fileId }, { subject })
    } else await appendAudit(tx, { tenantId, actor: { type: 'system', id: null }, subject,
      action: 'export.output_expired', data: { fileId } })
    signal.throwIfAborted()
    await storage.driver.delete(storageKey)
  }
  if (assigned) await withTenantJobPlacement(database, assigned.assignment, tenantId, remove)
  else await database.withTenant(tenantId, remove)
}

export async function startExpiredExportCleanupWorker(database: DatabasePools, queue: Queue, storage: UploadStorageSelection | undefined,
  enabled: boolean, report: () => void, target?: AssignedCleanup) {
  if (!enabled || !storage) {
    await queue.configureCron(queueName, null, 'core')
    return async () => {}
  }
  const adapters = uploadStorageNames(storage)
  const assigned = target && { assignment: target.assignment, outbox: new Outbox(database, target.catalog) }
  await queue.ensureQueue(queueName)
  await queue.configureCron(queueName, '0 5 * * *', 'core')
  return queue.work(queueName, async ({ data, signal }) => {
    jobPayload.parse(data)
    signal.throwIfAborted()
    const [time] = await database.withPlatform('jobs', tx => tx.query('SELECT statement_timestamp() AS cutoff'))
    const cutoff = v.date().parse(time?.cutoff)
    const completedBefore = new Date(cutoff.getTime() - exportRetentionMs)
    let after: { readonly expiry: string; readonly fileId: string } | undefined
    for (;;) {
      signal.throwIfAborted()
      const rows = await database.withPlatform('jobs', tx => tx.query(`
        SELECT f.id AS "fileId", f.tenant_id AS "tenantId", f.adapter, f.expires_at::text AS expiry ${expiredExports}
        AND f.adapter = ANY($3::text[])
        AND ($4::timestamptz IS NULL OR (f.expires_at, f.id) > ($4::timestamptz, $5::text))
        AND (f.tenant_id = $7::text OR ($7::text IS NULL AND t.db_target = 'shared'))
        ORDER BY f.expires_at, f.id LIMIT $6
      `, [cutoff, completedBefore, adapters, after?.expiry ?? null, after?.fileId ?? null, batchSize, assigned?.assignment.tenantId ?? null]))
      for (const row of rows) {
        signal.throwIfAborted()
        const candidate = candidateRow.parse(row)
        after = candidate
        const original = uploadStorageFor(storage, candidate.adapter)
        if (!original) continue
        try { await removeExpiredExport(database, original, candidate.tenantId, candidate.fileId, cutoff, completedBefore, signal, assigned) }
        catch { signal.throwIfAborted(); report() }
      }
      if (rows.length < batchSize) return
    }
  })
}

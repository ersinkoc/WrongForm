import { v } from '@oxog/vld'
import type { DatabasePools, PluginJobQueue, SqlExecutor, WorkerJobQueue } from '@wrongform/kernel'
import { withAssignedMaintenance } from '../tenancy/assigned-maintenance.js'
import { withTenantJobPlacement, type TenantJobAssignment } from '../tenancy/job-placement.js'
import { fileContentKeyVersion, storedFileSize } from './protected-file-content.js'
import { uploadIdSchema, uploadStagingKey, uploadStorageFor, uploadStorageNames, type UploadStorageSelection } from './upload-records.js'

const jobName = 'core.files.removeCompletedStaging'
const batchSize = 100
const jobPayload = v.strictObject({ kind: v.literal('cron') })
const targetSchema = v.strictObject({ id: uploadIdSchema, adapter: v.string(), storageKey: v.string(), size: v.number().int().min(0), contentKeyVersion: fileContentKeyVersion })
const candidateSchema = v.strictObject({ id: uploadIdSchema, tenantId: v.string() })
type Queue = Pick<PluginJobQueue, 'configureCron' | 'work'> & Pick<WorkerJobQueue, 'ensureQueue'>

async function cleanupStaging(tx: SqlExecutor, storage: UploadStorageSelection, adapters: readonly string[], tenantId: string, id: string) {
  const [row] = await tx.query(`
    SELECT u.id, f.adapter, f.storage_key AS "storageKey", f.size::float8 AS size, f.content_key_version AS "contentKeyVersion"
    FROM core.uploads u
    JOIN core.files f ON f.tenant_id = u.tenant_id AND f.id = u.file_id
    WHERE u.tenant_id = $1 AND u.id = $2 AND u.offset_bytes = u.length AND u.staged_deleted_at IS NULL
      AND f.adapter = ANY($3::text[]) AND f.status IN ('clean','quarantined') AND f.sha256 IS NOT NULL
    FOR UPDATE OF u SKIP LOCKED
  `, [tenantId, id, adapters])
  if (!row) return
  const target = targetSchema.parse(row)
  const driver = uploadStorageFor(storage, target.adapter)?.driver
  if (!driver) return
  if ((await driver.head(target.storageKey))?.size !== storedFileSize(target)) throw new Error('The verified private file is unavailable')
  await driver.delete(uploadStagingKey(target))
  await tx.query(`
    UPDATE core.uploads SET staged_deleted_at = clock_timestamp()
    WHERE tenant_id = $1 AND id = $2 AND staged_deleted_at IS NULL
  `, [tenantId, id])
}

export function createUploadStagingCleanup(database: Pick<DatabasePools, 'withTenant'>, storage: UploadStorageSelection) {
  const adapters = uploadStorageNames(storage)
  return (tenantId: string, id: string): Promise<void> =>
    database.withTenant(tenantId, tx => cleanupStaging(tx, storage, adapters, tenantId, id))
}

export async function startUploadStagingCleanupWorker(database: DatabasePools, queue: Queue, storage: UploadStorageSelection | undefined,
  report: () => void, assignment?: TenantJobAssignment) {
  if (!storage) {
    await queue.configureCron(jobName, null, 'core')
    return async () => {}
  }
  const adapters = uploadStorageNames(storage)
  await queue.ensureQueue(jobName)
  await queue.configureCron(jobName, '*/15 * * * *', 'core')
  return queue.work(jobName, async ({ data, signal }) => {
    jobPayload.parse(data)
    let cursor = ''
    for (;;) {
      signal.throwIfAborted()
      const list = (tx: SqlExecutor) => tx.query(`
        SELECT u.id, u.tenant_id AS "tenantId" FROM core.uploads u
        JOIN core.files f ON f.tenant_id = u.tenant_id AND f.id = u.file_id
        JOIN core.tenants t ON t.id = u.tenant_id
        WHERE (($4::text IS NULL AND t.db_target = 'shared') OR u.tenant_id = $4)
          AND u.id > $1 AND u.offset_bytes = u.length AND u.staged_deleted_at IS NULL
          AND f.adapter = ANY($2::text[]) AND f.status IN ('clean','quarantined') AND f.sha256 IS NOT NULL
        ORDER BY u.id LIMIT $3
      `, [cursor, adapters, batchSize, assignment?.tenantId ?? null])
      const candidates = assignment ? await withAssignedMaintenance(database, assignment, list) : await database.withPlatform('jobs', list)
      if (!candidates) return
      for (const candidate of candidates) {
        signal.throwIfAborted()
        const { tenantId, id } = candidateSchema.parse(candidate)
        cursor = id
        try {
          const cleanup = (tx: SqlExecutor) => cleanupStaging(tx, storage, adapters, tenantId, id)
          if (assignment) await withAssignedMaintenance(database, assignment, cleanup)
          else await withTenantJobPlacement(database, undefined, tenantId, cleanup)
        } catch { report() }
      }
      if (candidates.length < batchSize) return
    }
  })
}

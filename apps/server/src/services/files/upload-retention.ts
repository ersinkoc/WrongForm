import { v } from '@oxog/vld'
import type { DatabasePools, PluginJobQueue, SqlExecutor, WorkerJobQueue } from '@wrongform/kernel'
import { withAssignedMaintenance } from '../tenancy/assigned-maintenance.js'
import type { TenantJobAssignment } from '../tenancy/job-placement.js'
import { uploadIdSchema, uploadStagingKey, uploadStorageFor, uploadStorageNames, type UploadStorage, type UploadStorageSelection } from './upload-records.js'

const jobName = 'core.files.removeOrphanUploads'
const batchSize = 100
const jobPayload = v.strictObject({ kind: v.literal('cron') })
const candidateSchema = v.strictObject({ id: uploadIdSchema, tenantId: v.string(), adapter: v.string() })
const recordSchema = v.strictObject({ fileId: v.string(), storageKey: v.string() })
type Queue = Pick<PluginJobQueue, 'configureCron' | 'work'> & Pick<WorkerJobQueue, 'ensureQueue'>

const expiredRespondentUploads = `
  FROM core.uploads u
  JOIN core.files f ON f.tenant_id = u.tenant_id AND f.id = u.file_id
  JOIN core.respondent_sessions s ON s.tenant_id = u.tenant_id AND s.id = u.owner_session_id
  JOIN core.tenants t ON t.id = u.tenant_id
  WHERE f.adapter = ANY($1::text[]) AND u.expires_at <= $2 AND s.expires_at <= $2
    AND (($3::text IS NULL AND t.db_target = 'shared') OR u.tenant_id = $3)
    AND f.owner_type = 'respondent_session' AND f.owner_id = s.id AND f.respondent_session_id = s.id
`

async function removeOrphan(database: DatabasePools, storage: UploadStorage, cutoff: Date, tenantId: string, id: string,
  assignment?: TenantJobAssignment) {
  const remove = async (tx: SqlExecutor) => {
    const [row] = await tx.query(`
      SELECT f.id AS "fileId", f.storage_key AS "storageKey" ${expiredRespondentUploads}
      AND u.id = $4 AND u.tenant_id = $5
      FOR UPDATE OF u, f, s SKIP LOCKED FOR SHARE OF t SKIP LOCKED
    `, [[storage.name], cutoff, assignment?.tenantId ?? null, id, tenantId])
    if (!row) return
    const { fileId, storageKey } = recordSchema.parse(row)
    const [removedUpload] = await tx.query(`
      DELETE FROM core.uploads WHERE tenant_id = $1 AND id = $2 AND file_id = $3 RETURNING id
    `, [tenantId, id, fileId])
    const [removedFile] = await tx.query(`
      DELETE FROM core.files WHERE tenant_id = $1 AND id = $2 AND owner_type = 'respondent_session' RETURNING id
    `, [tenantId, fileId])
    if (!removedUpload || !removedFile) throw new Error('The expired upload records changed during cleanup')
    await tx.query('SET CONSTRAINTS ALL IMMEDIATE')
    await storage.driver.delete(uploadStagingKey({ id, storageKey }))
    await storage.driver.delete(storageKey)
  }
  if (assignment) await withAssignedMaintenance(database, assignment, remove)
  else await database.withPlatform('jobs', remove)
}

export async function startOrphanUploadCleanupWorker(database: DatabasePools, queue: Queue, storage: UploadStorageSelection | undefined,
  enabled: boolean, report: () => void, assignment?: TenantJobAssignment) {
  if (!enabled || !storage) {
    await queue.configureCron(jobName, null, 'core')
    return async () => {}
  }
  const adapters = uploadStorageNames(storage)
  await queue.ensureQueue(jobName)
  await queue.configureCron(jobName, '30 4 * * *', 'core')
  return queue.work(jobName, async ({ data, signal }) => {
    jobPayload.parse(data)
    signal.throwIfAborted()
    const [time] = await database.withPlatform('jobs', tx => tx.query("SELECT statement_timestamp() - interval '24 hours' AS cutoff"))
    const cutoff = v.date().parse(time?.cutoff)
    let cursor = ''
    for (;;) {
      signal.throwIfAborted()
      const list = (tx: SqlExecutor) => tx.query(`
        SELECT u.id, u.tenant_id AS "tenantId", f.adapter ${expiredRespondentUploads}
        AND u.id > $4 ORDER BY u.id LIMIT $5
      `, [adapters, cutoff, assignment?.tenantId ?? null, cursor, batchSize])
      const candidates = assignment ? await withAssignedMaintenance(database, assignment, list) : await database.withPlatform('jobs', list)
      if (!candidates) return
      for (const candidate of candidates) {
        signal.throwIfAborted()
        const { tenantId, id, adapter } = candidateSchema.parse(candidate)
        cursor = id
        const original = uploadStorageFor(storage, adapter)
        if (!original) continue
        try { await removeOrphan(database, original, cutoff, tenantId, id, assignment) } catch { report() }
      }
      if (candidates.length < batchSize) return
    }
  })
}

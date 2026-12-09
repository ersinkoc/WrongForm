import { v } from '@oxog/vld'
import type { DatabasePools, PluginJobQueue, WorkerJobQueue } from '@wrongform/kernel'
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
  JOIN core.tenants t ON t.id = u.tenant_id AND t.db_target = 'shared'
  WHERE f.adapter = ANY($1::text[]) AND u.expires_at <= $2 AND s.expires_at <= $2
    AND f.owner_type = 'respondent_session' AND f.owner_id = s.id AND f.respondent_session_id = s.id
`

async function removeOrphan(database: DatabasePools, storage: UploadStorage, cutoff: Date, tenantId: string, id: string) {
  await database.withPlatform('jobs', async tx => {
    const [row] = await tx.query(`
      SELECT f.id AS "fileId", f.storage_key AS "storageKey" ${expiredRespondentUploads}
      AND u.id = $3 AND u.tenant_id = $4
      FOR UPDATE OF u, f, s SKIP LOCKED FOR SHARE OF t SKIP LOCKED
    `, [[storage.name], cutoff, id, tenantId])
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
  })
}

export async function startOrphanUploadCleanupWorker(database: DatabasePools, queue: Queue, storage: UploadStorageSelection | undefined,
  enabled: boolean, report: () => void) {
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
      const candidates = await database.withPlatform('jobs', tx => tx.query(`
        SELECT u.id, u.tenant_id AS "tenantId", f.adapter ${expiredRespondentUploads}
        AND u.id > $3 ORDER BY u.id LIMIT $4
      `, [adapters, cutoff, cursor, batchSize]))
      for (const candidate of candidates) {
        signal.throwIfAborted()
        const { tenantId, id, adapter } = candidateSchema.parse(candidate)
        cursor = id
        const original = uploadStorageFor(storage, adapter)
        if (!original) continue
        try { await removeOrphan(database, original, cutoff, tenantId, id) } catch { report() }
      }
      if (candidates.length < batchSize) return
    }
  })
}

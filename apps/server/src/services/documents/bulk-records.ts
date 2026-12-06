import { v } from '@oxog/vld'
import { documentBatchIdSchema, documentBatchLimit, documentBatchStatusSchema } from '@wrongform/builder-core/query'
import { tenantIdSchema, WfError } from '@wrongform/kernel'
import type { SqlExecutor } from '@wrongform/kernel'
import { fileLinkSchema } from '../files/private-file-links.js'
import { respondentFileIdSchema } from '../files/tus-protocol.js'

export const documentBatchJobPayload = v.strictObject({ tenantId: tenantIdSchema, batchId: documentBatchIdSchema })
export type DocumentBatchJob = v.infer<typeof documentBatchJobPayload>
export const documentBatchMemberPage = 100
const batchRow = documentBatchStatusSchema.omit({ completed: true }).extend({
  workspaceId: v.string(), merge: v.boolean(),
  fileId: respondentFileIdSchema, requestedAt: v.date(),
  actor: v.strictObject({ id: v.string(), kind: v.enum(['user', 'apiKey']) }),
})
export type DocumentBatchRecord = v.infer<typeof batchRow>
export const batchFile = fileLinkSchema.extend({
  size: v.number().int().positive().max(Number.MAX_SAFE_INTEGER),
  sha256: v.string().regex(/^[0-9a-f]{64}$/u),
})

export async function readDocumentBatch(tx: SqlExecutor, { tenantId, batchId }: DocumentBatchJob, lock = false) {
  const [stored] = await tx.query(`
    SELECT id, status, total, merge, form_id AS "formId", workspace_id AS "workspaceId",
      file_id AS "fileId", requested_at AS "requestedAt", jsonb_build_object('id', requested_by, 'kind', requested_by_kind) AS actor
    FROM core.document_bulk_jobs WHERE tenant_id = $1 AND id = $2 ${lock ? 'FOR UPDATE' : ''}
  `, [tenantId, batchId])
  return stored ? batchRow.parse(stored) : undefined
}

const completedMemberJoin = `
  FROM core.document_render_jobs j
  JOIN core.submissions s ON s.tenant_id = j.tenant_id AND s.id = j.submission_id
    AND s.deleted_at IS NULL AND s.anonymized_at IS NULL
  JOIN core.documents d ON d.tenant_id = j.tenant_id AND d.id = j.id AND d.submission_id = s.id
    AND d.file_id = j.file_id AND d.revoked_at IS NULL
  JOIN core.files f ON f.tenant_id = d.tenant_id AND f.id = d.file_id AND f.owner_type = 'document' AND f.owner_id = d.id
    AND f.mime = 'application/pdf' AND f.status = 'clean' AND f.sha256 = d.sha256
  WHERE j.tenant_id = $1 AND j.bulk_id = $2 AND s.form_id = $3 AND j.workspace_id = $4 AND j.status = 'ready'`

export async function countDocumentBatchMembers(tx: SqlExecutor, tenantId: string, record: DocumentBatchRecord) {
  const [row] = await tx.query(`SELECT count(*)::int AS total ${completedMemberJoin}`,
    [tenantId, record.id, record.formId, record.workspaceId])
  return v.number().int().min(0).max(documentBatchLimit).parse(row?.total)
}

const positioned = batchFile.extend({ position: v.number().int().min(1).max(documentBatchLimit) })
export async function readDocumentBatchFiles(tx: SqlExecutor, tenantId: string, record: DocumentBatchRecord, after: number) {
  const rows = await tx.query(`SELECT j.bulk_position AS position, f.adapter, f.storage_key AS "storageKey",
    f.name, f.mime, f.size::float8 AS size, f.sha256 ${completedMemberJoin}
    AND j.bulk_position > $5 ORDER BY j.bulk_position LIMIT ${documentBatchMemberPage}`,
  [tenantId, record.id, record.formId, record.workspaceId, after])
  return rows.map(row => positioned.parse(row))
}

export async function requireDocumentBatchCurrent(tx: SqlExecutor, tenantId: string, record: DocumentBatchRecord) {
  const [row] = await tx.query(`
    SELECT count(*)::int AS total FROM (
      SELECT j.id ${completedMemberJoin} AND s.revision::text = j.revision FOR SHARE OF s, d, f
    ) AS current
  `, [tenantId, record.id, record.formId, record.workspaceId])
  if (row?.total !== record.total) throw new WfError('conflict.stale', 'A response or document changed during generation')
}

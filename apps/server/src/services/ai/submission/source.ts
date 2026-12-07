import { v } from '@oxog/vld'
import { documentPdfSourceMaxBytes, privateImageMaxBytes } from '@wrongform/builder-core/query'
import { fileRefSchema, WfError } from '@wrongform/kernel'
import type { SqlExecutor } from '@wrongform/kernel'
import { maxImagePixels, printImageMimes, printImagePixels } from '../../documents/print-image-size.js'
import type { UploadStorageSelection } from '../../files/upload-records.js'
import { readVerifiedSourceBytes } from '../../files/verified-source.js'
import type { DigitizePageImage } from '../digitize/extract-pages.js'
import { digitizePdfImages } from '../digitize/generate.js'

export interface SubmissionDocumentScope {
  readonly tenantId: string
  readonly workspaceId: string
  readonly formId: string
  readonly submissionId: string
  readonly versionId: string
  readonly revision: string
}

const sourceMime = v.enum(['application/pdf', ...printImageMimes])
const source = fileRefSchema.extend({
  adapter: v.string().min(1), storageKey: v.string().min(1), sha256: v.string().regex(/^[0-9a-f]{64}$/u),
  status: v.literal('clean'),
})
const sourceRecord = source.extend({ fieldValue: v.unknown() })
type PrivateSource = v.infer<typeof source>
type Source = Omit<PrivateSource, 'mime'> & { readonly mime: v.infer<typeof sourceMime> }

function unavailable() {
  return new WfError('documents.not_found', 'The response document source is unavailable')
}

function sizeLimit(mime: Source['mime']) {
  return mime === 'application/pdf' ? documentPdfSourceMaxBytes : privateImageMaxBytes
}

export async function readSubmissionPrivateSource(tx: SqlExecutor, scope: SubmissionDocumentScope, key: string, fileId: string, lock = false): Promise<PrivateSource> {
  const { tenantId, workspaceId, formId, submissionId, versionId, revision } = scope
  const [record] = await tx.query(`
    SELECT owned.id AS "fileId", owned.adapter, owned.storage_key AS "storageKey", owned.name, owned.mime,
      owned.size::float8 AS size, owned.sha256, owned.status, s."values" -> $7::text AS "fieldValue"
    FROM core.submissions s
    JOIN core.forms f ON f.tenant_id = s.tenant_id AND f.id = s.form_id AND f.workspace_id = $2 AND f.deleted_at IS NULL
    JOIN core.workspaces w ON w.tenant_id = f.tenant_id AND w.id = f.workspace_id AND w.archived_at IS NULL
    JOIN core.files owned ON owned.tenant_id = s.tenant_id AND owned.owner_type = 'submission' AND owned.owner_id = s.id AND owned.id = $8
    WHERE s.tenant_id = $1 AND s.form_id = $3 AND s.id = $4 AND s.form_version_id = $5 AND s.revision = $6::bigint
      AND s.deleted_at IS NULL AND s.anonymized_at IS NULL AND owned.status = 'clean' AND owned.sha256 IS NOT NULL
      AND (owned.expires_at IS NULL OR owned.expires_at > transaction_timestamp())
    ${lock ? 'FOR SHARE OF owned' : ''}
  `, [tenantId, workspaceId, formId, submissionId, versionId, revision, key, fileId])
  const parsed = sourceRecord.safeParse(record)
  if (!parsed.success) throw unavailable()
  const { fieldValue, ...attachment } = parsed.data
  if (attachment.size < 1) throw unavailable()
  const entries: readonly unknown[] = Array.isArray(fieldValue) ? fieldValue : [fieldValue]
  const referenced = entries.some(entry => {
    const ref = fileRefSchema.safeParse(entry).data
    return ref?.fileId === attachment.fileId && ref.mime === attachment.mime && ref.name === attachment.name && ref.size === attachment.size
  })
  if (!referenced) throw unavailable()
  return attachment
}

export async function readSubmissionDocumentSource(tx: SqlExecutor, scope: SubmissionDocumentScope, key: string, fileId: string, lock = false): Promise<Source> {
  const attachment = await readSubmissionPrivateSource(tx, scope, key, fileId, lock)
  const mime = sourceMime.safeParse(attachment.mime).data
  if (!mime || attachment.size > sizeLimit(mime)) throw unavailable()
  return { ...attachment, mime }
}

export async function prepareSubmissionDocumentPages(storage: UploadStorageSelection, file: Source,
  rasterize: Parameters<typeof digitizePdfImages>[1] | undefined, signal: AbortSignal): Promise<readonly DigitizePageImage[]> {
  const { mime, size } = file
  if (size < 1 || size > sizeLimit(mime)) throw unavailable()
  if (mime === 'application/pdf') {
    if (!rasterize) throw new WfError('plugin.unavailable', 'Private PDF rasterization is unavailable')
    return digitizePdfImages(await readVerifiedSourceBytes(storage, file, signal, 'PDF'), rasterize, signal)
  }
  const data = await readVerifiedSourceBytes(storage, file, signal, 'image')
  signal.throwIfAborted()
  const pixels = printImagePixels(mime, data)
  if (!pixels || pixels > maxImagePixels) throw new WfError('validation.ai_request', 'Provide a still image of up to 8 million pixels')
  return [{ type: 'image', mime, data }]
}

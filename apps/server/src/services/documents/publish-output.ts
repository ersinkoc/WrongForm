import { createHash } from 'node:crypto'
import { v } from '@oxog/vld'
import { WfError } from '@wrongform/kernel'
import type { OutboxTransaction, SqlExecutor, StorageDriver } from '@wrongform/kernel'
import { storeCanonicalFile } from '../files/canonical-file.js'
import { submissionRevisionSchema } from '../submissions/metadata.js'
import { requireActiveTenant } from '../tenancy/tenant-management.js'
import { requireStorageCapacity } from '../tenancy/tenant-usage.js'
import { isDocumentPdf } from './pdf-bytes.js'
import { claimDocumentVerificationCode, documentVerificationCode, reserveDocumentVerificationCode } from './verification-code.js'

const pdfMime = 'application/pdf'
const documentSummary = v.strictObject({
  id: v.string(), fileId: v.string(), sha256: v.string().regex(/^[0-9a-f]{64}$/u), verifyCode: documentVerificationCode,
})
const storedDocument = documentSummary.extend({ submissionId: v.string(), templateId: v.string(), templateVersion: v.number().int().positive() })

interface DocumentTarget {
  readonly tenantId: string
  readonly workspaceId: string
  readonly submissionId: string
  readonly documentId: string
  readonly fileId: string
  readonly revision: string
  readonly templateId: string
  readonly templateVersion: number
  readonly requestedAt: Date
  readonly verifyCode?: string
  readonly signatureRecordedAt?: string
}

export async function publishDocumentOutput(tx: OutboxTransaction, storage: { readonly name: string; readonly driver: StorageDriver },
  target: DocumentTarget, bytes: Uint8Array, signal: AbortSignal, authority: SqlExecutor = tx) {
  const { tenantId, workspaceId, submissionId, documentId, fileId, templateId, templateVersion, revision, requestedAt } = target
  signal.throwIfAborted()
  await requireActiveTenant(authority, tenantId, false)
  const [source] = await tx.query(`
    SELECT s.form_id AS "formId", s.revision::text AS revision, s.number::text AS number, f.slug
    FROM core.submissions s
    JOIN core.forms f ON f.tenant_id = s.tenant_id AND f.id = s.form_id AND f.deleted_at IS NULL
    JOIN core.workspaces w ON w.tenant_id = f.tenant_id AND w.id = f.workspace_id AND w.archived_at IS NULL
    WHERE s.tenant_id = $1 AND s.id = $2 AND w.id = $3 AND s.deleted_at IS NULL AND s.anonymized_at IS NULL
    FOR NO KEY UPDATE OF s FOR SHARE OF f, w
  `, [tenantId, submissionId, workspaceId])
  if (!source) throw new WfError('submissions.not_found', 'The response was not found')
  const [previous] = await tx.query(`
    SELECT id, file_id AS "fileId", submission_id AS "submissionId", template_id AS "templateId",
      template_version AS "templateVersion", sha256, verify_code AS "verifyCode"
    FROM core.documents WHERE tenant_id = $1 AND id = $2
  `, [tenantId, documentId])
  if (previous) {
    const stored = storedDocument.parse(previous)
    if (stored.fileId !== fileId || stored.submissionId !== submissionId || stored.templateId !== templateId || stored.templateVersion !== templateVersion) {
      throw new WfError('conflict.stale', 'The document request has changed')
    }
    return { id: stored.id, fileId: stored.fileId, sha256: stored.sha256, verifyCode: stored.verifyCode }
  }
  if (submissionRevisionSchema.parse(source.revision) !== revision) throw new WfError('conflict.stale', 'The response has changed')
  const [template] = await tx.query(`
    SELECT d.id FROM core.document_templates d JOIN core.document_template_versions v
      ON v.tenant_id = d.tenant_id AND v.template_id = d.id
    WHERE d.tenant_id = $1 AND d.id = $2 AND v.version = $3 AND (d.form_id IS NULL OR d.form_id = $4)
  `, [tenantId, templateId, templateVersion, v.string().parse(source.formId)])
  if (!template) throw new WfError('documents.not_found', 'The document template version was not found')
  if (!isDocumentPdf(bytes)) {
    throw new WfError('document.invalid_output', 'Document generation returned invalid PDF bytes')
  }
  signal.throwIfAborted()
  const storageKey = `t/${tenantId}/${requestedAt.toISOString().slice(0, 7).replace('-', '/')}/${fileId}`
  const filename = `${v.string().parse(source.slug)}-${v.string().parse(source.number)}.pdf`
  const sha256 = createHash('sha256').update(bytes).digest('hex')
  const verifyCode = target.verifyCode ?? await reserveDocumentVerificationCode(authority, tenantId, documentId)
  if (target.verifyCode !== undefined && !await claimDocumentVerificationCode(authority, tenantId, documentId, verifyCode)) {
    throw new WfError('document.verify_code_collision', 'Document verification requires a new code')
  }
  await requireStorageCapacity(tx, authority, tenantId, bytes.length)
  // Claim the file and verification code before writing bytes to private storage.
  await tx.query(`
    INSERT INTO core.files (id, tenant_id, adapter, storage_key, name, mime, size, sha256, status, owner_type, owner_id)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,'clean','document',$9)
  `, [fileId, tenantId, storage.name, storageKey, filename, pdfMime, bytes.length, sha256, documentId])

  await tx.query(`
    INSERT INTO core.documents (id, tenant_id, submission_id, template_id, template_version, file_id, sha256, verify_code, signed)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
  `, [documentId, tenantId, submissionId, templateId, templateVersion, fileId, sha256, verifyCode,
    target.signatureRecordedAt ? { recordedAt: target.signatureRecordedAt } : null])
  signal.throwIfAborted()
  try {
    const storedHash = await storeCanonicalFile(storage.driver, { storageKey, size: bytes.length, mime: pdfMime },
      new ReadableStream({ start(controller) { controller.enqueue(bytes); controller.close() } }))
    if (storedHash !== sha256 || (await storage.driver.head(storageKey))?.size !== bytes.length) {
      throw new WfError('document.storage_incomplete', 'The private PDF could not be verified')
    }
    signal.throwIfAborted()
    await tx.emit('document.generated', { submissionId, templateId, fileId, sha256 }, { subject: { type: 'document', id: documentId } })
    signal.throwIfAborted()
  } catch (error) {
    await storage.driver.delete(storageKey).catch(() => {})
    throw error
  }
  return { id: documentId, fileId, sha256, verifyCode }
}

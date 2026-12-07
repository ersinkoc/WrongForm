import { v } from '@oxog/vld'
import { documentPdfSourceMaxBytes, documentPdfSourceSchema } from '@wrongform/builder-core/query'
import { WfError } from '@wrongform/kernel'
import type { SqlExecutor, WrongformKernel } from '@wrongform/kernel'
import { readPrivateDocumentUpload } from '../files/document-source-upload.js'
import { readVerifiedSourceBytes } from '../files/verified-source.js'
import type { UploadStorageSelection } from '../files/upload-records.js'
import { effectivePluginInstallations } from '../plugins/effective-installations.js'

const storedSource = documentPdfSourceSchema.extend({
  adapter: v.string().min(1), storageKey: v.string().min(1), sha256: v.string().regex(/^[0-9a-f]{64}$/u),
})

export const overlaySourceFilter = `tenant_id = $1 AND owner_type = 'template' AND owner_id = $2 AND mime = 'application/pdf'
  AND status IN ('clean', 'quarantined', 'rejected') AND sha256 IS NOT NULL AND size BETWEEN 1 AND ${documentPdfSourceMaxBytes}
  AND (expires_at IS NULL OR expires_at > transaction_timestamp())`

export async function findPdfOverlay(tx: SqlExecutor, kernel: Pick<WrongformKernel, 'registries' | 'isCurrentPlugin'>, tenantId: string) {
  const entry = kernel.registries.pdfOverlays.get('pdf-overlay/overlay')
  if (!entry) return
  const installed = (await effectivePluginInstallations(tx, tenantId)).get(entry.pluginId)
  return installed && kernel.isCurrentPlugin?.(entry.pluginId, installed.candidate) ? entry : undefined
}

export async function resolvePdfOverlay(tx: SqlExecutor, kernel: Pick<WrongformKernel, 'registries' | 'isCurrentPlugin'>, tenantId: string) {
  const entry = await findPdfOverlay(tx, kernel, tenantId)
  if (!entry) throw new WfError('plugin.unavailable', 'PDF overlay is unavailable for this organization')
  return entry
}

export async function readPdfSourceRecord(tx: SqlExecutor, tenantId: string, formId: string, fileId: string, lock = false) {
  const [file] = await tx.query(`SELECT id AS "fileId", adapter, storage_key AS "storageKey", name, mime, size::float8 AS size, sha256, status
    FROM core.files WHERE ${overlaySourceFilter} AND id = $3 ${lock ? 'FOR SHARE' : ''}`, [tenantId, formId, fileId])
  if (!file) throw new WfError('documents.not_found', 'The PDF source was not found')
  return storedSource.parse(file)
}

export function readPdfSourceBytes(storage: UploadStorageSelection, file: v.infer<typeof storedSource>, signal: AbortSignal) {
  return readVerifiedSourceBytes(storage, file, signal, 'PDF')
}

export function readPdfSourceUpload(request: Request) {
  return readPrivateDocumentUpload(request, { mime: 'application/pdf', maxBytes: documentPdfSourceMaxBytes, label: 'PDF' })
}

export type OverlayProvider = Awaited<ReturnType<typeof resolvePdfOverlay>>
export type OverlaySourceRecord = Awaited<ReturnType<typeof readPdfSourceRecord>>
export type OverlaySourceCandidate = Parameters<OverlayProvider['inspect']>[1][number]

export async function inspectPdfSource(provider: OverlayProvider, bytes: Uint8Array, candidates: readonly OverlaySourceCandidate[], signal: AbortSignal) {
  try { return await provider.inspect(bytes, candidates, signal) } catch (error) {
    signal.throwIfAborted()
    if (error instanceof WfError) throw error
    throw new WfError('validation.pdf_source', 'Choose an unencrypted PDF with at most 50 readable pages')
  }
}

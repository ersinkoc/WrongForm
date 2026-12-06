import { createHash } from 'node:crypto'
import { v } from '@oxog/vld'
import { documentPdfSourceMaxBytes, documentPdfSourceSchema } from '@wrongform/builder-core/query'
import { WfError } from '@wrongform/kernel'
import type { SqlExecutor, WrongformKernel } from '@wrongform/kernel'
import { verifyAttachment } from '../exports/attachments.js'
import { identifyUpload, UploadMediaMismatch } from '../files/sniff.js'
import { readBoundedUpload } from '../files/tus-body.js'
import { TusProtocolError, uploadFileNameSchema } from '../files/tus-protocol.js'
import { uploadStorageFor } from '../files/upload-records.js'
import type { UploadStorageSelection } from '../files/upload-records.js'
import { effectivePluginInstallations } from '../plugins/effective-installations.js'

const mime = 'application/pdf'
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

export async function readPdfSourceBytes(storage: UploadStorageSelection, file: v.infer<typeof storedSource>, signal: AbortSignal) {
  if (file.status !== 'clean') throw new WfError('documents.not_found', 'The PDF source is unavailable')
  const driver = uploadStorageFor(storage, file.adapter)?.driver
  if (!driver) throw new WfError('plugin.unavailable', 'Private PDF storage is unavailable')
  signal.throwIfAborted()
  if ((await driver.head(file.storageKey))?.size !== file.size) throw new WfError('documents.not_found', 'The PDF source is unavailable')
  try {
    const checked = verifyAttachment(await driver.get(file.storageKey), file, signal)
    return new Uint8Array(await new Response(checked).arrayBuffer())
  } catch {
    signal.throwIfAborted()
    throw new WfError('documents.not_found', 'The PDF source is unavailable')
  }
}

function uploadName(header: string | null) {
  try {
    const parsed = uploadFileNameSchema.safeParse(header === null ? '' : decodeURIComponent(header))
    if (parsed.success) return parsed.data
  } catch { /* Invalid percent encoding is handled below. */ }
  throw new WfError('validation.upload_name', 'Choose a valid PDF filename')
}

export async function readPdfSourceUpload(request: Request) {
  const name = uploadName(request.headers.get('x-wf-filename'))
  if (request.headers.get('content-type')?.toLowerCase() !== mime) {
    throw new WfError('http.unsupported_media_type', 'Choose a PDF file')
  }
  const length = request.headers.get('content-length')
  if (length !== null && !/^\d+$/u.test(length)) throw new WfError('validation.upload_length', 'Invalid PDF length')
  let bytes
  try { bytes = await readBoundedUpload(request, documentPdfSourceMaxBytes, length === null ? undefined : Number(length)) } catch (error) {
    if (!(error instanceof TusProtocolError)) throw error
    if (error.status === 413) throw new WfError('http.body_too_large', 'Choose a PDF up to 20 MiB')
    if (error.status === 408) throw new WfError('http.request_timeout', 'The PDF upload was interrupted')
    throw new WfError('validation.upload_length', 'PDF data does not match Content-Length')
  }
  try {
    const detected = await identifyUpload({ size: bytes.length, read: async (start, size) => bytes.subarray(start, start + size) },
      { name, declaredMime: mime })
    if (detected !== mime) throw new UploadMediaMismatch()
  } catch (error) {
    if (!(error instanceof UploadMediaMismatch)) throw error
    throw new WfError('validation.upload_type', 'The file contents do not match a PDF')
  }
  return {
    name, mime, bytes, size: bytes.length, requestHash: createHash('sha256').update(bytes).digest('hex'),
    stream: () => new ReadableStream<Uint8Array>({ start(controller) { controller.enqueue(bytes); controller.close() } }),
  }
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

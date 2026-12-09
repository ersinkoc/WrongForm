import { createHash } from 'node:crypto'
import { WfError } from '@wrongform/kernel'
import { identifyUpload, UploadMediaMismatch } from './sniff.js'
import { readBoundedUpload } from './tus-body.js'
import { TusProtocolError, uploadFileNameSchema } from './tus-protocol.js'

function uploadName(header: string | null, label: string) {
  try {
    const parsed = uploadFileNameSchema.safeParse(header === null ? '' : decodeURIComponent(header))
    if (parsed.success) return parsed.data
  } catch { /* Invalid percent encoding is handled below. */ }
  throw new WfError('validation.upload_name', `Choose a valid ${label} filename`)
}

export async function readPrivateDocumentUpload(request: Request, { mime, maxBytes, label }: {
  readonly mime: string
  readonly maxBytes: number
  readonly label: 'PDF' | 'DOCX'
}) {
  const name = uploadName(request.headers.get('x-wf-filename'), label)
  if (request.headers.get('content-type')?.toLowerCase() !== mime) {
    throw new WfError('http.unsupported_media_type', `Choose a ${label} file`)
  }
  const length = request.headers.get('content-length')
  if (length !== null && !/^\d+$/u.test(length)) throw new WfError('validation.upload_length', `Invalid ${label} length`)
  let bytes
  try { bytes = await readBoundedUpload(request, maxBytes, length === null ? undefined : Number(length)) } catch (error) {
    if (!(error instanceof TusProtocolError)) throw error
    if (error.status === 413) throw new WfError('http.body_too_large', `Choose a ${label} up to ${maxBytes / 1024 ** 2} MiB`)
    if (error.status === 408) throw new WfError('http.request_timeout', `The ${label} upload was interrupted`)
    throw new WfError('validation.upload_length', `${label} data does not match Content-Length`)
  }
  try {
    const detected = await identifyUpload({ size: bytes.length, read: async (start, size) => bytes.subarray(start, start + size) },
      { name, declaredMime: mime, fixedFormat: true })
    if (detected !== mime) throw new UploadMediaMismatch()
  } catch (error) {
    if (!(error instanceof UploadMediaMismatch)) throw error
    const message = label === 'DOCX' ? 'Choose a readable .docx file with up to 2 MiB of main document XML'
      : 'Choose a PDF with a matching .pdf filename'
    throw new WfError('validation.upload_type', message)
  }
  return {
    name, mime, bytes, size: bytes.length, requestHash: createHash('sha256').update(bytes).digest('hex'),
    stream: () => new ReadableStream<Uint8Array>({ start(controller) { controller.enqueue(bytes); controller.close() } }),
  }
}

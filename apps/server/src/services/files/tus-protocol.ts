import { v } from '@oxog/vld'
import { dataKeySchema } from '@wrongform/kernel'

export const tusVersion = '1.0.0'
export const tusChunkMediaType = 'application/offset+octet-stream'
export const maxUploadSize = 2 ** 31
export const maxUploadChunk = 8 * 1024 ** 2
const maxMetadataBytes = 4096
const base64 = /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/u
const metadataKey = /^[!-~]+$/u
const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true })
const mimePattern = /^[a-z0-9][a-z0-9!#$&^_.+-]*\/[a-z0-9][a-z0-9!#$&^_.+-]*$/u
export const uploadFileNameSchema = v.string().min(1).max(255)
  .refine(name => name.trim().length > 0 && name !== '.' && name !== '..' && !/[\p{Cc}/\\]/u.test(name), 'Expected a file name.')
const mimeSchema = v.string().max(255).refine(mime => mime === '' || mimePattern.test(mime), 'Expected a MIME type.')
export const respondentFileIdSchema = v.string().regex(/^fil_[0-9A-HJKMNP-TV-Z]{26}$/u)
export const uploadFieldPathSchema = v.array(v.union([dataKeySchema, v.number().int().min(0).max(499)])).min(1).max(7)
  .refine(path => path.length % 2 === 1 && path.every((part, index) => typeof part === (index % 2 === 0 ? 'string' : 'number')),
    'Expected a field path.')

export class TusProtocolError extends Error {
  constructor(readonly status: 400 | 408 | 412 | 413 | 415, readonly code: `upload.${string}`, message: string) {
    super(message)
    this.name = 'TusProtocolError'
  }
}

function invalidMetadata(): never {
  throw new TusProtocolError(400, 'upload.metadata', 'Invalid upload metadata')
}

function decimal(value: string | null, header: string, maximum: number): number {
  if (value === null || !/^\d+$/u.test(value)) throw new TusProtocolError(400, 'upload.header', `Invalid ${header} header`)
  const number = Number(value)
  if (number > maximum) throw new TusProtocolError(413, 'upload.size', `${header} exceeds the upload limit`)
  return number
}

function parseMetadata(header: string | null): ReadonlyMap<string, string> {
  if (header === null || header.length > maxMetadataBytes) return invalidMetadata()
  const entries = new Map<string, string>()
  for (const rawPair of header.split(',')) {
    const [key, encoded = '', extra] = rawPair.trim().split(' ')
    if (!key || !metadataKey.test(key) || extra !== undefined || !base64.test(encoded) || entries.has(key)) return invalidMetadata()
    const bytes = Buffer.from(encoded, 'base64')
    if (bytes.toString('base64') !== encoded) return invalidMetadata()
    try { entries.set(key, decoder.decode(bytes)) } catch { return invalidMetadata() }
  }
  return entries
}

function parseFieldPath(encoded: string | undefined, fieldKey: string): (string | number)[] {
  if (encoded === undefined) return [fieldKey]
  let value: unknown
  try { value = JSON.parse(encoded) } catch { return invalidMetadata() }
  const parsed = uploadFieldPathSchema.safeParse(value)
  if (!parsed.success || parsed.data.at(-1) !== fieldKey) return invalidMetadata()
  return parsed.data
}

export function tusCapabilities(): Headers {
  return new Headers({
    'Tus-Version': tusVersion,
    'Tus-Extension': 'creation,creation-with-upload,termination,expiration',
    'Tus-Max-Size': String(maxUploadSize),
    'Cache-Control': 'no-store',
  })
}

export function requireTusVersion(headers: Headers): void {
  if (headers.get('tus-resumable') !== tusVersion) {
    throw new TusProtocolError(412, 'upload.version', 'Unsupported tus protocol version')
  }
}

export function requireTusChunkType(headers: Headers): void {
  if (headers.get('content-type')?.toLowerCase() !== tusChunkMediaType) {
    throw new TusProtocolError(415, 'upload.content_type', 'Use application/offset+octet-stream for upload data')
  }
}

function parseChunkLength(headers: Headers): number | undefined {
  const length = headers.get('content-length')
  return length === null ? undefined : decimal(length, 'Content-Length', maxUploadChunk)
}

interface TusCreation {
  readonly length: number
  readonly fieldKey: string
  readonly path: readonly (string | number)[]
  readonly name: string
  readonly mime: string
  readonly contentLength?: number
  readonly replaceFileId?: string
}

export function parseTusCreation(headers: Headers): TusCreation {
  const length = decimal(headers.get('upload-length'), 'Upload-Length', maxUploadSize)
  const contentLength = parseChunkLength(headers)
  if (contentLength !== undefined && contentLength > 0) requireTusChunkType(headers)
  if (contentLength !== undefined && contentLength > length) {
    throw new TusProtocolError(413, 'upload.size', 'The upload data exceeds the complete file length')
  }
  const metadata = parseMetadata(headers.get('upload-metadata'))
  const fieldKey = dataKeySchema.safeParse(metadata.get('fieldKey'))
  const name = uploadFileNameSchema.safeParse(metadata.get('name'))
  const mime = mimeSchema.safeParse(metadata.get('mime')?.toLowerCase() ?? '')
  const size = metadata.get('size')
  const replaceFileId = metadata.get('replaceFileId')
  if (!fieldKey.success || !name.success || !mime.success || (replaceFileId !== undefined && !respondentFileIdSchema.safeParse(replaceFileId).success) || (size !== undefined && (!/^\d+$/u.test(size) || Number(size) !== length))) {
    return invalidMetadata()
  }
  const path = parseFieldPath(metadata.get('path'), fieldKey.data)
  return { length, fieldKey: fieldKey.data, path, name: name.data, mime: mime.data, ...(replaceFileId !== undefined && { replaceFileId }), ...(contentLength !== undefined && { contentLength }) }
}

export function parseTusPatch(headers: Headers): { readonly offset: number; readonly contentLength?: number } {
  requireTusChunkType(headers)
  const offset = decimal(headers.get('upload-offset'), 'Upload-Offset', maxUploadSize)
  const contentLength = parseChunkLength(headers)
  return { offset, ...(contentLength !== undefined && { contentLength }) }
}

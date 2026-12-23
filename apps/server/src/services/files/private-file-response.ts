import { WfError, type StorageDriver } from '@wrongform/kernel'
import type { FileUrlGrant } from './signed-url.js'

const previewTypes = new Set(['image/jpeg', 'image/png', 'image/gif', 'image/webp', 'application/pdf'])

export function fileDisposition(mime: string, requested: string | null): FileUrlGrant['disposition'] {
  return requested === 'inline' && previewTypes.has(mime) ? 'inline' : 'attachment'
}

// Text and XML types need a character set to describe their bytes. Uploaded text has no verified encoding.
export function isOpaqueAttachment({ mime, name }: Pick<PrivateFile, 'mime' | 'name'>): boolean {
  const type = mime.split(';', 1)[0]?.trim().toLowerCase() ?? ''
  if (type === 'image/svg+xml' || /\.svgz?$/iu.test(name.trim())) return true
  return /^text\/|[/+]xml$/u.test(type) && !/;\s*charset=/iu.test(mime)
}

export function unavailableFile(): never {
  throw new WfError('file.not_found', 'The file was not found')
}

function dispositionHeader(name: string, disposition: FileUrlGrant['disposition']) {
  const cleaned = name.replace(/[\p{Cc}\p{Cs}\u202a-\u202e\u2066-\u2069/\\]/gu, '_').trim()
  const filename = cleaned && cleaned !== '.' && cleaned !== '..' ? cleaned : 'file'
  const fallback = filename.replace(/[^\x20-\x7e]|["%]/gu, '_')
  const encoded = encodeURIComponent(filename).replace(/['()*]/gu, value => '%' + value.charCodeAt(0).toString(16).toUpperCase())
  return `${disposition}; filename="${fallback}"; filename*=UTF-8''${encoded}`
}

function singleByteRange(value: string | null, size: number) {
  if (!value || !/^bytes=/iu.test(value)) return undefined
  const [, first, last] = /^bytes=(\d*)-(\d*)$/iu.exec(value) ?? []
  if ((!first && !last) || size === 0) return null
  if (!first) {
    const suffix = Number(last)
    return suffix > 0 ? { start: Math.max(0, size - suffix), end: size - 1 } : null
  }
  const start = Number(first)
  const end = last ? Math.min(Number(last), size - 1) : size - 1
  return start <= end ? { start, end } : null
}

interface PrivateFile {
  readonly storageKey: string
  readonly name: string
  readonly mime: string
  readonly size: number
  readonly sha256: string
}

async function readPrivateStorage<T>(read: () => Promise<T>): Promise<T> {
  try {
    return await read()
  } catch (error) {
    if (error instanceof WfError) throw error
    throw new WfError('plugin.unavailable', 'Private file storage is unavailable')
  }
}

export async function privateFileResponse(request: Request, driver: StorageDriver, file: PrivateFile, grant: FileUrlGrant, protectedContent?: {
  readonly storageSize: number
  readonly open: () => Promise<ReadableStream<Uint8Array>>
}) {
  const info = await readPrivateStorage(() => driver.head(file.storageKey))
  if (!info || info.size !== (protectedContent?.storageSize ?? file.size)) return unavailableFile()
  const etag = `"${file.sha256}"`
  const contentType = isOpaqueAttachment(file) ? 'application/octet-stream' : file.mime
  const headers = new Headers({
    'Cache-Control': 'private, no-store',
    'Content-Type': contentType,
    'Content-Disposition': dispositionHeader(file.name, fileDisposition(contentType, grant.disposition)),
    'Content-Security-Policy': "sandbox; default-src 'none'; frame-ancestors 'none'",
    'Accept-Ranges': protectedContent ? 'none' : 'bytes',
    'ETag': etag,
  })
  if (request.method === 'HEAD') {
    headers.set('Content-Length', String(file.size))
    return new Response(null, { headers })
  }
  const ifRange = request.headers.get('if-range')
  const range = !protectedContent && (ifRange === null || ifRange === etag) ? singleByteRange(request.headers.get('range'), file.size) : undefined
  if (range === null) {
    headers.set('Content-Range', `bytes */${file.size}`)
    return new Response(null, { status: 416, headers })
  }
  if (range) headers.set('Content-Range', `bytes ${range.start}-${range.end}/${file.size}`)
  headers.set('Content-Length', String(range ? range.end - range.start + 1 : file.size))
  const body = await readPrivateStorage(() => protectedContent ? protectedContent.open() : driver.get(file.storageKey, range))
  return new Response(body, { status: range ? 206 : 200, headers })
}

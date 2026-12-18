import { isUtf8 } from 'node:buffer'
import { createHash } from 'node:crypto'
import { readFile, readdir } from 'node:fs/promises'
import { extname, join } from 'node:path'
import { brotliCompressSync, constants, gzipSync } from 'node:zlib'
import { getMimeType } from 'hono/utils/mime'

const browserAssetExtensions = new Set([
  '.js', '.mjs', '.css', '.wasm',
  '.avif', '.gif', '.ico', '.jpeg', '.jpg', '.png', '.svg', '.webp',
  '.otf', '.ttf', '.woff', '.woff2',
])

type Coding = 'br' | 'gzip' | 'identity'
interface Representation {
  readonly bytes: Uint8Array<ArrayBuffer>
  readonly etag: string
  readonly coding: Coding
}
export interface StaticFile {
  readonly type: string
  readonly identity: Representation
  readonly compressed: readonly Representation[]
}

function representation(bytes: Uint8Array<ArrayBuffer>, coding: Coding): Representation {
  return { bytes, coding, etag: `"${createHash('sha256').update(bytes).digest('hex')}"` }
}

export function prepareStaticFile(bytes: Uint8Array<ArrayBuffer>, type: string): StaticFile {
  const compressed = bytes.length >= 1024 && /(?:javascript|^text\/css)/iu.test(type) ? [
    representation(brotliCompressSync(bytes, { params: { [constants.BROTLI_PARAM_QUALITY]: 5 } }), 'br'),
    representation(gzipSync(bytes), 'gzip'),
  ].filter(encoding => encoding.bytes.length < bytes.length) : []
  return { type, identity: representation(bytes, 'identity'), compressed }
}

function svgUsesUtf8(bytes: Buffer): boolean {
  if (!isUtf8(bytes) || bytes.includes(0)) return false
  const declaration = /^\uFEFF?<\?xml\s+([^?]*)\?>/u.exec(bytes.toString('utf8'))?.[1]
  const encoding = /\bencoding\s*=\s*(['"])([A-Za-z][A-Za-z0-9._-]*)\1/u.exec(declaration ?? '')?.[2]
  return encoding === undefined || encoding.toLowerCase() === 'utf-8'
}

export async function readStaticFiles(directory: string, files: Map<string, StaticFile>, relativePrefix = ''): Promise<void> {
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    if (entry.name.startsWith('.')) continue
    const fullPath = join(directory, entry.name)
    const relativePath = relativePrefix + entry.name
    if (entry.isDirectory()) {
      await readStaticFiles(fullPath, files, relativePath + '/')
      continue
    }
    const extension = extname(entry.name).toLowerCase()
    if (!entry.isFile() || !browserAssetExtensions.has(extension)) continue
    const type = getMimeType(entry.name)
    if (!type) continue
    const bytes = await readFile(fullPath)
    const assetType = extension === '.svg' && !svgUsesUtf8(bytes) ? 'image/svg+xml' : type
    files.set(relativePath, prepareStaticFile(bytes, assetType))
  }
}

function selectRepresentation(file: StaticFile, header: string | null) {
  const weights = new Map((header ?? '').split(',').map(entry => {
    const [coding = '', parameter] = entry.trim().toLowerCase().split(';').map(part => part.trim())
    const weight = parameter === undefined ? 1 : /^q=(0(?:\.\d{0,3})?|1(?:\.0{0,3})?)$/u.exec(parameter)?.[1]
    return [coding, Number(weight ?? 0)] as const
  }))
  const wildcard = weights.get('*')
  const identity = weights.get('identity')
  let selected: Representation | undefined
  let quality = identity ?? 0
  for (const encoded of file.compressed) {
    const weight = weights.get(encoded.coding) ?? wildcard ?? 0
    if (weight <= 0 || weight < quality || (selected && weight === quality)) continue
    selected = encoded
    quality = weight
  }
  return selected ?? ((identity ?? wildcard ?? 1) > 0 ? file.identity : undefined)
}

export function serveStaticFile(request: Request, file: StaticFile, cacheControl = 'public, no-cache'): Response {
  const selected = selectRepresentation(file, request.headers.get('accept-encoding'))
  const headers = new Headers({ 'Content-Type': file.type, 'Cache-Control': cacheControl, Vary: 'Accept-Encoding' })
  if (!selected) return new Response(null, { status: 406, headers })
  const { bytes, coding, etag } = selected
  headers.set('ETag', etag)
  if (coding !== 'identity') headers.set('Content-Encoding', coding)
  const unchanged = request.headers.get('if-none-match')?.split(',').some(value => {
    const token = value.trim()
    return token === '*' || token.replace(/^W\//, '') === etag
  })
  if (unchanged) return new Response(null, { status: 304, headers })
  headers.set('Content-Length', String(bytes.byteLength))
  return new Response(request.method === 'HEAD' ? null : bytes, { headers })
}

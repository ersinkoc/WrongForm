import { createHash } from 'node:crypto'
import { readFile, readdir } from 'node:fs/promises'
import { join } from 'node:path'
import { getMimeType } from 'hono/utils/mime'

export interface StaticFile {
  readonly bytes: Uint8Array<ArrayBuffer>
  readonly type: string
  readonly etag: string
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
    if (!entry.isFile() || /\.map$/i.test(entry.name)) continue
    const type = getMimeType(entry.name)
    if (!type || type.startsWith('text/html') || type.startsWith('application/xhtml+xml')) continue
    const bytes = await readFile(fullPath)
    const etag = `"${createHash('sha256').update(bytes).digest('hex')}"`
    files.set(relativePath, { bytes, etag, type })
  }
}

export function serveStaticFile(request: Request, file: StaticFile, cacheControl = 'public, no-cache'): Response {
  const headers = { 'Content-Type': file.type, 'Cache-Control': cacheControl, ETag: file.etag }
  const unchanged = request.headers.get('if-none-match')?.split(',').some(value => {
    const token = value.trim()
    return token === '*' || token.replace(/^W\//, '') === file.etag
  })
  if (unchanged) return new Response(null, { status: 304, headers })
  return new Response(request.method === 'HEAD' ? null : file.bytes, {
    headers: { ...headers, 'Content-Length': String(file.bytes.byteLength) },
  })
}

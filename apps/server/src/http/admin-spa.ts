import { createHash } from 'node:crypto'
import { lstat, readFile, readdir, realpath } from 'node:fs/promises'
import { extname, join } from 'node:path'
import { WfError } from '@wrongform/kernel'
import { getMimeType } from 'hono/utils/mime'
import { formIdSchema } from '../api/schemas/forms.js'
import type { PluginAssets } from './plugin-assets.js'
import type { HttpRequest } from './route.js'

const prefix = '/admin/'
const importMapMarker = '<!-- wrongform:import-map -->'
const runtimeDocument = /^\/admin\/forms(?:\/([^/]+)\/builder)?\/?$/u

interface StaticFile {
  readonly bytes: Uint8Array<ArrayBuffer>
  readonly type: string
  readonly etag: string
}

export interface AdminSpa {
  /** Returns undefined for a document navigation. */
  asset(request: Request): Response | undefined
  render(request: HttpRequest, tenantId: string | null): Promise<Response>
}

async function readFiles(directory: string, files: Map<string, StaticFile>, relativePrefix = ''): Promise<void> {
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    if (entry.name.startsWith('.')) continue
    const fullPath = join(directory, entry.name)
    const relativePath = relativePrefix + entry.name
    if (entry.isDirectory()) {
      await readFiles(fullPath, files, relativePath + '/')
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

function missingAsset() {
  return new WfError('http.admin_asset.not_found', 'The requested admin file was not found')
}

function adminPath(request: Request): string {
  const pathname = new URL(request.url).pathname
  if (!pathname.startsWith(prefix)) throw missingAsset()
  const encoded = pathname.slice(prefix.length)
  const parts = encoded.split('/').map(segment => {
    try { return decodeURIComponent(segment) } catch { throw missingAsset() }
  })
  if (parts.some(segment => segment.startsWith('.') || ['/', '\\', '\0'].some(separator => segment.includes(separator)))) {
    throw missingAsset()
  }
  return parts.join('/')
}

function wantsHtml(request: Request): boolean {
  return request.headers.get('accept')?.split(',').some(range => {
    const [type, ...parameters] = range.trim().toLowerCase().split(';')
    if (type?.trim() !== 'text/html') return false
    const quality = parameters.find(parameter => parameter.trim().startsWith('q='))
    return quality === undefined || Number(quality.trim().slice(2)) > 0
  }) ?? false
}

function serveFile(request: Request, file: StaticFile): Response {
  const headers = { 'Content-Type': file.type, 'Cache-Control': 'public, no-cache', ETag: file.etag }
  const unchanged = request.headers.get('if-none-match')?.split(',').some(value => {
    const token = value.trim()
    return token === '*' || token.replace(/^W\//, '') === file.etag
  })
  if (unchanged) return new Response(null, { status: 304, headers })
  return new Response(request.method === 'HEAD' ? null : file.bytes, {
    headers: { ...headers, 'Content-Length': String(file.bytes.byteLength) },
  })
}

export async function loadAdminSpa(directory: string, plugins: Pick<PluginAssets, 'importMap'>): Promise<AdminSpa> {
  try {
    const root = await realpath(directory)
    const entry = join(root, 'index.html')
    if (!(await lstat(entry)).isFile()) throw new Error('Expected a regular admin index file')
    const [head, tail, duplicate] = (await readFile(entry, 'utf8')).split(importMapMarker)
    if (head === undefined || tail === undefined || duplicate !== undefined || /<script\b/i.test(head)) {
      throw new Error('Expected a single admin import map marker before scripts')
    }
    const files = new Map<string, StaticFile>()
    await readFiles(root, files)
    return {
      asset(request) {
        const path = adminPath(request)
        if (path === '' || path === 'index.html') return
        const file = files.get(path)
        if (file) return serveFile(request, file)
        const navigationPath = path.replace(/\/$/, '')
        if (navigationPath !== 'assets' && !path.startsWith('assets/') && !extname(navigationPath) && wantsHtml(request)) return
        throw missingAsset()
      },
      async render({ request, cspNonce }, tenantId) {
        const preview = runtimeDocument.exec(new URL(request.url).pathname)
        const importMap = await plugins.importMap(tenantId, { entry: preview ? ['builder', 'runtime'] : 'builder' })
        const loadedForm = formIdSchema.safeParse(preview?.[1])
        const provenance = tenantId && loadedForm.success
          ? ` data-wf-editor-form="${loadedForm.data}" data-wf-editor-tenant="${encodeURIComponent(tenantId)}"` : ''
        const json = JSON.stringify(importMap).replaceAll('<', '\\u003c')
        const html = `${head}<script type="importmap" nonce="${cspNonce}"${provenance}>${json}</script>${tail}`
        return new Response(html, { headers: { 'Content-Type': 'text/html; charset=utf-8' } })
      },
    }
  } catch (error) {
    throw new WfError('http.invalid_admin_spa', 'Could not load the admin distribution', undefined, error)
  }
}

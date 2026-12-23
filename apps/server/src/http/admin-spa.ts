import { lstat, readFile, realpath } from 'node:fs/promises'
import { extname, join } from 'node:path'
import { WfError } from '@wrongform/kernel'
import { formIdSchema } from '../api/schemas/forms.js'
import { submissionIdSchema } from '../api/schemas/submissions.js'
import type { PluginAssets } from './plugin-assets.js'
import type { HttpRequest } from './route.js'
import { readStaticFiles, serveStaticFile } from './static-web-files.js'
import type { StaticFile } from './static-web-files.js'

const prefix = '/admin/'
const importMapMarker = '<!-- wrongform:import-map -->'
const runtimeDocument = /^\/admin\/forms(?:\/([^/]+)\/builder(?:\/preview)?)?\/?$/u
export const submissionEditDocument = /^\/admin\/forms\/([^/]+)\/submissions\/([^/]+)\/edit\/?$/u

export interface AdminSpa {
  /** Returns undefined for a document navigation. */
  asset(request: Request): Response | undefined
  canRunTenantScripts?(request: HttpRequest): Promise<boolean>
  render(request: HttpRequest, tenantId: string | null, scriptAuthorized?: boolean): Promise<Response>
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

export async function loadAdminSpa(directory: string, plugins: Pick<PluginAssets, 'importMap' | 'builtInPlugins'>): Promise<AdminSpa> {
  try {
    const root = await realpath(directory)
    const entry = join(root, 'index.html')
    if (!(await lstat(entry)).isFile()) throw new Error('Expected a regular admin index file')
    const [head, tail, duplicate] = (await readFile(entry, 'utf8')).split(importMapMarker)
    if (head === undefined || tail === undefined || duplicate !== undefined || /<script\b/i.test(head)) {
      throw new Error('Expected a single admin import map marker before scripts')
    }
    const files = new Map<string, StaticFile>()
    await readStaticFiles(root, files)
    return {
      asset(request) {
        const path = adminPath(request)
        if (path === '' || path === 'index.html') return
        const file = files.get(path)
        if (file) return serveStaticFile(request, file)
        const navigationPath = path.replace(/\/$/, '')
        if (navigationPath !== 'assets' && !path.startsWith('assets/') && !extname(navigationPath) && wantsHtml(request)) return
        throw missingAsset()
      },
      async render({ request, cspNonce }, tenantId, scriptAuthorized) {
        const pathname = new URL(request.url).pathname
        const submission = submissionEditDocument.exec(pathname)
        const preview = runtimeDocument.exec(pathname) ?? submission
        const importMap = await plugins.importMap(tenantId, { entry: preview ? ['builder', 'runtime'] : 'builder' })
        const loadedForm = formIdSchema.safeParse(preview?.[1])
        const provenance = tenantId && loadedForm.success
          ? ` data-wf-editor-form="${loadedForm.data}" data-wf-editor-tenant="${encodeURIComponent(tenantId)}"` : ''
        const builtIn = tenantId && preview ? await plugins.builtInPlugins(tenantId) : []
        const builtInPlugins = builtIn.length ? ` data-wf-built-in-plugins="${builtIn.join(' ')}"` : ''
        const json = JSON.stringify(importMap).replaceAll('<', '\\u003c')
        const response = submissionIdSchema.safeParse(submission?.[2])
        const editedSubmission = provenance && response.success ? ` data-wf-editor-submission="${response.data}"` : ''
        const scripts = scriptAuthorized ? ' data-wf-admin-wasm="authorized"' : ''
        const html = `${head}<script type="importmap" nonce="${cspNonce}"${provenance}${editedSubmission}${builtInPlugins}${scripts}>${json}</script>${tail}`
        return new Response(html, { headers: { 'Content-Type': 'text/html; charset=utf-8' } })
      },
    }
  } catch (error) {
    throw new WfError('http.invalid_admin_spa', 'Could not load the admin distribution', undefined, error)
  }
}

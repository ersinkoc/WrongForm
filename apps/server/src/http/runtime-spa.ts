import { lstat, readFile, realpath } from 'node:fs/promises'
import { join } from 'node:path'
import { v } from '@oxog/vld'
import { WfError } from '@wrongform/kernel'
import { html } from 'hono/html'
import type { AccessLinkResolution } from '../services/links/access-link.js'
import { selectRuntimeLocale } from '../services/links/runtime-locale.js'
import type { PluginAssets } from './plugin-assets.js'
import type { HttpRequest, HttpRoute } from './route.js'
import { readStaticFiles, serveStaticFile } from './static-web-files.js'
import type { StaticFile } from './static-web-files.js'

const importMapMarker = '<!-- wrongform:import-map -->'
const prefix = '/_runtime/assets/'
type OpenLink = Extract<AccessLinkResolution, { kind: 'open' }>

export interface RuntimeSpa {
  readonly route: HttpRoute
  render(request: HttpRequest, link: OpenLink): Promise<Response>
}

export async function loadRuntimeSpa(directory: string, plugins: Pick<PluginAssets, 'importMap'>): Promise<RuntimeSpa> {
  try {
    const root = await realpath(directory)
    const index = join(root, 'index.html')
    if (!(await lstat(index)).isFile()) throw new Error('Expected a regular runtime index file')
    const [head, body, duplicate] = (await readFile(index, 'utf8')).split(importMapMarker)
    if (head === undefined || body === undefined || duplicate !== undefined || /<script\b/iu.test(head)) {
      throw new Error('Expected a single runtime import map marker before scripts')
    }
    const files = new Map<string, StaticFile>()
    await readStaticFiles(root, files)
    return {
      route: {
        path: '/_runtime/assets/{file}', method: 'get', operationId: 'getRuntimeAsset', summary: 'Get a respondent application asset',
        parameters: [{ in: 'path', name: 'file', required: true, schema: v.string() }],
        responses: { 200: { description: 'Application asset' }, 404: { description: 'Unknown runtime asset' } },
        handler({ params, request }) {
          const filename = params.file ?? ''
          const file = files.get('assets/' + filename)
          if (!file || new URL(request.url).pathname !== prefix + filename) {
            throw new WfError('http.runtime_asset.not_found', 'The runtime asset was not found')
          }
          return serveStaticFile(request, file, 'public, max-age=31536000, immutable')
        },
      },
      async render({ request, cspNonce }, { form, link }) {
        const { locales, defaultLocale } = form.schema.settings
        const locale = selectRuntimeLocale({ locales, defaultLocale, requested: new URL(request.url).searchParams.get('lang'),
          acceptLanguage: request.headers.get('accept-language') })
        const map = await plugins.importMap(link.tenantId, { entry: 'runtime', pluginVersions: form.pluginLock })
        const json = JSON.stringify(map).replaceAll('<', '\\u003c')
        const title = await html`<title>${form.title}</title>`
        const metadata = await html`<meta name="wrongform-version" content="${form.versionId}">
<style nonce="${cspNonce}">body{margin:0;background:#f6f8fc;color:#17233c;font-family:system-ui,sans-serif}</style>`
        const document = head.replace('lang="en"', `lang="${locale}"`).replace('<title>WrongForm</title>', String(title))
          + String(metadata) + `<script type="importmap" nonce="${cspNonce}">${json}</script>` + body
        return new Response(document, { headers: {
          'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex, nofollow',
        } })
      },
    }
  } catch (error) {
    throw new WfError('http.invalid_runtime_spa', 'Could not load the respondent distribution', undefined, error)
  }
}

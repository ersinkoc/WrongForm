import { lstat, readFile, realpath } from 'node:fs/promises'
import { join } from 'node:path'
import { v } from '@oxog/vld'
import { localeDirection, WfError } from '@wrongform/kernel'
import { html } from 'hono/html'
import type { AccessLinkResolution } from '../services/links/access-link.js'
import { selectRuntimeLocale } from '../services/links/runtime-locale.js'
import type { PreparedRespondent } from '../services/respondent/session-start.js'
import type { PluginAssets } from './plugin-assets.js'
import type { HttpRequest, HttpRoute } from './route.js'
import { loadRuntimeModuleScripts } from './runtime-module-scripts.js'
import { readStaticFiles, serveStaticFile } from './static-web-files.js'
import type { StaticFile } from './static-web-files.js'

const importMapMarker = '<!-- wrongform:import-map -->'
const prefix = '/_runtime/assets/'
const initialImports = new Set(['react', 'react/jsx-runtime', 'react-dom/client', '@oxog/vld', '@wrongform/ui',
  '@wrongform/ui/icons', '@wrongform/plugin-sdk/client'])
type OpenLink = Extract<AccessLinkResolution, { kind: 'open' }>

export interface RuntimeSpa {
  readonly route: HttpRoute
  readonly verificationRoute: HttpRoute
  readonly trackingRoutes: readonly HttpRoute[]
  readonly actionRoutes: readonly HttpRoute[]
  render(request: HttpRequest, link: OpenLink, embedParent?: string): Promise<Response>
  renderResume(request: HttpRequest, respondent: PreparedRespondent, resumeProof?: string): Promise<Response>
  renderResumeReview(request: HttpRequest): Promise<Response>
  renderResumeRecovery(request: HttpRequest, locator?: string): Promise<Response>
  renderCorrectionAccess(request: HttpRequest, canAuthorize: boolean): Promise<Response>
  renderEdit(request: HttpRequest, respondent: PreparedRespondent, editorProof?: string): Promise<Response>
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
    const modules = loadRuntimeModuleScripts(body, files)
    async function renderBody(nonce: string, shell?: string) {
      const layout = shell === undefined ? modules.template : modules.template.replace('<div id="wf-root"></div>', () => shell)
      const start = await modules.start(nonce)
      return layout.replace('</body>', () => start + '</body>')
    }
    const renderDocument = async ({ cspNonce, customDomain, request }: HttpRequest, tenantId: string, form: OpenLink['form'], locale: string,
      heading: string, { showHeading = false, embedParent, proof, preloadPluginModules = true }: {
        readonly showHeading?: boolean
        readonly embedParent?: string
        readonly proof?: { readonly name: 'wrongform-editor-proof' | 'wrongform-resume-proof'; readonly value: string }
        readonly preloadPluginModules?: boolean
      } = {}) => {
      const map = await plugins.importMap(tenantId, { entry: 'runtime', pluginVersions: form.pluginLock })
      const title = await html`<title>${heading}</title>`
      const powLevel = showHeading ? form.schema.settings.antiAbuse.pow : 'off'
      const tr = locale.toLowerCase().split('-')[0] === 'tr'
      const loading = powLevel === 'off' ? (tr ? 'Form açılıyor…' : 'Opening form…') : (tr ? 'Korumalı form açılıyor…' : 'Opening protected form…')
      const shell = showHeading ? await html`<header id="wf-runtime-heading" class="wf-respondent-title wf-respondent-form">
<h1>${heading}</h1><div id="wf-runtime-language"></div></header>
<div id="wf-root"><p class="wf-opening-status" role="status">${loading}</p></div>` : undefined
      const preloads = await Promise.all(Object.entries(map.imports).flatMap(([specifier, url]) => {
        const integrity = map.integrity[url]
        const pluginRuntime = preloadPluginModules && specifier.startsWith('@wrongform/plugin-') && specifier.endsWith('/runtime')
        if (!integrity || !(initialImports.has(specifier) || pluginRuntime)) return []
        return [html`<link rel="modulepreload" href="${url}" integrity="${integrity}">`]
      }))
      const embedMetadata = embedParent ? await html`<meta name="wrongform-embed-parent" content="${embedParent}">` : ''
      const proofMetadata = proof ? await html`<meta name="${proof.name}" content="${proof.value}">` : ''
      const customPath = customDomain && showHeading
        ? await html`<meta name="wrongform-public-path" content="${new URL(request.url).pathname}">`
        : ''
      const metadata = await html`<meta name="wrongform-version" content="${form.versionId}">
<meta name="wrongform-pow" content="${powLevel}">${embedMetadata}${customPath}${proofMetadata}
<style nonce="${cspNonce}">body{margin:0;background:var(--wf-color-background,#f6f8fc);color:var(--wf-color-text,#17233c);font:var(--wf-font-size-base,1rem)/var(--wf-line-height,1.5) var(--wf-font-family,system-ui,sans-serif)}
.wf-respondent-title{max-inline-size:var(--wf-respondent-max-width,46rem);margin-inline:auto;display:flex;flex-wrap:wrap;justify-content:space-between;align-items:flex-start;gap:.75rem;padding:2rem 1rem 0}.wf-respondent-title h1{margin:0;min-inline-size:0;flex:1 1 13rem;font-size:1.875rem;font-weight:600;line-height:1.2;letter-spacing:-.025em;overflow-wrap:anywhere}#wf-runtime-language:empty{display:none}.wf-opening-status{max-inline-size:46rem;margin-inline:auto;padding-inline:1rem}
@media (min-width:640px){.wf-respondent-title{padding:3rem 2rem 0}.wf-respondent-title h1{font-size:2.25rem}.wf-opening-status{padding-inline:2rem}}</style>`
      const document = head.replace('lang="en"', `lang="${locale}" dir="${localeDirection(locale)}"`).replace('<title>WrongForm</title>', () => String(title))
        + String(metadata) + modules.importMap(map, cspNonce) + preloads.join('') + await renderBody(cspNonce, shell === undefined ? undefined : String(shell))
      return new Response(document, { headers: {
        'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex, nofollow',
      } })
    }
    const renderStandalone = async (event: HttpRequest, title: { readonly en: string; readonly tr: string }, metadata = '') => {
      const { request, cspNonce } = event
      const locale = selectRuntimeLocale({ locales: ['en', 'tr'], defaultLocale: 'en', requested: new URL(request.url).searchParams.get('lang'),
        acceptLanguage: request.headers.get('accept-language') })
      const heading = await html`<title>${locale === 'tr' ? title.tr : title.en}</title>`
      const map = await plugins.importMap(null, { entry: 'runtime' })
      const markup = head.replace('lang="en"', `lang="${locale}"`).replace('<title>WrongForm</title>', () => String(heading))
        + metadata + modules.importMap(map, cspNonce) + await renderBody(cspNonce)
      return new Response(markup, { headers: {
        'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex, nofollow',
      } })
    }
    const trackingRoute: HttpRoute = {
      path: '/s/{token}', method: 'get', operationId: 'openWorkflowTracking', summary: 'Open the response tracking page',
      parameters: [{ in: 'path', name: 'token', required: true, schema: v.string() }],
      responses: { 200: { description: 'Response tracking application' } },
      async handler(event) {
        const response = await renderStandalone(event, { en: 'Track response', tr: 'Yanıtı takip et' })
        response.headers.set('Referrer-Policy', 'no-referrer')
        return response
      },
    }
    const actionRoute: HttpRoute = {
      path: '/a/{token}', method: 'get', operationId: 'openWorkflowAction', summary: 'Open the external approval page',
      parameters: [{ in: 'path', name: 'token', required: true, schema: v.string() }],
      responses: { 200: { description: 'External approval application' } },
      async handler(event) {
        const response = await renderStandalone(event, { en: 'Review request', tr: 'İsteği incele' })
        response.headers.set('Referrer-Policy', 'no-referrer')
        return response
      },
    }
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
      verificationRoute: {
        path: '/v/{verifyCode}', method: 'get', operationId: 'openDocumentVerification', summary: 'Open the document verification page',
        parameters: [{ in: 'path', name: 'verifyCode', required: true, schema: v.string() }],
        responses: { 200: { description: 'Document verification application' } },
        handler(event) {
          if (event.customDomain) throw new WfError('document.verification.not_found', 'The document verification page was not found')
          return renderStandalone(event, { en: 'Document verification', tr: 'Belge doğrulama' })
        },
      },
      trackingRoutes: [{ ...trackingRoute, path: '/s/status', parameters: [], operationId: 'openResponseStatus' }, trackingRoute],
      actionRoutes: [{ ...actionRoute, path: '/a/review', parameters: [], operationId: 'openWorkflowApproval' }, actionRoute],
      render(event, { form, link }, embedParent) {
        const { locales, defaultLocale } = form.schema.settings
        const locale = selectRuntimeLocale({ locales, defaultLocale, requested: new URL(event.request.url).searchParams.get('lang'),
          acceptLanguage: event.request.headers.get('accept-language') })
        return renderDocument(event, link.tenantId, form, locale, form.title, { showHeading: true, ...(embedParent && { embedParent }) })
      },
      renderResume(event, { form, link, session }, resumeProof) {
        const { locales, defaultLocale } = form.schema.settings
        const locale = selectRuntimeLocale({ locales, defaultLocale, requested: session.locale, acceptLanguage: null })
        const heading = locale.toLowerCase().split('-')[0] === 'tr' ? 'Formunuza devam edin' : 'Continue your form'
        return renderDocument(event, link.tenantId, form, locale, heading, {
          preloadPluginModules: false, ...(resumeProof && { proof: { name: 'wrongform-resume-proof', value: resumeProof } }),
        })
      },
      renderResumeReview: event => renderStandalone(event, { en: 'Continue your form', tr: 'Formunuza devam edin' }),
      async renderResumeRecovery(event, locator) {
        const metadata = await html`<meta name="wrongform-resume-recovery" content="${locator ?? 'true'}">`
        const response = await renderStandalone(event, { en: 'Get a new link', tr: 'Yeni bağlantı alın' }, String(metadata))
        response.headers.set('Referrer-Policy', 'no-referrer')
        return response
      },
      async renderCorrectionAccess(event, canAuthorize) {
        const response = await renderStandalone(event, { en: 'Response correction', tr: 'Yanıt düzeltme' },
          '<meta name="wrongform-correction-access" content="' + (canAuthorize ? 'authorize' : 'recover') + '">')
        response.headers.set('Referrer-Policy', 'no-referrer')
        return response
      },
      renderEdit(event, { form, link, session }, editorProof) {
        const { locale } = session
        const heading = locale.toLowerCase().split('-')[0] === 'tr' ? 'Yanıtınızı düzenleyin' : 'Edit your response'
        return renderDocument(event, link.tenantId, form, locale, heading, {
          preloadPluginModules: false, ...(editorProof && { proof: { name: 'wrongform-editor-proof', value: editorProof } }),
        })
      },
    }
  } catch (error) {
    throw new WfError('http.invalid_runtime_spa', 'Could not load the respondent distribution', undefined, error)
  }
}

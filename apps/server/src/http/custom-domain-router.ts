import { resolveInstallationPublicUrl } from '@wrongform/kernel'
import type { DatabasePools } from '@wrongform/kernel'
import { formSlugSchema } from '../api/schemas/forms.js'
import { resolveVerifiedDomain } from '../services/domains/lookup.js'
import { createIpAddressMatcher, normalizeAddress } from './client-ip.js'
import type { CustomDomainScope } from './route.js'

type CustomDomainRouting = Response | { readonly request: Request; readonly customDomain?: CustomDomainScope }
export type CustomDomainRouter = (request: Request, peerAddress?: string) => Promise<CustomDomainRouting>
const noStore = { 'Cache-Control': 'no-store' }

export function createCustomDomainRouter(database: Pick<DatabasePools, 'withPlatform'>, base: URL): CustomDomainRouter {
  const loopback = createIpAddressMatcher(['127.0.0.0/8', '::1'])
  const baseHostname = base.hostname.replace(/\.$/u, '')
  return async (request, peerAddress) => {
    const url = new URL(request.url)
    const hostname = url.hostname.replace(/\.$/u, '')
    if (hostname === baseHostname) return { request }
    const pathname = url.pathname
    const readOnly = request.method === 'GET' || request.method === 'HEAD'
    if (readOnly && (pathname === '/healthz' || pathname === '/readyz')) {
      const peer = peerAddress && normalizeAddress(peerAddress)
      if (peer && loopback(peer)) return { request }
    }
    const installation = await database.withPlatform('tenancy', tx => resolveInstallationPublicUrl(tx, base))
    if (hostname === installation.hostname.replace(/\.$/u, '')) return { request }

    const record = await resolveVerifiedDomain(database, hostname)
    if (!record) return new Response(null, { status: 404, headers: noStore })
    const customDomain = { tenantId: record.tenantId, origin: new URL('https://' + url.host).origin }
    const edit = /^\/api\/public\/v1\/edit\/[A-Za-z0-9_-]{43}(\/(?:options|remote-validate))?$/u.exec(pathname)
    const editMethod = edit && (edit[1] ? request.method === 'POST' : readOnly || request.method === 'PUT')
    const responseEdit = pathname === '/api/public/v1/response-edit'
      ? readOnly || request.method === 'PUT'
      : request.method === 'POST' && /^\/api\/public\/v1\/response-edit\/(?:authorize|refresh|options|remote-validate)$/u.test(pathname)
    const correctionPage = (readOnly && pathname === '/e/review') || (request.method === 'POST' && pathname === '/e/editor')
    const tracking = readOnly && (pathname === '/s/status' || pathname === '/api/public/v1/response-status' ||
      /^\/(?:s|api\/public\/v1\/tracking)\/[A-Za-z0-9_-]{43}(?:\.(?:[1-9][0-9]{0,14}\.)?[A-Za-z0-9_-]{43})?$/u.test(pathname))
    const trackingRecovery = request.method === 'POST' && (pathname === '/api/public/v1/response-status/refresh' ||
      /^\/api\/public\/v1\/tracking\/[A-Za-z0-9_-]{43}\/refresh$/u.test(pathname))
    const action = (readOnly || request.method === 'POST') && (pathname === '/api/public/v1/workflow-action' ||
      /^\/api\/public\/v1\/actions\/[A-Za-z0-9_-]{43}\.[A-Za-z0-9_-]{43}$/u.test(pathname))
    const actionRecovery = request.method === 'POST' && (pathname === '/api/public/v1/workflow-action/refresh' ||
      /^\/api\/public\/v1\/actions\/[A-Za-z0-9_-]{43}\/refresh$/u.test(pathname))
    const actionPage = readOnly && (pathname === '/a/review' || /^\/a\/[A-Za-z0-9_-]{43}(?:\.[A-Za-z0-9_-]{43})?$/u.test(pathname))
    if (action || actionRecovery || actionPage ||
        tracking || trackingRecovery || editMethod || responseEdit || correctionPage || (readOnly && /^\/e\/[A-Za-z0-9_-]{43}$/u.test(pathname))) {
      return { request, customDomain }
    }
    if (pathname === '/api/public/v1/sessions' || pathname === '/api/public/v1/pow/challenge' ||
        /^\/api\/public\/v1\/sessions\/rs_[0-9A-HJKMNP-TV-Z]{26}(?:\/|$)/u.test(pathname) ||
        /^\/api\/public\/v1\/uploads(?:\/|$)/u.test(pathname) ||
        (readOnly && /^\/files\/fil_[0-9A-HJKMNP-TV-Z]{26}$/u.test(pathname))) {
      return { request, customDomain }
    }
    if (readOnly && (pathname === '/admin' || pathname.startsWith('/admin/'))) {
      return new Response(null, { status: 303, headers: { ...noStore, Location: new URL('/admin/', installation).href } })
    }
    if (readOnly && (pathname === '/embed.js' || ['/_runtime/assets/', '/_modules/', '/_plugins/'].some(prefix => pathname.startsWith(prefix)))) {
      return { request, customDomain }
    }

    if (readOnly && pathname.startsWith(`/f/${record.tenantSlug}/`)) {
      const slug = pathname.slice(record.tenantSlug.length + 4)
      if (formSlugSchema.safeParse(slug).success) return { request, customDomain }
    }
    const alias = readOnly && formSlugSchema.safeParse(pathname.slice(1))
    if (alias && alias.success) {
      url.pathname = `/f/${record.tenantSlug}/${alias.data}`
      return { request: new Request(url, request), customDomain }
    }
    return new Response(null, { status: 404, headers: noStore })
  }
}

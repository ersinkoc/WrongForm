import { timingSafeEqual } from 'node:crypto'
import { WfError } from '@wrongform/kernel'
import type { RateLimitDecision, RequestContext, RequestContextStore } from '@wrongform/kernel'
import type { CustomDomainRouter } from './custom-domain-router.js'
import type { HttpRequest, PublishedFramePolicy } from './route.js'

export type HttpIdentity = Pick<RequestContext, 'tenantId' | 'permissions'> & {
  readonly id: string
  readonly locale?: string
} & (
  | { readonly kind: 'session'; readonly csrfToken: string }
  | { readonly kind: 'apiKey' | 'respondent' }
)

export interface HttpSecurityOptions {
  readonly publicUrl?: string
  readonly customDomains?: CustomDomainRouter
  readonly trustedProxies?: readonly string[]
  readonly requests?: RequestContextStore
  /** Returns a verified credential and its resolved tenant permissions. */
  readonly authenticate?: (request: HttpRequest) => HttpIdentity | null | Promise<HttpIdentity | null>
  readonly enforceTenantNetwork?: (tenantId: string, clientIp: string | null) => Promise<void>
  /** Uses a globally verified platform session with completed MFA. */
  readonly authenticatePlatform?: (request: HttpRequest) => Extract<HttpIdentity, { kind: 'session' }> | null
    | Promise<Extract<HttpIdentity, { kind: 'session' }> | null>
}

const safeMethods = new Set(['GET', 'HEAD', 'OPTIONS'])

export const sessionCookieNames = {
  host: { session: '__Host-wf_session', csrf: '__Host-wf_csrf' },
  legacy: { session: 'wf_session', csrf: 'wf_csrf' },
}

function uniqueCookie(cookies: readonly string[], name: string): string | undefined {
  const prefix = `${name}=`
  const values = cookies.filter(value => value.startsWith(prefix))
  return values.length === 1 ? values[0]?.slice(prefix.length) : undefined
}

function requestCookies(request: Request): readonly string[] {
  return request.headers.get('cookie')?.split(';').map(value => value.trim()) ?? []
}

export function readUniqueCookie(request: Request, name: string): string | undefined {
  return uniqueCookie(requestCookies(request), name)
}

function hasCookie(cookies: readonly string[], name: string): boolean {
  return cookies.some(value => value.startsWith(name + '='))
}

export function readPreferredCookie(request: Request, preferred: string, legacy: string): string | undefined {
  const cookies = requestCookies(request)
  return uniqueCookie(cookies, hasCookie(cookies, preferred) ? preferred : legacy)
}

export function readSessionCredentials(request: Request) {
  const cookies = requestCookies(request)
  const names = hasCookie(cookies, sessionCookieNames.host.session)
    ? sessionCookieNames.host : sessionCookieNames.legacy
  return { token: uniqueCookie(cookies, names.session), csrfToken: uniqueCookie(cookies, names.csrf) }
}

export function checkSessionCsrf(request: Request, identity: HttpIdentity): void {
  if (identity.kind !== 'session' || safeMethods.has(request.method)) return
  const expected = Buffer.from(identity.csrfToken)
  const matches = (token: string | null | undefined) => {
    if (!token || expected.byteLength === 0) return false
    const value = Buffer.from(token)
    return value.byteLength === expected.byteLength && timingSafeEqual(value, expected)
  }
  if (!matches(readSessionCredentials(request).csrfToken) || !matches(request.headers.get('x-wf-csrf'))) {
    throw new WfError('auth.csrf_invalid', 'The CSRF token is missing or invalid')
  }
}

export function createResponsePolicy(publicUrl: string | undefined) {
  const hsts = publicUrl !== undefined && new URL(publicUrl).protocol === 'https:'
  return (response: Response, requestId: string, nonce: string, { noStore, rateLimit, framePolicy, publishedWasm }: {
    readonly noStore: boolean
    readonly rateLimit: RateLimitDecision | undefined
    readonly framePolicy: PublishedFramePolicy | undefined
    readonly publishedWasm: true | undefined
  }) => {
    const headers = new Headers(response.headers)
    // Browser origins are an application policy, including for plugin responses.
    for (const name of [...headers.keys()]) {
      if (name.startsWith('access-control-')) headers.delete(name)
    }
    headers.set('X-Request-ID', requestId)
    headers.set('X-Content-Type-Options', 'nosniff')
    headers.set('Referrer-Policy', 'no-referrer')
    const html = headers.get('Content-Type')?.split(';', 1)[0]?.trim().toLowerCase() === 'text/html'
    const publishedDocument = response.status === 200 && html
    const frameAncestors = publishedDocument
      ? framePolicy === 'public-web' ? 'http: https:' : framePolicy?.join(' ')
      : undefined
    headers.append('Content-Security-Policy', [
      "default-src 'self'",
      `script-src 'self' 'nonce-${nonce}'${publishedDocument && publishedWasm ? " 'wasm-unsafe-eval'" : ''}`,
      `style-src 'self' 'nonce-${nonce}'`,
      "base-uri 'none'",
      "object-src 'none'",
      "form-action 'self'",
      `frame-ancestors ${frameAncestors || "'none'"}`,
    ].join('; '))
    if (hsts) headers.set('Strict-Transport-Security', 'max-age=31536000')
    else headers.delete('Strict-Transport-Security')
    const cacheDirectives = headers.get('Cache-Control')?.split(',').map(directive => directive.trim().toLowerCase())
    if (html || rateLimit || noStore || headers.has('Set-Cookie') || cacheDirectives?.includes('no-store')) {
      const keepPrivate = !html && !rateLimit && cacheDirectives?.includes('private')
      headers.set('Cache-Control', keepPrivate ? 'private, no-store' : 'no-store')
      headers.delete('CDN-Cache-Control')
      headers.delete('Surrogate-Control')
      headers.delete('X-Accel-Expires')
      headers.delete('Expires')
      for (const name of [...headers.keys()]) {
        if (name.endsWith('-cdn-cache-control')) headers.delete(name)
      }
    }
    if (rateLimit) {
      const reset = String(Math.ceil(rateLimit.resetAfterMs / 1000))
      headers.set('RateLimit-Limit', String(rateLimit.limit))
      headers.set('RateLimit-Remaining', String(rateLimit.remaining))
      headers.set('RateLimit-Reset', reset)
      if (!rateLimit.allowed) headers.set('Retry-After', reset)
    }
    return new Response(response.body, { status: response.status, statusText: response.statusText, headers })
  }
}

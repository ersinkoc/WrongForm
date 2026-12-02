import { timingSafeEqual } from 'node:crypto'
import { WfError } from '@wrongform/kernel'
import type { RateLimitDecision, RequestContext, RequestContextStore } from '@wrongform/kernel'
import type { HttpRequest } from './route.js'

export type HttpIdentity = Pick<RequestContext, 'tenantId' | 'permissions'> & {
  readonly id: string
  readonly locale?: string
} & (
  | { readonly kind: 'session'; readonly csrfToken: string }
  | { readonly kind: 'apiKey' | 'respondent' }
)

export interface HttpSecurityOptions {
  readonly publicUrl?: string
  readonly trustedProxies?: readonly string[]
  readonly requests?: RequestContextStore
  /** Returns a verified credential and its resolved tenant permissions. */
  readonly authenticate?: (request: HttpRequest) => HttpIdentity | null | Promise<HttpIdentity | null>
  /** Uses a globally verified platform session with completed MFA. */
  readonly authenticatePlatform?: (request: HttpRequest) => Extract<HttpIdentity, { kind: 'session' }> | null
    | Promise<Extract<HttpIdentity, { kind: 'session' }> | null>
}

const safeMethods = new Set(['GET', 'HEAD', 'OPTIONS'])

export function readUniqueCookie(request: Request, name: string): string | undefined {
  const prefix = `${name}=`
  const values = request.headers.get('cookie')?.split(';').map(value => value.trim())
    .filter(value => value.startsWith(prefix)) ?? []
  return values.length === 1 ? values[0]?.slice(prefix.length) : undefined
}

export function checkSessionCsrf(request: Request, identity: HttpIdentity): void {
  if (identity.kind !== 'session' || safeMethods.has(request.method)) return
  const expected = Buffer.from(identity.csrfToken)
  const matches = (token: string | null | undefined) => {
    if (!token || expected.byteLength === 0) return false
    const value = Buffer.from(token)
    return value.byteLength === expected.byteLength && timingSafeEqual(value, expected)
  }
  if (!matches(readUniqueCookie(request, 'wf_csrf')) || !matches(request.headers.get('x-wf-csrf'))) {
    throw new WfError('auth.csrf_invalid', 'The CSRF token is missing or invalid')
  }
}

export function createResponsePolicy(publicUrl: string | undefined) {
  const hsts = publicUrl !== undefined && new URL(publicUrl).protocol === 'https:'
  return (response: Response, requestId: string, nonce: string, rateLimit?: RateLimitDecision) => {
    const headers = new Headers(response.headers)
    headers.set('X-Request-ID', requestId)
    headers.set('X-Content-Type-Options', 'nosniff')
    headers.set('Referrer-Policy', 'no-referrer')
    headers.append('Content-Security-Policy', [
      "default-src 'self'",
      `script-src 'self' 'nonce-${nonce}'`,
      `style-src 'self' 'nonce-${nonce}'`,
      "base-uri 'none'",
      "object-src 'none'",
      "form-action 'self'",
      "frame-ancestors 'none'",
    ].join('; '))
    if (hsts) headers.set('Strict-Transport-Security', 'max-age=31536000')
    else headers.delete('Strict-Transport-Security')
    if (headers.get('Content-Type')?.split(';', 1)[0]?.trim().toLowerCase() === 'text/html') {
      headers.set('Cache-Control', 'no-store')
    }
    if (rateLimit) {
      const reset = String(Math.ceil(rateLimit.resetAfterMs / 1000))
      headers.set('RateLimit-Limit', String(rateLimit.limit))
      headers.set('RateLimit-Remaining', String(rateLimit.remaining))
      headers.set('RateLimit-Reset', reset)
      headers.set('Cache-Control', 'no-store')
      if (!rateLimit.allowed) headers.set('Retry-After', reset)
    }
    return new Response(response.body, { status: response.status, statusText: response.statusText, headers })
  }
}

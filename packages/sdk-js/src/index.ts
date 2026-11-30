import type { v } from '@oxog/vld'
import { auditSchema, loginSchema, platformTenantsSchema, pluginsSchema, problemSchema, profileSchema, recoverySchema, tenantSchema, totpSchema, usageSchema, verifiedSchema } from './schemas.js'

export type { AccountProfile, AuditEntry, LoginResult, PlatformTenant, TenantDetails, TenantPlugin, TotpEnrollment } from './schemas.js'

export class WrongformApiError extends Error {
  constructor(readonly status: number, readonly code: string, readonly requestId?: string) {
    super(code)
    this.name = 'WrongformApiError'
  }
}

export interface WrongformClientOptions {
  readonly fetch?: typeof globalThis.fetch
  readonly csrfToken?: () => string | undefined
}

export function csrfFromCookie(cookies: string): string | undefined {
  const values = cookies.split(';').map(cookie => cookie.trim()).filter(cookie => cookie.startsWith('wf_csrf='))
  const value = values[0]?.slice('wf_csrf='.length)
  return values.length === 1 && value && /^[A-Za-z0-9_-]{43}$/u.test(value) ? value : undefined
}

function withCursor(path: string, cursor?: string | null) {
  return cursor ? `${path}?${new URLSearchParams({ cursor })}` : path
}

export function createWrongformClient(options: WrongformClientOptions = {}) {
  async function send(path: string, method: 'GET' | 'POST', input?: object, signal?: AbortSignal): Promise<Response> {
    const headers = new Headers({ Accept: 'application/json' })
    const csrf = method === 'POST' ? options.csrfToken?.() : undefined
    if (csrf) headers.set('X-WF-CSRF', csrf)
    if (input) headers.set('Content-Type', 'application/json')
    const request = options.fetch ?? globalThis.fetch
    const response = await request(path.startsWith('/api/platform/v1/') ? path : `/api/v1${path}`, {
      method, headers, credentials: 'same-origin', cache: 'no-store', redirect: 'error',
      ...(signal && { signal }), ...(input && { body: JSON.stringify(input) }),
    })
    if (response.ok) return response
    const problem = problemSchema.safeParse(await response.json().catch(() => null))
    throw new WrongformApiError(response.status, problem.success ? problem.data.code : 'http.failed',
      problem.success ? problem.data.requestId : undefined)
  }

  async function json<T>(response: Promise<Response>, schema: v.Schema<T, unknown, unknown>): Promise<T> {
    const reply = await response
    const parsed = schema.safeParse(await reply.json().catch(() => null))
    if (!parsed.success) throw new WrongformApiError(reply.status, 'http.invalid_response')
    return parsed.data
  }

  return {
    profile: (signal?: AbortSignal) => json(send('/me', 'GET', undefined, signal), profileSchema),
    login: (email: string, password: string) => json(send('/auth/login', 'POST', { email, password }), loginSchema),
    verifyTotp: (challengeId: string, response: string) => json(send('/auth/mfa/verify', 'POST', { challengeId, method: 'totp', response }), verifiedSchema),
    beginTotp: () => json(send('/auth/mfa/totp/setup', 'POST'), totpSchema),
    confirmTotp: (code: string) => json(send('/auth/mfa/totp/confirm', 'POST', { code }), recoverySchema),
    async requestMagicLink(email: string) { await send('/auth/magic-link', 'POST', { email }) },
    async acceptInvitation(token: string) { await send(`/invitations/${encodeURIComponent(token)}/accept`, 'POST') },
    async selectTenant(tenantId: string) { await send('/session/switch-tenant', 'POST', { tenantId }) },
    async logout() { await send('/auth/logout', 'POST') },
    tenant: (signal?: AbortSignal) => json(send('/tenant', 'GET', undefined, signal), tenantSchema),
    usage: (signal?: AbortSignal) => json(send('/tenant/usage', 'GET', undefined, signal), usageSchema),
    plugins: (cursor?: string | null, signal?: AbortSignal) => json(send(withCursor('/plugins', cursor), 'GET', undefined, signal), pluginsSchema),
    audit: (cursor?: string | null, signal?: AbortSignal) => json(send(withCursor('/audit', cursor), 'GET', undefined, signal), auditSchema),
    platformTenants: (cursor?: string | null, signal?: AbortSignal) => json(send(withCursor('/api/platform/v1/tenants', cursor), 'GET', undefined, signal), platformTenantsSchema),
  }
}

export type WrongformClient = ReturnType<typeof createWrongformClient>

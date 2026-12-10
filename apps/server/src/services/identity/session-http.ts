import { v } from '@oxog/vld'
import { WfError } from '@wrongform/kernel'
import type { IdentitySessions, IssuedAdminSession, PermissionSet } from '@wrongform/kernel'
import type { HttpRequest } from '../../http/route.js'
import { readSessionCredentials, sessionCookieNames } from '../../http/security.js'
import type { HttpIdentity } from '../../http/security.js'
import type { TenantSessionPolicy } from './tenant-sso-policy.js'

export interface SessionAuthenticatorOptions {
  readonly sessions: Pick<IdentitySessions, 'verify'>
  readonly tenantSso?: TenantSessionPolicy
  readonly resolvePermissions: (userId: string, tenantId: string) => Promise<PermissionSet | null>
}

export function createSessionAuthenticator({ sessions, resolvePermissions, tenantSso }: SessionAuthenticatorOptions) {
  return async ({ request }: Pick<HttpRequest, 'request'>): Promise<HttpIdentity | null> => {
    const { token } = readSessionCredentials(request)
    if (!token) return null
    const session = await sessions.verify(token)
    if (!session || session.mfaPending) return null
    const { userId, tenantId, csrfToken, locale } = session
    if (tenantId !== null) await tenantSso?.enforce(tenantId, session)
    const permissions = tenantId === null ? { tenant: new Set<string>(), workspaces: new Map() }
      : await resolvePermissions(userId, tenantId)
    return permissions && { kind: 'session', id: userId, tenantId, permissions, csrfToken, locale }
  }
}

export function createPlatformAuthenticator({ sessions }: Pick<SessionAuthenticatorOptions, 'sessions'>) {
  return async ({ request }: HttpRequest): Promise<Extract<HttpIdentity, { kind: 'session' }> | null> => {
    const { token } = readSessionCredentials(request)
    const session = token ? await sessions.verify(token) : null
    if (!session) return null
    if (!session.isPlatformAdmin || session.mfaPending || session.mfaVerifiedAt === null) {
      throw new WfError('auth.forbidden', 'Platform administration requires a verified second factor')
    }
    return {
      kind: 'session', id: session.userId, tenantId: null, csrfToken: session.csrfToken, locale: session.locale,
      permissions: { tenant: new Set(), workspaces: new Map() },
    }
  }
}

type SessionCredentials = Pick<IssuedAdminSession, 'token' | 'csrfToken'>

function serializeSessionCookies({ token, csrfToken }: SessionCredentials, names: typeof sessionCookieNames.host): readonly [string, string] {
  return [
    `${names.session}=${encodeURIComponent(token)}; Path=/; Secure; HttpOnly; SameSite=Lax`,
    `${names.csrf}=${encodeURIComponent(csrfToken)}; Path=/; Secure; SameSite=Lax`,
  ]
}

export function sessionCookies(credentials: SessionCredentials): readonly [string, string] {
  return serializeSessionCookies(credentials, sessionCookieNames.host)
}

function expiredCookies(names: typeof sessionCookieNames.host): readonly string[] {
  return serializeSessionCookies({ token: '', csrfToken: '' }, names).map(cookie => `${cookie}; Max-Age=0`)
}

export function issuedSessionCookies(credentials: SessionCredentials): readonly string[] {
  return [...sessionCookies(credentials), ...expiredCookies(sessionCookieNames.legacy)]
}

export const primarySignInResult = v.union([
  v.strictObject({ mfaRequired: v.literal(false) }),
  v.strictObject({ mfaRequired: v.literal(true), challengeId: v.string() }),
])

export function primarySignInResponse(session: IssuedAdminSession): Response {
  const headers = new Headers({ 'Cache-Control': 'no-store' })
  for (const cookie of issuedSessionCookies(session)) headers.append('Set-Cookie', cookie)
  return Response.json(session.mfaPending ? { mfaRequired: true, challengeId: session.id } : { mfaRequired: false }, { headers })
}

export function clearedSession() {
  const headers = new Headers({ 'Cache-Control': 'no-store' })
  for (const names of Object.values(sessionCookieNames)) {
    for (const cookie of expiredCookies(names)) headers.append('Set-Cookie', cookie)
  }
  return new Response(null, { status: 204, headers })
}

export function sessionProof(request: Request): Pick<IssuedAdminSession, 'token' | 'csrfToken'> {
  const { token, csrfToken } = readSessionCredentials(request)
  if (!token) throw new WfError('auth.unauthenticated', 'Authentication is required')
  if (!csrfToken || csrfToken !== request.headers.get('x-wf-csrf')) {
    throw new WfError('auth.csrf_invalid', 'The CSRF token is missing or invalid')
  }
  return { token, csrfToken }
}

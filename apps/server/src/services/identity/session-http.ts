import { WfError } from '@wrongform/kernel'
import type { IdentitySessions, IssuedAdminSession, PermissionSet } from '@wrongform/kernel'
import type { HttpRequest } from '../../http/route.js'
import { readUniqueCookie } from '../../http/security.js'
import type { HttpIdentity } from '../../http/security.js'

export interface SessionAuthenticatorOptions {
  readonly sessions: Pick<IdentitySessions, 'verify'>
  readonly resolvePermissions: (userId: string, tenantId: string) => Promise<PermissionSet | null>
}

export function createSessionAuthenticator({ sessions, resolvePermissions }: SessionAuthenticatorOptions) {
  return async ({ request }: HttpRequest): Promise<HttpIdentity | null> => {
    const token = readUniqueCookie(request, 'wf_session')
    if (!token) return null
    const session = await sessions.verify(token)
    if (!session || session.mfaPending) return null
    const { userId, tenantId, csrfToken, locale } = session
    const permissions = tenantId === null ? { tenant: new Set<string>(), workspaces: new Map() }
      : await resolvePermissions(userId, tenantId)
    return permissions && { kind: 'session', id: userId, tenantId, permissions, csrfToken, locale }
  }
}

export function sessionCookies({ token, csrfToken }: Pick<IssuedAdminSession, 'token' | 'csrfToken'>): readonly [string, string] {
  return [
    `wf_session=${encodeURIComponent(token)}; Path=/; Secure; HttpOnly; SameSite=Lax`,
    `wf_csrf=${encodeURIComponent(csrfToken)}; Path=/; Secure; SameSite=Lax`,
  ]
}

export function sessionProof(request: Request): Pick<IssuedAdminSession, 'token' | 'csrfToken'> {
  const token = readUniqueCookie(request, 'wf_session')
  if (!token) throw new WfError('auth.unauthenticated', 'Authentication is required')
  const csrfToken = readUniqueCookie(request, 'wf_csrf')
  if (!csrfToken || csrfToken !== request.headers.get('x-wf-csrf')) {
    throw new WfError('auth.csrf_invalid', 'The CSRF token is missing or invalid')
  }
  return { token, csrfToken }
}

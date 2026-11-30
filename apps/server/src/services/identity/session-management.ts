import { WfError } from '@wrongform/kernel'
import type { IdentitySessions, PermissionSet } from '@wrongform/kernel'
import { meSchema, switchTenantSchema } from '../../api/schemas/identity.js'
import { jsonBodyRoute, jsonResponse } from '../../http/json.js'
import type { HttpRoute } from '../../http/route.js'
import { readUniqueCookie } from '../../http/security.js'
import { sessionCookies, sessionProof } from './session-http.js'
import type { SessionAuthenticatorOptions } from './session-http.js'

interface SessionManagementOptions {
  readonly sessions: Pick<IdentitySessions, 'verify' | 'profile' | 'switchTenant' | 'logout'>
  readonly resolvePermissions: SessionAuthenticatorOptions['resolvePermissions']
}

const noStore = { 'Cache-Control': 'no-store' } as const

export function createSessionManagementRoutes({ sessions, resolvePermissions }: SessionManagementOptions): readonly HttpRoute[] {
  return [{
    method: 'get', path: '/api/v1/me', operationId: 'getCurrentUser', summary: 'Get the current account and tenant permissions',
    responses: { 200: { description: 'Current account', schema: meSchema } },
    async handler({ request }) {
      const token = readUniqueCookie(request, 'wf_session')
      const session = token ? await sessions.verify(token) : null
      if (!session || session.mfaPending) throw new WfError('auth.unauthenticated', 'Authentication is required')
      const profile = await sessions.profile(session.userId)
      if (!profile) throw new WfError('auth.unauthenticated', 'Authentication is required')
      const { tenantId } = session
      let { memberships } = profile
      let permissions: PermissionSet | null = null
      if (tenantId && memberships.some(membership => membership.tenantId === tenantId)) {
        try {
          permissions = await resolvePermissions(session.userId, tenantId)
        } catch (error) {
          if (!(error instanceof WfError) || error.code !== 'tenant.suspended') throw error
          memberships = memberships.filter(membership => membership.tenantId !== tenantId)
        }
      }
      return jsonResponse({
        ...profile,
        memberships,
        activeTenantId: permissions ? tenantId : null,
        permissions: {
          tenant: permissions ? [...permissions.tenant].sort() : [],
          workspaces: permissions ? Object.fromEntries([...permissions.workspaces].map(([id, grants]) => [id, [...grants].sort()])) : {},
        },
      }, 200, noStore)
    },
  }, jsonBodyRoute({
    method: 'post', path: '/api/v1/session/switch-tenant', operationId: 'switchSessionTenant', summary: 'Select a tenant for this session',
    body: switchTenantSchema, maxBodyBytes: 1_024,
    responses: { 204: { description: 'Tenant selected' } },
  }, async ({ request }, { tenantId }) => {
    await sessions.switchTenant(sessionProof(request), tenantId)
    return new Response(null, { status: 204, headers: noStore })
  }), {
    method: 'post', path: '/api/v1/auth/logout', operationId: 'logout', summary: 'Revoke the current session',
    responses: { 204: { description: 'Session revoked' } },
    async handler({ request }) {
      await sessions.logout(sessionProof(request))
      const headers = new Headers(noStore)
      for (const cookie of sessionCookies({ token: '', csrfToken: '' })) headers.append('Set-Cookie', `${cookie}; Max-Age=0`)
      return new Response(null, { status: 204, headers })
    },
  }]
}

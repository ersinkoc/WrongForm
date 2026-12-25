import { accountSessionId, isFederatedLogin, WfError } from '@wrongform/kernel'
import type { IdentitySessions, PermissionSet } from '@wrongform/kernel'
import { accountSessionsPage, meSchema, switchTenantSchema } from '../../api/schemas/identity.js'
import { jsonBodyRoute, jsonResponse } from '../../http/json.js'
import type { HttpRoute } from '../../http/route.js'
import { readSessionCredentials } from '../../http/security.js'
import { page, pagination, paging } from '../tenancy/pagination.js'
import { clearedSession, sessionProof } from './session-http.js'
import type { SessionAuthenticatorOptions } from './session-http.js'
import type { TenantNetworkPolicy } from './tenant-network.js'
import type { TenantSessionPolicy } from './tenant-sso-policy.js'

interface SessionManagementOptions {
  readonly sessions: Pick<IdentitySessions, 'verify' | 'profile' | 'switchTenant' | 'logout' | 'listOwnSessions' | 'revokeOwnSession' | 'revokeOwnSessions'>
  readonly resolvePermissions: SessionAuthenticatorOptions['resolvePermissions']
  readonly tenantNetwork?: Pick<TenantNetworkPolicy, 'enforceWithin'> & Partial<Pick<TenantNetworkPolicy, 'enforce'>>
  readonly tenantSso?: TenantSessionPolicy
}

const noStore = { 'Cache-Control': 'no-store' } as const

export function createSessionManagementRoutes({ sessions, resolvePermissions, tenantNetwork, tenantSso }: SessionManagementOptions): readonly HttpRoute[] {
  return [{
    method: 'get', path: '/api/v1/me', operationId: 'getCurrentUser', summary: 'Get the current account and tenant permissions',
    responses: { 200: { description: 'Current account', schema: meSchema } },
    async handler({ request, clientIp }) {
      const { token } = readSessionCredentials(request)
      const session = token ? await sessions.verify(token) : null
      if (!session || session.mfaPending) throw new WfError('auth.unauthenticated', 'Authentication is required')
      const profile = await sessions.profile(session.userId)
      if (!profile) throw new WfError('auth.unauthenticated', 'Authentication is required')
      const { tenantId } = session
      let memberships = isFederatedLogin(session.primaryMethod) ? profile.memberships.filter(membership => membership.tenantId === tenantId) : profile.memberships
      let permissions: PermissionSet | null = null
      if (tenantId && memberships.some(membership => membership.tenantId === tenantId)) {
        try {
          await tenantNetwork?.enforce?.(tenantId, clientIp)
          await tenantSso?.enforce(tenantId, session)
          permissions = await resolvePermissions(session.userId, tenantId)
        } catch (error) {
          if (!(error instanceof WfError) || !['tenant.suspended', 'auth.tenant_network_denied', 'auth.tenant_sso_required', 'auth.tenant_mfa_required', 'auth.tenant_session_expired'].includes(error.code)) throw error
          if (error.code === 'tenant.suspended') memberships = memberships.filter(membership => membership.tenantId !== tenantId)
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
  }, {
    method: 'get', path: '/api/v1/me/sessions', operationId: 'listAccountSessions', summary: 'List active sessions for the current account',
    parameters: paging, responses: { 200: { description: 'Active account session page', schema: accountSessionsPage } },
    async handler({ request }) {
      const { token } = readSessionCredentials(request)
      if (!token) throw new WfError('auth.unauthenticated', 'Authentication is required')
      const options = pagination(request, 'account-sessions', accountSessionId)
      const rows = await sessions.listOwnSessions(token, options)
      const items = rows.map(row => ({ ...row, createdAt: row.createdAt.toISOString(), expiresAt: row.expiresAt.toISOString() }))
      return jsonResponse(page('account-sessions', items, options.limit), 200, noStore)
    },
  }, {
    method: 'delete', path: '/api/v1/me/sessions', operationId: 'revokeAccountSessions', summary: 'End all active sessions for the current account',
    responses: { 204: { description: 'All active sessions in the current account scope are closed' }, 403: { description: 'Recent sign-in is required' } },
    async handler({ request }) {
      await sessions.revokeOwnSessions(sessionProof(request))
      return clearedSession()
    },
  }, {
    method: 'delete', path: '/api/v1/me/sessions/{id}', operationId: 'revokeAccountSession', summary: 'Revoke another session for the current account',
    parameters: [{ name: 'id', in: 'path', required: true, schema: accountSessionId }],
    responses: { 204: { description: 'The other session is closed' }, 403: { description: 'The session proof or recent authentication is missing' } },
    async handler({ request, params }) {
      await sessions.revokeOwnSession(sessionProof(request), accountSessionId.parse(params.id))
      return new Response(null, { status: 204, headers: noStore })
    },
  }, jsonBodyRoute({
    method: 'post', path: '/api/v1/session/switch-tenant', operationId: 'switchSessionTenant', summary: 'Select a tenant for this session',
    body: switchTenantSchema, maxBodyBytes: 1_024,
    responses: { 204: { description: 'Tenant selected' } },
  }, async ({ request, clientIp }, { tenantId }) => {
    await sessions.switchTenant(sessionProof(request), tenantId, async (tx, session, identityTx) => {
      await tenantNetwork?.enforceWithin(tx, tenantId, clientIp)
      await tenantSso?.enforceWithin(identityTx, tenantId, session)
    })
    return new Response(null, { status: 204, headers: noStore })
  }), {
    method: 'post', path: '/api/v1/auth/logout', operationId: 'logout', summary: 'Revoke the current session',
    responses: { 204: { description: 'Session revoked or already inactive' } },
    async handler({ request }) {
      const proof = sessionProof(request)
      try {
        await sessions.logout(proof)
      } catch (error) {
        if (!(error instanceof WfError) || error.code !== 'auth.unauthenticated') throw error
      }
      return clearedSession()
    },
  }]
}

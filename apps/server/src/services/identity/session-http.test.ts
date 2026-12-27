import { v } from '@oxog/vld'
import { RequestContextStore, WfError } from '@wrongform/kernel'
import type { AdminSession, PermissionSet } from '@wrongform/kernel'
import { expect, test, vi } from 'vitest'
import { createHttpApp } from '../../http/app.js'
import { recordTag } from '../tenancy/record-revision.js'
import { createOidcProviderSettingsRoutes } from './oidc-provider-settings.js'
import { verifyPasskeyAssertion } from './passkey-login.js'
import { createSamlProviderSettingsRoutes } from './saml-provider-settings.js'
import { changeScimUser } from './scim-users.js'
import { createSessionAuthenticator, sessionCookies } from './session-http.js'
import { createSessionManagementRoutes } from './session-management.js'

const authenticated: AdminSession = {
  id: 'ses_fixture', userId: 'usr_fixture', locale: 'tr', tenantId: 'tnt_fixture',
  mfaPending: false, mfaVerifiedAt: null, mfaMethod: null, isPlatformAdmin: false, primaryMethod: null,
  csrfToken: 'bound-csrf', expiresAt: new Date('2026-12-01T12:00:00Z'),
}

test('uses hashed-store verification and tenant permissions before granting HTTP identity and checking CSRF', async () => {
  const verify = vi.fn<(token: string) => Promise<AdminSession | null>>(async () => authenticated)
  const resolvePermissions = vi.fn<() => Promise<PermissionSet | null>>(async () => ({ tenant: new Set(['forms:edit']), workspaces: new Map() }))
  const requests = new RequestContextStore()
  const app = createHttpApp({
    version: '1.0.0', readiness: { postgres: () => true, migrations: () => true, criticalPlugins: () => true },
    security: { requests, authenticate: createSessionAuthenticator({ sessions: { verify }, resolvePermissions }) },
    routes: [{
      method: 'post', path: '/api/v1/fixture', operationId: 'testSessionScope', summary: 'Session fixture', authentication: 'required',
      responses: { 200: { description: 'ok' } },
      handler() {
        const { actor, tenantId, locale, permissions } = requests.require()
        return Response.json({ actor, tenantId, locale, edit: permissions.tenant.has('forms:edit') })
      },
    }],
  })
  const invoke = (cookie: string, csrf = 'bound-csrf') => app.fetch(new Request('https://wrongform.test/api/v1/fixture', {
    method: 'POST', headers: { cookie, 'x-wf-csrf': csrf },
  }))
  const cookie = '__Host-wf_session=credential; __Host-wf_csrf=bound-csrf'
  const unprefixed = 'wf_session=credential; wf_csrf=bound-csrf'
  expect((await invoke('__Host-wf_session=first; __Host-wf_session=second; __Host-wf_csrf=bound-csrf')).status).toBe(401)
  expect((await invoke(unprefixed)).status).toBe(401)
  expect((await invoke('__Host-wf_session=; ' + unprefixed)).status).toBe(401)
  expect(verify).not.toHaveBeenCalled()
  expect((await invoke(cookie, 'another-session')).status).toBe(403)
  const allowed = await invoke(cookie)
  expect(allowed.status).toBe(200)
  expect(await allowed.json()).toEqual({ actor: { kind: 'user', id: authenticated.userId }, tenantId: authenticated.tenantId, locale: 'tr', edit: true })
  expect(verify).toHaveBeenCalledWith('credential')
  expect(resolvePermissions).toHaveBeenCalledWith(authenticated.userId, authenticated.tenantId)
  verify.mockResolvedValueOnce({ ...authenticated, mfaPending: true })
  expect((await invoke(cookie)).status).toBe(401)
  verify.mockResolvedValueOnce(null)
  expect((await invoke(cookie)).status).toBe(401)
  resolvePermissions.mockResolvedValueOnce(null)
  expect((await invoke(cookie)).status).toBe(401)
  verify.mockResolvedValueOnce({ ...authenticated, tenantId: null })
  expect(await (await invoke(cookie)).json()).toMatchObject({ tenantId: null, edit: false })
  expect((await invoke(cookie + '; ' + unprefixed)).status).toBe(200)
  expect((await invoke('__Host-wf_session=credential; ' + unprefixed)).status).toBe(403)
  expect((await invoke(cookie + '; __Host-wf_csrf=bound-csrf')).status).toBe(403)
})

test('sets secure, host-only cookies and exposes only the CSRF cookie to client scripts', () => {
  expect(sessionCookies({ token: 'credential', csrfToken: 'bound-csrf' })).toEqual([
    '__Host-wf_session=credential; Path=/; Secure; HttpOnly; SameSite=Lax',
    '__Host-wf_csrf=bound-csrf; Path=/; Secure; SameSite=Lax',
  ])
})

test('enforces delegation checks when patching already-enabled OIDC or SAML providers', async () => {
  const tenantId = 'tnt_01J00000000000000000000001'
  const oidcId = 'oid_01J00000000000000000000001'
  const samlId = 'sam_01J00000000000000000000001'
  const now = new Date('2026-12-25T00:00:00Z')
  const claimMapping = { source: 'group' as const, attribute: 'groups', rules: [{ equals: 'admins', roleKey: 'owner' }], syncOnLogin: true }
  const oidcRow = {
    id: oidcId, name: 'Corp OIDC', issuer: 'https://corp-idp.example.test/', clientId: 'corp-client',
    scopes: ['openid', 'email'], trustedOrigins: [], claimMapping, enabled: true, createdAt: now, updatedAt: now, revision: '1',
  }
  const samlRow = {
    id: samlId, name: 'Corp SAML', idpEntityId: 'https://corp-saml.example.test/idp', entryPoint: 'https://corp-saml.example.test/sso',
    certificates: ['-----BEGIN CERTIFICATE-----\nMII=\n-----END CERTIFICATE-----'], emailAttribute: 'email', nameAttribute: null,
    claimMapping, enabled: true, portalLoginEnabled: false, createdAt: now, updatedAt: now, revision: '1',
  }
  const requests = new RequestContextStore()
  const makeKernel = (row: typeof oidcRow | typeof samlRow) => {
    const tx = {
      query: async (sql: string) => {
        if (sql.includes('FROM core.tenants') && sql.includes('FOR')) return [{ status: 'active' }]
        if (sql.includes('FROM core.memberships')) return [{ permissions: ['tenant:read', 'tenant:manage'] }]
        if (sql.includes('FROM core.oidc_providers') || sql.includes('FROM core.saml_providers')) return [row]
        if (sql.includes('FROM core.roles')) return [{ key: 'owner', permissions: ['tenant:manage', 'members:manage', 'roles:manage'] }]
        return []
      },
    }
    return {
      requests,
      events: { outbox: { transaction: async (_scope: unknown, run: (sql: typeof tx) => Promise<unknown>) => run(tx) } },
    }
  }
  const oidcPatch = createOidcProviderSettingsRoutes(makeKernel(oidcRow) as never, { putWithin: async () => {} }, 'https://forms.example.test')
    .find(route => route.operationId === 'updateOidcProvider')
  const samlPatch = createSamlProviderSettingsRoutes(makeKernel(samlRow) as never, 'https://forms.example.test')
    .find(route => route.operationId === 'updateSamlProvider')
  const ctx = {
    tenantId, requestId: 'req_1', actor: { kind: 'user' as const, id: 'usr_01J00000000000000000000001' },
    locale: 'en', now, permissions: { tenant: new Set(['tenant:read', 'tenant:manage']), workspaces: new Map() },
  }
  await requests.run(ctx, async () => {
    await expect(oidcPatch?.handler({
      request: new Request(`https://forms.example.test/api/v1/tenant/oidc-providers/${oidcId}`, {
        method: 'PATCH', headers: { 'content-type': 'application/json', 'if-match': recordTag(['oidc-provider', oidcId, '1']) },
        body: JSON.stringify({ issuer: 'https://evil-idp.example.test/' }),
      }),
      params: { id: oidcId }, requestId: 'req_1', clientIp: '127.0.0.1', consumeRateLimit: async () => {},
    } as never)).rejects.toMatchObject({ code: 'auth.forbidden' })
    await expect(samlPatch?.handler({
      request: new Request(`https://forms.example.test/api/v1/tenant/saml-providers/${samlId}`, {
        method: 'PATCH', headers: { 'content-type': 'application/json', 'if-match': recordTag(['saml-provider', samlId, '1']) },
        body: JSON.stringify({ entryPoint: 'https://evil-saml.example.test/sso' }),
      }),
      params: { id: samlId }, requestId: 'req_1', clientIp: '127.0.0.1', consumeRateLimit: async () => {},
    } as never)).rejects.toMatchObject({ code: 'auth.forbidden' })
  })
})

test('withholds active tenant permissions and skips SSO activity refresh on GET /api/v1/me when tenantNetwork denies clientIp', async () => {
  const tenantId = 'tnt_01J00000000000000000000001'
  const userId = 'usr_01J00000000000000000000001'
  const ssoEnforce = vi.fn(async () => {})
  const routes = createSessionManagementRoutes({
    sessions: {
      verify: async () => ({ ...authenticated, userId, tenantId }),
      profile: async () => ({
        user: { id: userId, email: 'a@example.test', name: 'Alice', isPlatformAdmin: false, mfaEnrolled: false },
        memberships: [{ tenantId, tenantSlug: 'acme', tenantName: 'Acme', roleKey: 'owner', roleName: 'Owner' }],
      } as never),
      switchTenant: async () => {}, logout: async () => {},
      listOwnSessions: async () => [], revokeOwnSession: async () => {}, revokeOwnSessions: async () => {},
    },
    resolvePermissions: async () => ({ tenant: new Set(['tenant:manage']), workspaces: new Map() }),
    tenantNetwork: {
      enforce: async (_t, ip) => { if (ip !== '192.0.2.10') throw new WfError('auth.tenant_network_denied', 'Denied') },
      enforceWithin: async () => {},
    },
    tenantSso: { enforce: ssoEnforce, enforceWithin: async () => {} } as never,
  })
  const meRoute = routes.find(route => route.operationId === 'getCurrentUser')
  const denied = await meRoute?.handler({
    request: new Request('https://forms.example.test/api/v1/me', { headers: { cookie: '__Host-wf_session=' + 'A'.repeat(43) } }),
    params: {}, requestId: 'req_1', clientIp: '198.51.100.4', consumeRateLimit: async () => {},
  } as never)
  expect(await denied?.json()).toMatchObject({ activeTenantId: null, permissions: { tenant: [], workspaces: {} } })
  expect(ssoEnforce).not.toHaveBeenCalled()
})

test('strips null userHandle before calling passkey provider on user-scoped assertions', async () => {
  const userId = 'usr_01J00000000000000000000001'
  const credentialId = 'cred_12345'
  const base64url = v.string().min(1).regex(/^[A-Za-z0-9_-]+$/u)
  const providerSchema = v.object({
    id: base64url, rawId: base64url, type: v.literal('public-key'), clientExtensionResults: v.object({}),
    response: v.object({ clientDataJSON: base64url, authenticatorData: base64url, signature: base64url, userHandle: base64url.exactOptional() }),
  })
  const tx = {
    query: async (sql: string) => sql.includes('SELECT')
      ? [{ id: 'pky_01J00000000000000000000001', userId, rpId: 'forms.example.test', credentialId, publicKey: Buffer.from([1, 2, 3]), counter: 1 }]
      : [{ id: 'pky_01J00000000000000000000001' }],
  }
  const provider = {
    registrationOptions: async () => ({}), verifyRegistration: async () => null, authenticationOptions: async () => ({}),
    verifyAuthentication: async ({ response }: { response: unknown }) => providerSchema.safeParse(response).success ? 2 : null,
  }
  const result = await verifyPasskeyAssertion(tx as never, provider as never, {
    origin: 'https://forms.example.test', rpId: 'forms.example.test', challenge: 'A'.repeat(43), userId,
    response: {
      id: credentialId, rawId: credentialId, type: 'public-key', clientExtensionResults: {},
      response: { clientDataJSON: 'abc', authenticatorData: 'def', signature: 'ghi', userHandle: null },
    },
  })
  expect(result).toBe(userId)
})

test('blocks SCIM activation of invited memberships and resets removed owner roles to viewer', async () => {
  const tenantId = 'tnt_01J00000000000000000000001'
  const credentialId = 'sct_01J00000000000000000000001'
  const scimId = 'scu_01J00000000000000000000001'
  const userId = 'usr_01J00000000000000000000001'
  const now = new Date('2026-03-20T15:00:00.000Z')
  const runCase = async (overrides: Record<string, unknown>) => {
    let updatedSql = ''
    let updatedRole: unknown = null
    const row = {
      id: scimId, userName: 'alice@example.test', displayName: 'Alice', externalId: null,
      active: false, createdAt: now, updatedAt: now, userId, membershipId: 'mem_1',
      status: 'removed', roleId: 'rol_owner', key: 'owner', isSystem: true, directoryManagesRole: false,
      roleArchived: false, permissions: ['tenant:manage', 'members:manage'], deletedAt: null, ...overrides,
    }
    const tx = {
      query: async (sql: string, params?: unknown[]) => {
        if (sql.includes('FROM core.tenants')) return [{ status: 'active' }]
        if (sql.includes('s.directory_manages_role AS "directoryManagesRole"')) return [row]
        if (sql.includes('FROM core.users WHERE id = $1')) return [{ status: 'active', platformAdministrator: false }]
        if (sql.includes('core.tenant_domains')) return [{ id: 'dom_1' }]
        if (sql.includes('core.roles') && sql.includes("key = 'viewer'")) return [{ id: 'rol_viewer' }]
        if (sql.includes('FROM core.plans')) {
          return [{ planId: 'starter', planName: 'Fixture', limits: { members: 100, forms: 100, submissionsPerMonth: 1000, storageBytes: 1000000 }, used: '1' }]
        }
        if (sql.includes('UPDATE core.memberships SET status')) { updatedSql = sql; updatedRole = params?.[2] ?? null; return [{ id: 'mem_1' }] }
        if (sql.includes('SELECT s.id, s.user_name')) {
          return [{ id: scimId, userName: 'alice@example.test', displayName: 'Alice', externalId: null, active: true, createdAt: now, updatedAt: now }]
        }
        return []
      },
    }
    await changeScimUser(tx as never, { tenantId, credentialId }, scimId, { active: true })
    return { updatedSql, updatedRole }
  }
  await expect(runCase({ status: 'invited', roleId: 'rol_editor', key: 'editor', permissions: ['submissions:read'], directoryManagesRole: true }))
    .rejects.toMatchObject({ code: 'conflict.scim_membership' })
  const reactivated = await runCase({ status: 'removed', roleId: 'rol_owner', key: 'owner', permissions: ['tenant:manage'], directoryManagesRole: false })
  expect(reactivated.updatedRole).toBe('rol_viewer')
  expect(reactivated.updatedSql).toContain('invite_token_hash = NULL')
})

import { v } from '@oxog/vld'
import { createIdentitySessions, createRateLimiter, createWrongformKernel, newId, runCoreMigrations, SecretKeyRing, systemRolePermissions } from '@wrongform/kernel'
import {
  createHttpApp, createSessionAuthenticator, createTenantApiKeyPolicyRoutes, createTenantDomainRoutes, createTenantMfaSettingsRoutes,
  createTenantNetworkPolicy, createTenantNetworkSettingsRoutes, createTenantPasswordPolicyRoutes,
  createTenantSessionSettingsRoutes, createTenantSettingsRoutes, createTenantSsoSettingsRoutes, createTenantWorkspaceRoutes, sessionCookies,
} from '@wrongform/server'
import { expect, test } from 'vitest'
import { identityDatabase } from './identity-test-fixture.js'
import { withTestDatabase } from './test-database.js'

const publicUrl = 'https://wrongform.test'
const platformTtlHours = 24
const roles = ['owner', 'admin', 'editor', 'reviewer', 'viewer'] as const
const rolePage = v.object({ items: v.array(v.object({ id: v.string(), key: v.string() })) })
const identity = v.object({ id: v.string() })
const domainPage = v.object({ items: v.array(v.record(v.string(), v.unknown())) })
const domainDetails = v.object({ proof: v.string() })

function revision(response: Response) {
  return { 'If-Match': response.headers.get('etag') ?? expect.unreachable('Expected the current revision') }
}

function policyChanges(offset: number) {
  return [
    { path: '/password-policy', body: { minLength: 14 + offset } },
    { path: '/api-key-policy', body: { maxDays: 30 + offset } },
    { path: '/session-policy', body: { hours: 10 + offset } },
    { path: '/session-policy/idle', body: { minutes: 45 + offset } },
    { path: '/network-policy', body: { ipAllowlist: [offset === 0 ? '192.0.2.0/24' : '192.0.2.0/25'] } },
    { path: '/mfa-policy', body: { requirement: 'optional', methods: [offset === 0 ? 'totp' : 'passkey'] } },
    { path: '/sso-policy', body: { required: false } },
  ]
}

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')('keeps security policies owner-only and general reads scoped to organization administrators', async () => {
  await withTestDatabase(async ({ pool }) => {
    await runCoreMigrations(pool)
    const database = identityDatabase(pool)
    const masterKey = Buffer.alloc(32, 179)
    const kernel = await createWrongformKernel({ directory: process.cwd(), database, plugins: [],
      secretKeys: new SecretKeyRing(1, [{ version: 1, key: masterKey }]), hookLogger: { warn() {}, error() {} } })
    try {
      const { resolvePermissions } = kernel.authorization ?? expect.unreachable('Expected PostgreSQL authorization')
      const sessions = createIdentitySessions(database, { masterKey })
      const network = createTenantNetworkPolicy(database, platformTtlHours)
      const identityOptions = { kernel, sessions, publicUrl, platformTtlHours }
      const dnsProofs = new Map<string, string>()
      const app = createHttpApp({
        version: '1.0.0', readiness: { postgres: () => true, migrations: () => true, criticalPlugins: () => true },
        rateLimiter: createRateLimiter(database, { secret: masterKey }),
        security: { requests: kernel.requests, authenticate: createSessionAuthenticator({ sessions, resolvePermissions }),
          enforceTenantNetwork: network.enforce },
        routes: [
          ...createTenantSettingsRoutes({ kernel }),
          ...createTenantPasswordPolicyRoutes(kernel, platformTtlHours),
          ...createTenantApiKeyPolicyRoutes(kernel, platformTtlHours),
          ...createTenantNetworkSettingsRoutes(kernel, platformTtlHours),
          ...createTenantSessionSettingsRoutes(kernel, platformTtlHours),
          ...createTenantMfaSettingsRoutes(identityOptions),
          ...createTenantSsoSettingsRoutes(identityOptions),
          ...createTenantDomainRoutes(kernel, new URL(publicUrl), async ({ hostname, proof, method }) =>
            method === 'dns' && dnsProofs.get(hostname) === proof),
          ...createTenantWorkspaceRoutes({ kernel }),
        ],
      })
      const users = await Promise.all(roles.map(async key => {
        const id = newId('usr')
        await pool.query('INSERT INTO core.users (id,name,email) VALUES ($1,$2,$3)', [id, key, key + '@example.test'])
        return { id, key }
      }))
      const owner = users.find(user => user.key === 'owner') ?? expect.unreachable('Expected the owner')

      async function signIn(userId: string, tenantId: string, resource = '/tenant') {
        const session = await sessions.issue(userId, { mfaSatisfied: false })
        await sessions.switchTenant(session, tenantId)
        const cookie = sessionCookies(session).map(value => value.split(';', 1)[0]).join('; ')
        return async (path: string, status: number, method = 'GET', body?: object, headers?: Record<string, string>) => {
          const response = await app.fetch(new Request(publicUrl + '/api/v1' + resource + path, { method,
            headers: { cookie, 'X-WF-CSRF': session.csrfToken, ...(body && { 'Content-Type': 'application/json' }), ...headers },
            ...(body && { body: JSON.stringify(body) }),
          }), '192.0.2.19')
          expect(response.status, method + ' ' + path).toBe(status)
          return response
        }
      }

      async function seedOrganization(slug: string, offset: number) {
        const tenantId = newId('tnt')
        const root = newId('ws')
        await pool.query('INSERT INTO core.plans (id,name,limits) VALUES ($1,$1,$2)', [slug, { forms: 20 + offset, customDomains: 10 }])
        await pool.query("INSERT INTO core.tenants (id,slug,name,plan_id,status) VALUES ($1,$2,$2,$2,'active')", [tenantId, slug])
        await pool.query('INSERT INTO core.workspaces (id,tenant_id,name) VALUES ($1,$2,$3)', [root, tenantId, slug + ' root'])
        const organizationRoles = []
        for (const { id, key } of users) {
          const roleId = newId('rol')
          organizationRoles.push({ id: roleId, key })
          await pool.query('INSERT INTO core.roles (id,tenant_id,key,name,permissions,is_system) VALUES ($1,$2,$3,$3,$4,true)',
            [roleId, tenantId, key, systemRolePermissions[key]])
          await pool.query("INSERT INTO core.memberships (id,tenant_id,user_id,role_id,status) VALUES ($1,$2,$3,$4,'active')",
            [newId('mem'), tenantId, id, roleId])
        }
        const domains = await signIn(owner.id, tenantId, '/domains')
        const registered = await domains('', 201, 'POST', { hostname: `${slug}.example.test` })
        const domain = `/${identity.parse(await registered.json()).id}`
        const workspaces = await signIn(owner.id, tenantId, '/workspaces')
        const workspace = await workspaces('', 201, 'POST', { parentId: root, name: 'Existing workspace' })
        const workspacePath = `/${identity.parse(await workspace.json()).id}`
        const workspaceRevision = revision(await workspaces(workspacePath, 200))
        const viewerRole = organizationRoles.find(role => role.key === 'viewer') ?? expect.unreachable('Expected the viewer role')
        return { tenantId, slug, offset, root, domain, domainRevision: revision(registered), workspacePath, workspaceRevision, viewerRole,
          roles: organizationRoles, ownerRequest: await signIn(owner.id, tenantId) }
      }

      const north = await seedOrganization('north-policy', 0)
      const south = await seedOrganization('south-policy', 1)
      for (const [current, other] of [[north, south], [south, north]] as const) {
        const own = current.ownerRequest
        const originalSettings = await own('', 200)
        const foreignSettings = await other.ownerRequest('', 200)
        const name = current.slug + ' updated'
        await own('', 409, 'PATCH', { name }, revision(foreignSettings))
        const settings = await own('', 200, 'PATCH', { name }, revision(originalSettings))
        expect(await settings.json()).toMatchObject({ id: current.tenantId, name })
        for (const { path, body } of policyChanges(current.offset)) {
          const before = await own(path, 200)
          const foreign = await other.ownerRequest(path, 200)
          const refused = await own(path, 409, 'PUT', body, revision(foreign))
          expect(await refused.json()).toMatchObject({ code: 'conflict.stale' })
          const saved = await own(path, 200, 'PUT', body, revision(before))
          expect(await saved.json()).toMatchObject(body)
        }
      }

      for (const [organization, foreign] of [[north, south], [south, north]] as const) {
        const own = organization.ownerRequest
        const choices = await own('/mfa-role-options', 200)
        const permittedRoles = rolePage.parse(await choices.json()).items
        expect(permittedRoles).toHaveLength(organization.roles.length)
        expect(permittedRoles).toEqual(expect.arrayContaining(organization.roles))
        const settings = revision(await own('', 200))
        const policies = await Promise.all(policyChanges(organization.offset).map(async ({ path, body }) => {
          const response = await own(path, 200)
          expect(await response.json()).toMatchObject(body)
          return { path, body, headers: revision(response) }
        }))
        for (const user of users) {
          const request = user.key === 'owner' ? own : await signIn(user.id, organization.tenantId)
          const read = user.key === 'owner' || user.key === 'admin'
          const settingsResponse = await request('', read ? 200 : 403)
          const usage = await request('/usage', read ? 200 : 403)
          if (read) {
            expect(await settingsResponse.json()).toMatchObject({ id: organization.tenantId, name: organization.slug + ' updated' })
            expect(await usage.json()).toMatchObject({ planId: organization.slug, limits: { forms: 20 + organization.offset },
              usage: { members: roles.length } })
          }
          const domain = await signIn(user.id, organization.tenantId, '/domains')
          const localDomainList = await domain('', read ? 200 : 403)
          await domain(organization.domain, read ? 200 : 403)
          const foreignStatus = read ? 404 : 403
          await domain(foreign.domain, foreignStatus)
          await domain(foreign.domain, foreignStatus, 'DELETE', undefined, foreign.domainRevision)
          await domain(foreign.domain, foreignStatus, 'PATCH', { archived: false }, foreign.domainRevision)
          await domain(foreign.domain + '/verify', foreignStatus, 'POST', { method: 'dns' }, foreign.domainRevision)
          const hostname = `${user.key}-${organization.slug}.example.test`
          const setup = await domain('', read ? 201 : 403, 'POST', { hostname })
          const workspace = await signIn(user.id, organization.tenantId, '/workspaces')
          await workspace(foreign.workspacePath, foreignStatus)
          await workspace(foreign.workspacePath, foreignStatus, 'PATCH', { name: 'Foreign rename' }, foreign.workspaceRevision)
          await workspace(foreign.workspacePath, foreignStatus, 'DELETE', undefined, foreign.workspaceRevision)
          await workspace('', foreignStatus, 'POST', { parentId: foreign.root, name: 'Foreign child' })
          const grant = { principalType: 'role', principalId: organization.viewerRole.id, permissions: ['forms:edit'] }
          await workspace(foreign.workspacePath + '/grants', foreignStatus, 'POST', grant)
          const created = await workspace('', read ? 201 : 403, 'POST', { parentId: organization.root, name: `${user.key} workspace` })
          if (read) {
            const listed = domainPage.parse(await localDomainList.json()).items
            expect(listed.map(item => `/${item.id}`)).toContain(organization.domain)
            expect(listed.map(item => `/${item.id}`)).not.toContain(foreign.domain)
            expect(listed.every(item => !Object.hasOwn(item, 'proof'))).toBe(true)
            const path = '/' + identity.parse(await setup.json()).id
            const pending = await domain(path, 200)
            dnsProofs.set(hostname, domainDetails.parse(await pending.json()).proof)
            const verified = await domain(path + '/verify', 200, 'POST', { method: 'dns' }, revision(pending))
            const verifiedDomain: unknown = await verified.json()
            expect(verifiedDomain).toMatchObject({ hostname, verifiedAt: expect.any(String) })
            expect(verifiedDomain).not.toHaveProperty('proof')
            await domain(path, 204, 'DELETE', undefined, revision(verified))
            const archived = await domain(path, 200)
            expect(await archived.json()).toMatchObject({ archivedAt: expect.any(String), proof: null })
            const restored = await domain(path, 200, 'PATCH', { archived: false }, revision(archived))
            expect(await restored.json()).toMatchObject({ hostname, verifiedAt: null, archivedAt: null })
            expect(await (await domain('', 200)).json()).toMatchObject({ items: expect.arrayContaining([expect.objectContaining({ hostname })]) })
            const newWorkspace = '/' + identity.parse(await created.json()).id
            const fresh = await workspace(newWorkspace, 200)
            const updated = await workspace(newWorkspace, 200, 'PATCH', { name: 'Renamed' }, revision(fresh))
            expect(await updated.json()).toMatchObject({ name: 'Renamed', parentId: organization.root })
            await workspace(newWorkspace + '/grants', 404, 'POST', { ...grant, principalId: foreign.viewerRole.id })
            const persisted = await workspace(newWorkspace + '/grants', 201, 'POST', grant)
            const grantPath = newWorkspace + '/grants/' + identity.parse(await persisted.json()).id
            const saved = await workspace(grantPath, 200)
            expect(await saved.json()).toMatchObject(grant)
            await workspace(grantPath, 204, 'DELETE', undefined, revision(saved))
            await workspace(newWorkspace, 204, 'DELETE', undefined, revision(await workspace(newWorkspace, 200)))
            await workspace(newWorkspace, 404)
          } else {
            await domain(organization.domain, 403, 'DELETE', undefined, organization.domainRevision)
            await domain(organization.domain, 403, 'PATCH', { archived: false }, organization.domainRevision)
            await domain(organization.domain + '/verify', 403, 'POST', { method: 'dns' }, organization.domainRevision)
            await workspace(organization.workspacePath, 403, 'PATCH', { name: 'Denied rename' }, organization.workspaceRevision)
            await workspace(organization.workspacePath, 403, 'DELETE', undefined, organization.workspaceRevision)
            await workspace(organization.workspacePath + '/grants', 403, 'POST', grant)
          }
          if (user.key === 'owner') continue
          await request('', 403, 'PATCH', { name: 'Denied settings edit' }, settings)
          await request('/mfa-role-options', 403)
          for (const { path, body, headers } of policies) {
            await request(path, 403)
            await request(path, 403, 'PUT', body, headers)
          }
        }
      }
    } finally { await kernel.stop() }
  })
}, 35_000)

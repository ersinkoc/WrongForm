import { v } from '@oxog/vld'
import { createIdentitySessions, createWrongformKernel, newId, runCoreMigrations, systemRolePermissions } from '@wrongform/kernel'
import {
  createHttpApp, createSessionAuthenticator, createTenantApiKeyPolicyRoutes, createTenantMfaSettingsRoutes,
  createTenantNetworkPolicy, createTenantNetworkSettingsRoutes, createTenantPasswordPolicyRoutes,
  createTenantSessionSettingsRoutes, createTenantSettingsRoutes, createTenantSsoSettingsRoutes, sessionCookies,
} from '@wrongform/server'
import { expect, test } from 'vitest'
import { identityDatabase } from './identity-test-fixture.js'
import { withTestDatabase } from './test-database.js'

const publicUrl = 'https://wrongform.test'
const platformTtlHours = 24
const roles = ['owner', 'admin', 'editor', 'reviewer', 'viewer'] as const
const rolePage = v.object({ items: v.array(v.object({ id: v.string(), key: v.string() })) })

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
    const kernel = await createWrongformKernel({ directory: process.cwd(), database, plugins: [], hookLogger: { warn() {}, error() {} } })
    try {
      const { resolvePermissions } = kernel.authorization ?? expect.unreachable('Expected PostgreSQL authorization')
      const sessions = createIdentitySessions(database, { masterKey: Buffer.alloc(32, 179) })
      const network = createTenantNetworkPolicy(database, platformTtlHours)
      const identityOptions = { kernel, sessions, publicUrl, platformTtlHours }
      const app = createHttpApp({
        version: '1.0.0', readiness: { postgres: () => true, migrations: () => true, criticalPlugins: () => true },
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
        ],
      })
      const users = await Promise.all(roles.map(async key => {
        const id = newId('usr')
        await pool.query('INSERT INTO core.users (id,name,email) VALUES ($1,$2,$3)', [id, key, key + '@example.test'])
        return { id, key }
      }))
      const owner = users.find(user => user.key === 'owner') ?? expect.unreachable('Expected the owner')

      async function signIn(userId: string, tenantId: string) {
        const session = await sessions.issue(userId, { mfaSatisfied: false })
        await sessions.switchTenant(session, tenantId)
        const cookie = sessionCookies(session).map(value => value.split(';', 1)[0]).join('; ')
        return async (path: string, status: number, method = 'GET', body?: object, headers?: Record<string, string>) => {
          const response = await app.fetch(new Request(publicUrl + '/api/v1/tenant' + path, { method,
            headers: { cookie, 'X-WF-CSRF': session.csrfToken, ...(body && { 'Content-Type': 'application/json' }), ...headers },
            ...(body && { body: JSON.stringify(body) }),
          }), '192.0.2.19')
          expect(response.status, method + ' ' + path).toBe(status)
          return response
        }
      }

      async function seedOrganization(slug: string, offset: number) {
        const tenantId = newId('tnt')
        await pool.query('INSERT INTO core.plans (id,name,limits) VALUES ($1,$1,$2)', [slug, { forms: 20 + offset }])
        await pool.query("INSERT INTO core.tenants (id,slug,name,plan_id,status) VALUES ($1,$2,$2,$2,'active')", [tenantId, slug])
        const organizationRoles = []
        for (const { id, key } of users) {
          const roleId = newId('rol')
          organizationRoles.push({ id: roleId, key })
          await pool.query('INSERT INTO core.roles (id,tenant_id,key,name,permissions,is_system) VALUES ($1,$2,$3,$3,$4,true)',
            [roleId, tenantId, key, systemRolePermissions[key]])
          await pool.query("INSERT INTO core.memberships (id,tenant_id,user_id,role_id,status) VALUES ($1,$2,$3,$4,'active')",
            [newId('mem'), tenantId, id, roleId])
        }
        return { tenantId, slug, offset, roles: organizationRoles, ownerRequest: await signIn(owner.id, tenantId) }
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

      for (const organization of [north, south]) {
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
}, 25_000)

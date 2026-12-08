import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { v } from '@oxog/vld'
import { createIdentitySessions, newId } from '@wrongform/kernel'
import { sessionCookies, startConfiguredServer } from '@wrongform/server'
import { expect, test } from 'vitest'
import { identityDatabase } from './identity-test-fixture.js'
import { PostgresJobQueue, postgresOutboxSubscriber } from './pg-boss.js'
import { consumer, installations, secretValue, writeDistribution, writeNotificationFixture } from './plugin-test-fixture.js'
import { withTestDatabase } from './test-database.js'

const id = v.object({ id: v.string() })
const methods = v.record(v.unknown())
const openApi = v.object({ paths: v.record(methods) })
const managementPath = /^\/api\/v1\/(?:tenant|members|roles|workspaces|api-keys|plugins|audit)(?:\/|$)/u

function sessionHeaders(session: Parameters<typeof sessionCookies>[0]) {
  return { cookie: sessionCookies(session).map(cookie => cookie.split(';', 1)[0]).join('; '), 'x-wf-csrf': session.csrfToken }
}

function revision(response: Response) {
  return response.headers.get('etag') ?? expect.unreachable('Missing resource revision')
}

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')('blocks tenant management while suspended and restores the same credentials on reactivation', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'wrongform-tenant-suspension-'))
  try {
    await writeDistribution(directory)
    const { installation: smtp } = await writeNotificationFixture(directory, 'smtp')
    const relay = 'smtps://smtp.suspension.example.test:465'
    await withTestDatabase(async ({ pool, url }) => {
      const masterKey = Buffer.alloc(32, 60)
      const database = identityDatabase(pool, ['migrations', 'outbox', 'jobs', 'tenancy', 'plugins'])
      const queue = new PostgresJobQueue(url, () => {})
      const server = await startConfiguredServer({ directory, database, installationPool: pool, queue,
        subscribe: postgresOutboxSubscriber(url), closeInfrastructure: () => queue.close(), hookLogger: { warn() {}, error() {} },
        corePackages: new Map([[smtp.id, smtp.package]]),
        platformPluginConfig: { [consumer]: { host: 'platform.fixture' } }, platformNotify: { async send() { return {} } },
        config: { mode: 'api', publicUrl: 'https://suspension.example.test', database: { url, platformUrl: url },
          storage: { default: 'local' }, security: { tenantSmtpRelays: [relay] }, plugins: [...installations, smtp],
          masterKey: masterKey.toString('base64') },
        http: { hostname: '127.0.0.1', port: 0,
          adminDirectory: fileURLToPath(new URL('../../../apps/admin/dist/', import.meta.url)),
          browserDirectory: fileURLToPath(new URL('../../../apps/server/dist/browser-assets/', import.meta.url)) },
      })
      try {
        const base = `http://127.0.0.1:${server.address?.port ?? expect.unreachable('Missing API listener')}`
        const operator = newId('usr')
        const owner = newId('usr')
        await pool.query(`INSERT INTO core.users (id, email, name, is_platform_admin) VALUES
          ($1, 'operator@example.test', 'Operator', true), ($2, 'owner@example.test', 'Owner', false)`, [operator, owner])
        await pool.query(`INSERT INTO core.plans (id, name, limits) VALUES ('demo', 'Demo', '{}')`)
        const sessions = createIdentitySessions(database, { masterKey })
        const operatorHeaders = sessionHeaders(await sessions.issue(operator, { mfaSatisfied: true }))
        const ownerHeaders = sessionHeaders(await sessions.issue(owner, { mfaSatisfied: true }))
        const logoutHeaders = sessionHeaders(await sessions.issue(owner, { mfaSatisfied: true }))
        function request(path: string, method = 'GET', body?: object, headers: Record<string, string> = ownerHeaders) {
          return fetch(base + path, { method, headers: { ...headers, ...(body && { 'content-type': 'application/json' }) },
            ...(body && { body: JSON.stringify(body) }) })
        }

        const platform = '/api/platform/v1/tenants'
        const provision = async (slug: string) => {
          const response = await request(platform, 'POST', { slug, name: slug, planId: 'demo', ownerUserId: owner }, operatorHeaders)
          expect(response.status).toBe(201)
          return id.parse(await response.json()).id
        }
        const tenantId = await provision('suspension-demo')
        const otherTenantId = await provision('second-organization')
        const switchTenant = '/api/v1/session/switch-tenant'
        expect((await request(switchTenant, 'POST', { tenantId })).status).toBe(204)
        expect((await request(switchTenant, 'POST', { tenantId }, logoutHeaders)).status).toBe(204)

        const create = async (path: string, body: object): Promise<unknown> => {
          const response = await request(path, 'POST', body)
          expect(response.status, `POST ${path}`).toBe(201)
          return response.json()
        }
        const roles = '/api/v1/roles'
        const members = '/api/v1/members'
        const workspaces = '/api/v1/workspaces'
        const apiKeys = '/api/v1/api-keys'
        const plugins = '/api/v1/plugins'
        const tenant = '/api/v1/tenant'
        const smtpSettings = `${tenant}/notifications/smtp`
        const roleList = v.object({ items: v.array(id.extend({ key: v.string() })) }).parse(await (await request(roles)).json())
        const viewer = roleList.items.find(role => role.key === 'viewer') ?? expect.unreachable('Missing viewer role')
        const member = id.parse(await create(members, { email: 'member@example.test', roleId: viewer.id }))
        const role = id.parse(await create(roles, { key: 'custom-role', name: 'Custom role', permissions: ['forms:read'] }))
        const workspaceList = v.object({ items: v.array(id) }).parse(await (await request(workspaces)).json())
        const root = workspaceList.items[0] ?? expect.unreachable('Missing root workspace')
        const workspace = id.parse(await create(workspaces, { parentId: root.id, name: 'Child workspace' }))
        const grants = `${workspaces}/${root.id}/grants`
        const grant = id.parse(await create(grants, { principalType: 'role', principalId: viewer.id, permissions: ['forms:read'] }))
        const keyInput = { name: 'Management reader', scopes: ['tenant:read'] }
        const issued = v.object({ key: id, token: v.string() }).parse(await create(apiKeys, keyInput))
        const bearer = { authorization: `Bearer ${issued.token}` }
        expect((await request(tenant, 'GET', undefined, bearer)).status).toBe(200)
        for (const plugin of installations) expect((await request(`${plugins}/${plugin.id}`, 'PATCH', { enabled: true })).status).toBe(200)
        const pluginRoute = `${plugins}/${consumer}/evidence`
        expect(await (await request(pluginRoute)).json()).toEqual({ limit: 1, secretSet: false })

        const settings = { mode: 'tenant', relay, from: 'forms@example.test' }
        const originalSettings = await request(smtpSettings)
        expect(originalSettings.status).toBe(200)
        const configured = await request(smtpSettings, 'PATCH', settings, { ...ownerHeaders, 'if-match': revision(originalSettings) })
        expect(configured.status).toBe(200)
        expect(await configured.json()).toMatchObject(settings)

        const operations = [
          [tenant, tenant, { get: true, patch: { name: 'Updated organization' } }],
          [`${tenant}/usage`, `${tenant}/usage`, { get: true }],
          [smtpSettings, smtpSettings, { get: true, patch: { mode: 'platform' } }],
          [members, members, { get: true, post: { email: 'next@example.test', roleId: viewer.id } }],
          [`${members}/{id}`, `${members}/${member.id}`, { get: true, patch: { roleId: role.id }, delete: true }],
          [roles, roles, { get: true, post: { key: 'another-role', name: 'Another role', permissions: ['forms:read'] } }],
          [`${roles}/{id}`, `${roles}/${role.id}`, { get: true, patch: { name: 'Updated role' }, delete: true }],
          [workspaces, workspaces, { get: true, post: { parentId: root.id, name: 'Another workspace' } }],
          [`${workspaces}/{id}`, `${workspaces}/${workspace.id}`, { get: true, patch: { name: 'Updated workspace' }, delete: true }],
          [`${workspaces}/{id}/grants`, grants, { get: true, post: { principalType: 'user', principalId: owner, permissions: ['forms:read'] } }],
          [`${workspaces}/{id}/grants/{grantId}`, `${grants}/${grant.id}`, { get: true, patch: { permissions: ['forms:edit'] }, delete: true }],
          [apiKeys, apiKeys, { get: true, post: { ...keyInput, name: 'Another reader' } }],
          [`${apiKeys}/{id}`, `${apiKeys}/${issued.key.id}`, { delete: true }],
          [plugins, plugins, { get: true }],
          [`${plugins}/{id}`, `${plugins}/${consumer}`, { get: true, patch: { config: { limit: 2 } } }],
          [`${plugins}/{id}/secrets/{name}`, `${plugins}/${consumer}/secrets/provider-key`, { put: { value: secretValue } }],
          ['/api/v1/audit', '/api/v1/audit', { get: true }],
        ] satisfies readonly (readonly [string, string, Readonly<Record<string, object | true>>])[]
        const { paths } = openApi.parse(await (await request('/api/v1/openapi.json')).json())
        const fixtureOperations = new Set(operations.flatMap(([template, , verbs]) => Object.keys(verbs).map(method => {
          expect(paths[template], `${method.toUpperCase()} ${template}`).toHaveProperty(method)
          return `${method} ${template}`
        })))
        // The SCIM directory uses a separate directory token and has its own integration suite.
        const remainingOperations = Object.entries(paths).flatMap(([template, verbs]) => {
          if (!managementPath.test(template) || template.startsWith('/api/v1/plugins/auth-scim/v2/')) return []
          return Object.keys(verbs).filter(method => !fixtureOperations.has(`${method} ${template}`))
            .map(method => ({ path: template.replace(/\{version\}/gu, '1').replace(/\{[^}]+\}/gu, 'test-fixture'), method }))
        })

        const tags = new Map<string, string>()
        for (const [, path, verbs] of operations) {
          if (!('get' in verbs)) continue
          const response = await request(path)
          expect(response.status, `GET ${path}`).toBe(200)
          const tag = response.headers.get('etag')
          if (tag) tags.set(path, tag)
          await response.body?.cancel()
        }
        const platformTenant = `${platform}/${tenantId}`
        const setStatus = async (status: 'active' | 'suspended') => {
          const current = await request(platformTenant, 'GET', undefined, operatorHeaders)
          expect(current.status).toBe(200)
          const updated = await request(platformTenant, 'PATCH', { status }, { ...operatorHeaders, 'if-match': revision(current) })
          expect(updated.status).toBe(200)
          expect(await updated.json()).toMatchObject({ status })
        }
        await setStatus('suspended')
        const tenantEvents = () => pool.query('SELECT id FROM core.outbox WHERE tenant_id = $1 ORDER BY id', [tenantId])
        const events = await tenantEvents()
        const expectSuspended = async (response: Response, operation: string) => {
          expect(response.status, operation).toBe(403)
          expect(await response.json(), operation).toMatchObject({ code: 'tenant.suspended' })
        }
        for (const [, path, verbs] of operations) {
          const tag = tags.get(path)
          const headers = { ...ownerHeaders, 'x-wf-tenant': tenantId, ...(tag && { 'if-match': tag }) }
          for (const [method, body] of Object.entries(verbs)) {
            await expectSuspended(await request(path, method.toUpperCase(), body === true ? undefined : body, headers), `${method} ${path}`)
          }
        }
        for (const { path, method } of remainingOperations) {
          await expectSuspended(await request(path, method.toUpperCase()), `${method.toUpperCase()} ${path}`)
        }
        await expectSuspended(await request(tenant, 'GET', undefined, bearer), 'tenant bearer request')
        await expectSuspended(await request(pluginRoute), 'authenticated plugin route')
        expect(await tenantEvents()).toEqual(events)

        const profile = await request('/api/v1/me')
        expect(profile.status).toBe(200)
        expect(await profile.json()).toMatchObject({ activeTenantId: null, permissions: { tenant: [], workspaces: {} } })
        const admin = await request('/admin/settings/members', 'GET', undefined, { ...ownerHeaders, accept: 'text/html' })
        expect(admin.status).toBe(200)
        expect(await admin.text()).toContain('type="importmap"')
        expect((await request('/api/v1/auth/logout', 'POST', undefined, logoutHeaders)).status).toBe(204)
        expect((await request('/api/v1/me', 'GET', undefined, logoutHeaders)).status).toBe(401)
        expect((await request(switchTenant, 'POST', { tenantId: otherTenantId })).status).toBe(204)
        expect(await (await request(tenant)).json()).toMatchObject({ id: otherTenantId })

        await setStatus('active')
        expect((await request(switchTenant, 'POST', { tenantId })).status).toBe(204)
        expect(await (await request(tenant)).json()).toMatchObject({ id: tenantId, status: 'active' })
        expect(await (await request(tenant, 'GET', undefined, bearer)).json()).toMatchObject({ id: tenantId, status: 'active' })
        expect(await (await request(smtpSettings)).json()).toMatchObject(settings)
        expect(await (await request(pluginRoute)).json()).toEqual({ limit: 1, secretSet: false })
      } finally { await server.stop() }
    })
  } finally { await rm(directory, { recursive: true, force: true }) }
}, 30_000)

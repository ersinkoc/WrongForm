import { createIdentitySessions, createWrongformKernel, newId, runCoreMigrations, SecretKeyRing, SecretStore } from '@wrongform/kernel'
import { createHttpApp, createOidcProviderSettingsRoutes, createSessionAuthenticator, sessionCookies } from '@wrongform/server'
import { expect, test } from 'vitest'
import { seedRealtimeForm } from './draft-realtime-test-fixture.js'
import { withTestDatabase } from './test-database.js'

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')('manages tenant OIDC settings and keeps client secrets outside the representation', async () => {
  await withTestDatabase(async ({ pool }) => {
    await runCoreMigrations(pool)
    const masterKey = Buffer.alloc(32, 144)
    const { database, tenantId, cookie, csrfToken, roleId } = await seedRealtimeForm(pool, masterKey)
    const keys = new SecretKeyRing(1, [{ version: 1, key: masterKey }])
    const secrets = new SecretStore(database, keys)
    const sessions = createIdentitySessions(database, { masterKey })
    const kernel = await createWrongformKernel({ directory: process.cwd(), database, plugins: [], hookLogger: { warn() {}, error() {} } })
    try {
      const { resolvePermissions } = kernel.authorization ?? expect.unreachable('Expected authorization')
      const app = createHttpApp({
        version: '1.0.0', readiness: { postgres: () => true, migrations: () => true, criticalPlugins: () => true },
        security: { requests: kernel.requests, authenticate: createSessionAuthenticator({ sessions, resolvePermissions }) },
        routes: createOidcProviderSettingsRoutes(kernel, secrets, 'https://forms.example.test'),
      })
      const url = 'https://forms.example.test/api/v1/tenant/oidc-providers'
      const fixtureSecret = 'the OIDC fixture secret'
      const input = {
        name: 'Work account', issuer: 'https://identity.example.test', clientId: 'wrongform', clientSecret: fixtureSecret,
        scopes: ['email'], trustedOrigins: ['https://identity.example.test'],
        claimMapping: { source: 'group', attribute: 'groups', rules: [], defaultRoleKey: 'viewer', syncOnLogin: true },
      }
      const create = (body: object) => app.fetch(new Request(url, {
        method: 'POST', headers: { cookie, 'x-wf-csrf': csrfToken, 'content-type': 'application/json' }, body: JSON.stringify(body),
      }))
      const listing = () => app.fetch(new Request(url, { headers: { cookie } }))
      expect((await listing()).status).toBe(403)
      expect((await create(input)).status).toBe(403)
      await pool.query("UPDATE core.roles SET permissions = array_append(permissions, 'tenant:manage') WHERE tenant_id = $1 AND id = $2", [tenantId, roleId])
      const viewer = newId('rol')
      await pool.query("INSERT INTO core.roles (id, tenant_id, key, name, permissions) VALUES ($1,$2,'viewer','Viewer',ARRAY['forms:read'])", [viewer, tenantId])
      const providerOptions = await app.fetch(new Request('https://forms.example.test/api/v1/tenant/oidc-provider-options', { headers: { cookie } }))
      expect(await providerOptions.json()).toMatchObject({ publicOrigin: 'https://forms.example.test', roles: [{ key: 'editor' }, { key: 'viewer' }] })
      expect((await create({ ...input, issuer: 'http://identity.example.test' })).status).toBe(422)
      expect((await create({ ...input, claimMapping: { ...input.claimMapping, defaultRoleKey: 'outside-tenant' } })).status).toBe(422)
      expect((await create({ ...input, enabled: true })).status).toBe(422)
      const created = await create(input)
      expect(created.status, await created.clone().text()).toBe(201)
      const etag = created.headers.get('etag') ?? expect.unreachable('Expected a new provider ETag')
      const body: unknown = await created.json()
      const [row] = await pool.query('SELECT id FROM core.oidc_providers WHERE tenant_id = $1', [tenantId])
      const providerId = typeof row?.id === 'string' ? row.id : expect.unreachable('Expected a persisted provider')
      const representation = {
        id: providerId, name: input.name, issuer: input.issuer + '/', clientId: input.clientId, enabled: false,
        scopes: input.scopes, trustedOrigins: input.trustedOrigins, claimMapping: input.claimMapping,
        createdAt: expect.any(String), updatedAt: expect.any(String),
      }
      expect(body).toEqual(representation)
      const address = { tenantId, owner: 'auth-oidc', name: providerId }
      await expect(secrets.get(address)).resolves.toBe(fixtureSecret)
      expect((await create(input)).status).toBe(409)
      expect(await (await listing()).json()).toEqual({ items: [body], nextCursor: null })
      const read = () => app.fetch(new Request(url + '/' + providerId, { headers: { cookie } }))
      expect(await (await read()).json()).toEqual(body)
      const patch = (tag: string, values: object) => app.fetch(new Request(url + '/' + providerId, {
        method: 'PATCH', headers: { cookie, 'x-wf-csrf': csrfToken, 'content-type': 'application/json', 'if-match': tag }, body: JSON.stringify(values),
      }))
      expect((await patch(etag, { name: input.name, id: newId('oid') })).status).toBe(422)
      expect((await patch(etag, { name: input.name })).headers.get('etag')).toBe(etag)
      const rotated = await patch(etag, { clientSecret: 'rotated fixture value', enabled: true })
      expect(rotated.status).toBe(200)
      const nextTag = rotated.headers.get('etag') ?? expect.unreachable('Expected a replacement provider ETag')
      expect(nextTag).not.toBe(etag)
      const updated: unknown = await rotated.json()
      expect(updated).toEqual({ ...representation, enabled: true })
      expect(await (await read()).json()).toEqual(updated)
      expect(await (await listing()).json()).toEqual({ items: [updated], nextCursor: null })
      await expect(secrets.get(address)).resolves.toBe('rotated fixture value')
      expect((await patch(etag, { enabled: false })).status).toBe(409)
      await pool.query('UPDATE core.roles SET archived_at = statement_timestamp() WHERE tenant_id = $1 AND id = $2', [tenantId, viewer])
      expect((await patch(nextTag, { enabled: false })).status).toBe(200)

      const otherTenant = newId('tnt')
      const otherUser = newId('usr')
      const otherRole = newId('rol')
      await pool.query("INSERT INTO core.tenants (id, slug, name, status, plan_id) VALUES ($1,'other-oidc','Other tenant','active','realtime-test')", [otherTenant])
      await pool.query("INSERT INTO core.users (id, email, name) VALUES ($1,'other-oidc@example.test','Other owner')", [otherUser])
      await pool.query("INSERT INTO core.roles (id, tenant_id, key, name, permissions) VALUES ($1,$2,'owner','Owner',ARRAY['tenant:manage'])", [otherRole, otherTenant])
      await pool.query("INSERT INTO core.memberships (id, tenant_id, user_id, role_id, status) VALUES ($1,$2,$3,$4,'active')", [newId('mem'), otherTenant, otherUser, otherRole])
      const other = await sessions.issue(otherUser, { mfaSatisfied: false })
      await sessions.switchTenant(other, otherTenant)
      const stranger = sessionCookies(other).map(value => value.split(';', 1)[0]).join('; ')
      expect((await app.fetch(new Request(url + '/' + providerId, { headers: { cookie: stranger } }))).status).toBe(404)
      expect(await (await app.fetch(new Request(url, { headers: { cookie: stranger } }))).json()).toEqual({ items: [], nextCursor: null })
      await expect(pool.query(`
        SELECT action, data FROM core.audit_log WHERE tenant_id = $1 AND subject_id = $2 ORDER BY seq
      `, [tenantId, providerId])).resolves.toEqual([
        { action: 'oidc_provider.created', data: {} }, { action: 'oidc_provider.updated', data: {} }, { action: 'oidc_provider.updated', data: {} },
      ])
    } finally { await kernel.stop() }
  })
})

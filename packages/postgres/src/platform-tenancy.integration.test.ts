import { createIdentitySessions, createWrongformKernel, newId, runCoreMigrations, systemRolePermissions } from '@wrongform/kernel'
import {
  createHttpApp, createPlatformAuthenticator, createPlatformTenancyRoutes, createSessionAuthenticator, createSessionManagementRoutes,
  sessionCookies, startServer,
} from '@wrongform/server'
import type { RunningServer } from '@wrongform/server'
import { expect, test } from 'vitest'
import { identityDatabase } from './identity-test-fixture.js'
import { withTestDatabase } from './test-database.js'

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')('provisions an isolated tenant through the MFA-protected platform API', async () => {
  await withTestDatabase(async ({ pool }) => {
    await runCoreMigrations(pool)
    const admin = newId('usr')
    const owner = newId('usr')
    const disabled = newId('usr')
    await pool.query(`
      INSERT INTO core.users (id, email, name, is_platform_admin, status) VALUES
        ($1, 'admin@example.test', 'Operator', true, 'active'),
        ($2, 'owner@example.test', 'Owner', false, 'active'),
        ($3, 'disabled@example.test', 'Disabled', false, 'disabled')
    `, [admin, owner, disabled])
    await pool.query(`INSERT INTO core.plugin_installations (plugin_id, package_name, version, trust, manifest, status)
      VALUES ('core-display', '@wrongform/plugin-core-display', '0.1.0', 'core', '{}', 'installed'),
        ('core-fields', '@wrongform/plugin-core-fields', '0.1.0', 'core', '{}', 'installed'),
        ('core-functions', '@wrongform/plugin-core-functions', '0.1.0', 'core', '{}', 'installed'),
        ('core-lints', '@wrongform/plugin-core-lints', '0.1.0', 'core', '{}', 'installed'),
        ('core-validators', '@wrongform/plugin-core-validators', '0.1.0', 'core', '{}', 'installed'),
        ('locale-de', '@wrongform/plugin-locale-de', '0.1.0', 'core', '{}', 'installed'),
        ('locale-ee', '@wrongform/plugin-locale-ee', '0.1.0', 'core', '{}', 'installed'),
        ('locale-en', '@wrongform/plugin-locale-en', '0.1.0', 'core', '{}', 'installed'),
        ('locale-tr', '@wrongform/plugin-locale-tr', '0.1.0', 'core', '{}', 'installed')`)
    const database = identityDatabase(pool, ['tenancy'])
    const kernel = await createWrongformKernel({
      directory: process.cwd(), database, plugins: [], enabledPluginIds: () => new Set(), hookLogger: { warn() {}, error() {} },
    })
    let server: RunningServer | undefined
    try {
      const sessions = createIdentitySessions(database, { masterKey: new Uint8Array(32).fill(17), mfaRequiredForPlatformAdmins: false })
      const verified = await sessions.issue(admin, { mfaSatisfied: true })
      const pending = await sessions.issue(admin, { mfaSatisfied: false })
      const ownerSession = await sessions.issue(owner, { mfaSatisfied: true })
      const { resolvePermissions } = kernel.authorization ?? expect.unreachable('Missing permission resolver')
      const app = createHttpApp({
        version: '1.0.0', readiness: { postgres: () => true, migrations: () => true, criticalPlugins: () => true },
        security: { requests: kernel.requests, authenticatePlatform: createPlatformAuthenticator({ sessions }),
          authenticate: createSessionAuthenticator({ sessions, resolvePermissions }) },
        routes: [
          ...createPlatformTenancyRoutes({ database, kernel }), ...createSessionManagementRoutes({ sessions, resolvePermissions }),
          { method: 'get', path: '/api/v1/tenant-fixture', operationId: 'checkTenantAccess', summary: 'Tenant access fixture',
            authentication: 'required', responses: { 200: { description: 'Current tenant' } },
            handler: () => Response.json({ tenantId: kernel.requests.require().tenantId }) },
        ],
      })
      server = await startServer({ mode: 'api', http: { app, hostname: '127.0.0.1', port: 0 }, kernel, async closeInfrastructure() {} })
      const origin = `http://127.0.0.1:${server.address?.port ?? expect.unreachable('Missing HTTP listener')}`
      function request(path: string, { body, proof = verified, csrf = proof.csrfToken, key, anonymous = false, method, ifMatch }: {
        body?: object; proof?: typeof verified; csrf?: string; key?: string; anonymous?: boolean; method?: 'PATCH'; ifMatch?: string
      } = {}) {
        const headers = new Headers()
        if (!anonymous) headers.set('cookie', sessionCookies(proof).map(cookie => cookie.split(';', 1)[0]).join('; '))
        if (csrf) headers.set('x-wf-csrf', csrf)
        if (body) headers.set('content-type', 'application/json')
        if (key) headers.set('idempotency-key', key)
        if (ifMatch) headers.set('if-match', ifMatch)
        return fetch(origin + (path.startsWith('/') ? path : `/api/platform/v1/${path}`), {
          method: method ?? (body ? 'POST' : 'GET'), headers, ...(body && { body: JSON.stringify(body) }),
        })
      }
      expect((await request('tenants', { anonymous: true })).status).toBe(401)
      expect((await request('tenants', { proof: pending })).status).toBe(403)
      expect((await request('plans', { proof: ownerSession })).status).toBe(403)
      const limits = { forms: 10, members: 3, submissionsPerMonth: 1000, storageBytes: null, aiTokensPerMonth: 0, customDomains: 0 }
      const starter = { id: 'starter', name: 'Starter', limits }
      expect((await request('plans', { body: starter, csrf: 'wrong' })).status).toBe(403)
      expect((await request('plans', { body: { ...starter, limits: { ...limits, members: -1 } } })).status).toBe(422)
      await pool.query(`ALTER TABLE core.outbox ADD CONSTRAINT fixture_plan_rollback CHECK (type <> 'plan.created')`)
      expect((await request('plans', { body: starter, key: 'create-plan' })).status).toBe(500)
      expect(await pool.query(`SELECT id FROM core.plans WHERE id = 'starter'`)).toEqual([])
      await pool.query('ALTER TABLE core.outbox DROP CONSTRAINT fixture_plan_rollback')
      const plan = await request('plans', { body: starter, key: 'create-plan' })
      expect(plan.status).toBe(201)
      const planBody: unknown = await plan.json()
      expect(planBody).toMatchObject(starter)
      expect(await (await request('plans', { body: { limits, name: 'Starter', id: 'starter' }, key: 'create-plan' })).json()).toEqual(planBody)
      expect((await request('plans', { body: starter })).status).toBe(409)
      expect((await request('plans', { body: { ...starter, id: 'zero', limits: { ...limits, members: 0 } } })).status).toBe(201)
      await pool.query(`INSERT INTO core.plans (id, name, limits) VALUES ('pln_dev', 'Local development', '{}')`)
      expect(await (await request('plans?limit=1')).json())
        .toMatchObject({ items: [{ id: 'pln_dev', limits: { forms: null, members: null } }], nextCursor: expect.any(String) })
      expect(await pool.query(`SELECT key_hash FROM core.platform_creation_requests WHERE actor_id = $1 AND operation = 'plan.create'`, [admin]))
        .toEqual([{ key_hash: expect.stringMatching(/^[a-f0-9]{64}$/u) }])
      await pool.query(`UPDATE core.platform_creation_requests SET expires_at = clock_timestamp() - interval '1 second'
        WHERE actor_id = $1 AND operation = 'plan.create'`, [admin])
      expect((await request('plans', { body: { ...starter, id: 'renewed' }, key: 'create-plan' })).status).toBe(201)

      const payload = { slug: 'example', name: 'Example', planId: 'starter', ownerUserId: owner }
      expect((await request('tenants', { body: { ...payload, planId: 'missing' } })).status).toBe(404)
      expect((await request('tenants', { body: { ...payload, ownerUserId: disabled } })).status).toBe(404)
      expect((await request('tenants', { body: { ...payload, planId: 'zero' } })).status).toBe(402)
      await pool.query(`ALTER TABLE core.outbox ADD CONSTRAINT fixture_provision_rollback CHECK (type <> 'member.joined')`)
      expect((await request('tenants', { body: payload, key: 'create-tenant' })).status).toBe(500)
      for (const table of ['tenants', 'roles', 'workspaces', 'memberships', 'tenant_plugins'] as const) {
        expect(await pool.query(`SELECT 1 FROM core.${table}`)).toEqual([])
      }
      expect(await pool.query('SELECT type FROM core.outbox ORDER BY type')).toEqual(Array.from({ length: 3 }, () => ({ type: 'plan.created' })))
      await pool.query('ALTER TABLE core.outbox DROP CONSTRAINT fixture_provision_rollback')
      const results = await Promise.all(Array.from({ length: 3 }, () => request('tenants', { body: payload, key: 'create-tenant' })))
      expect(results.map(response => response.status)).toEqual([201, 201, 201])
      const bodies: unknown[] = await Promise.all(results.map(response => response.json()))
      const [tenant] = bodies
      expect(tenant).toMatchObject({ slug: 'example', name: 'Example', status: 'active', planId: 'starter' })
      expect(bodies).toEqual([tenant, tenant, tenant])
      if (!tenant || typeof tenant !== 'object' || !('id' in tenant) || typeof tenant.id !== 'string') expect.unreachable('Missing tenant')
      const tenantId = tenant.id
      expect((await request('tenants', { body: { ...payload, name: 'Changed' }, key: 'create-tenant' })).status).toBe(409)
      expect((await request('tenants', { body: payload })).status).toBe(409)
      expect(await pool.query(`SELECT user_id, status FROM core.memberships WHERE tenant_id = $1`, [tenantId]))
        .toEqual([{ user_id: owner, status: 'active' }])
      expect(await pool.query(`SELECT name, parent_id FROM core.workspaces WHERE tenant_id = $1`, [tenantId]))
        .toEqual([{ name: 'Root', parent_id: null }])
      expect(await pool.query('SELECT plugin_id, enabled FROM core.tenant_plugins WHERE tenant_id = $1 ORDER BY plugin_id', [tenantId]))
        .toEqual(['core-display', 'core-fields', 'core-functions', 'core-lints', 'core-validators', 'locale-de', 'locale-ee', 'locale-en', 'locale-tr']
          .map(plugin_id => ({ plugin_id, enabled: true })))
      const roles = await pool.query(`SELECT key, permissions, is_system FROM core.roles WHERE tenant_id = $1 ORDER BY key`, [tenantId])
      expect(roles).toEqual(Object.entries(systemRolePermissions).sort(([a], [b]) => a.localeCompare(b))
        .map(([key, permissions]) => ({ key, permissions, is_system: true })))
      const events = await pool.query(`SELECT type, payload FROM core.outbox WHERE tenant_id = $1 ORDER BY type`, [tenantId])
      expect(events).toMatchObject([
        { type: 'member.joined', payload: { actor: { type: 'user', id: admin }, tenantId, data: { userId: owner, roleKey: 'owner' } } },
        { type: 'tenant.created', payload: { actor: { type: 'user', id: admin }, tenantId, data: { slug: 'example', planId: 'starter' } } },
      ])
      await sessions.switchTenant(ownerSession, tenantId)
      expect(await kernel.authorization?.resolvePermissions(owner, tenantId)).toMatchObject({ tenant: new Set(systemRolePermissions.owner) })
      await pool.query("UPDATE core.plugin_installations SET status = 'disabled' WHERE plugin_id IN ('core-fields', 'locale-ee')")
      expect((await request('tenants', { body: { ...payload, slug: 'another' } })).status).toBe(201)
      expect(await pool.query(`SELECT pref.plugin_id FROM core.tenant_plugins pref
        JOIN core.tenants tenant ON tenant.id = pref.tenant_id WHERE tenant.slug = 'another'
        ORDER BY pref.plugin_id`)).toEqual(['core-display', 'core-functions', 'core-lints', 'core-validators', 'locale-de', 'locale-en', 'locale-tr']
        .map(plugin_id => ({ plugin_id })))
      const first: unknown = await (await request('tenants?limit=1')).json()
      expect(first).toMatchObject({ items: [expect.any(Object)], nextCursor: expect.any(String) })
      if (!first || typeof first !== 'object' || !('nextCursor' in first) || typeof first.nextCursor !== 'string') expect.unreachable('Missing cursor')
      expect(await (await request(`tenants?limit=1&cursor=${first.nextCursor}`)).json())
        .toMatchObject({ items: [expect.any(Object)], nextCursor: null })
      expect((await request(`plans?cursor=${first.nextCursor}`)).status).toBe(422)
      expect((await request('tenants?limit=201')).status).toBe(422)
      await database.withTenant(tenantId, async sql => {
        expect(await sql.query('SELECT id FROM core.tenants')).toEqual([{ id: tenantId }])
      })
      const patch = (path: string, body: object, ifMatch?: string) =>
        request(path, { method: 'PATCH', body, ...(ifMatch && { ifMatch }) })
      async function currentTag(path: string) {
        const response = await request(path)
        expect(response.status).toBe(200)
        const etag = response.headers.get('etag')
        expect(etag).toMatch(/^"[a-f0-9]{64}"$/u)
        await response.arrayBuffer()
        return etag ?? expect.unreachable('Missing revision tag')
      }
      const planPath = 'plans/starter'
      const openapi = await request('/api/v1/openapi.json', { anonymous: true })
      expect(await openapi.json()).toMatchObject({
        paths: { '/api/platform/v1/plans/{id}': {
          get: { responses: { 200: { headers: { ETag: { schema: { type: 'string' } } } } } },
          patch: { parameters: expect.arrayContaining([{ in: 'header', name: 'If-Match', required: true, schema: expect.any(Object) }]) },
        } },
      })
      expect((await request('plans/missing')).status).toBe(404)
      const planTag = await currentTag(planPath)
      expect((await patch(planPath, { limits: { submissionsPerMonth: 20 } })).status).toBe(422)
      expect((await patch(planPath, { limits: {} }, planTag)).status).toBe(422)
      expect((await patch(planPath, { name: 'Starter' }, `W/${planTag}`)).status).toBe(422)
      const noChange = await patch(planPath, { limits: { members: 3 } }, planTag)
      expect(noChange.status).toBe(200)
      expect(noChange.headers.get('etag')).toBe(planTag)
      const planWrites = await Promise.all([
        patch(planPath, { limits: { submissionsPerMonth: 20 } }, planTag),
        patch(planPath, { limits: { submissionsPerMonth: 50 } }, planTag),
      ])
      expect(planWrites.map(response => response.status).sort()).toEqual([200, 409])
      const planWinner = planWrites.find(response => response.ok) ?? expect.unreachable('Expected one plan update')
      expect(planWinner.headers.get('etag')).not.toBe(planTag)
      expect(await planWinner.json()).toMatchObject({ limits: { forms: 10, members: 3, submissionsPerMonth: expect.any(Number) } })
      expect(await planWrites.find(response => !response.ok)?.json()).toMatchObject({ code: 'conflict.stale' })
      expect(await pool.query(`SELECT tenant_id, type FROM core.outbox WHERE type = 'plan.updated'`)).toEqual([{ tenant_id: null, type: 'plan.updated' }])
      const byok = await patch(planPath, { limits: { byokUnlimited: true } }, await currentTag(planPath))
      expect(byok.status).toBe(200)
      expect(await byok.json()).toMatchObject({ limits: { byokUnlimited: true, aiTokensPerMonth: 0 } })
      expect(await (await request(planPath)).json()).toMatchObject({ limits: { byokUnlimited: true } })
      const ordinary = await patch(planPath, { limits: { byokUnlimited: false } }, await currentTag(planPath))
      expect(ordinary.status).toBe(200)
      expect(await ordinary.json()).toMatchObject({ limits: { byokUnlimited: false } })

      const tenantPath = `tenants/${tenantId}`
      const tenantTag = await currentTag(tenantPath)
      expect((await patch(tenantPath, { name: 'Different' }, planTag)).status).toBe(409)
      expect((await patch(tenantPath, { planId: 'missing' }, tenantTag)).status).toBe(404)
      expect((await patch(tenantPath, { status: 'deleted' }, tenantTag)).status).toBe(422)
      const reassigned = await patch(tenantPath, { planId: 'renewed', name: 'Reassigned' }, tenantTag)
      expect(reassigned.status).toBe(200)
      expect(await reassigned.json()).toMatchObject({ status: 'active', planId: 'renewed', name: 'Reassigned' })
      const activeTag = reassigned.headers.get('etag') ?? expect.unreachable('Missing updated tenant revision')
      expect(activeTag).not.toBe(tenantTag)
      expect((await request('/api/v1/tenant-fixture', { proof: ownerSession })).status).toBe(200)
      await pool.query(`ALTER TABLE core.outbox ADD CONSTRAINT fixture_suspend_rollback CHECK (type <> 'tenant.suspended')`)
      expect((await patch(tenantPath, { status: 'suspended' }, activeTag)).status).toBe(500)
      expect(await currentTag(tenantPath)).toBe(activeTag)
      expect((await request('/api/v1/tenant-fixture', { proof: ownerSession })).status).toBe(200)
      await pool.query('ALTER TABLE core.outbox DROP CONSTRAINT fixture_suspend_rollback')
      const suspendWrites = await Promise.all([
        patch(tenantPath, { status: 'suspended' }, activeTag), patch(tenantPath, { status: 'suspended' }, activeTag),
      ])
      expect(suspendWrites.map(response => response.status).sort()).toEqual([200, 409])
      const suspended = suspendWrites.find(response => response.ok) ?? expect.unreachable('Expected one suspension')
      expect(await suspended.json()).toMatchObject({ status: 'suspended' })
      await pool.query(`UPDATE core.sessions SET active_tenant_id = $1 WHERE id = $2`, [tenantId, verified.id])
      expect((await request('tenants')).status).toBe(200)
      const denied = await request('/api/v1/tenant-fixture', { proof: ownerSession })
      expect(denied.status).toBe(403)
      expect(await denied.json()).toMatchObject({ code: 'tenant.suspended' })
      expect(await (await request('/api/v1/me', { proof: ownerSession })).json()).toMatchObject({
        activeTenantId: null, memberships: [{ tenantSlug: 'another' }],
      })
      const suspendedTag = suspended.headers.get('etag') ?? expect.unreachable('Missing suspended tenant revision')
      expect((await patch(tenantPath, { status: 'active' }, suspendedTag)).status).toBe(200)
      expect((await request('/api/v1/tenant-fixture', { proof: ownerSession })).status).toBe(200)
      expect(await pool.query(`SELECT type, count(*)::int AS count FROM core.outbox
        WHERE tenant_id = $1 AND type IN ('tenant.updated', 'tenant.suspended') GROUP BY type ORDER BY type`, [tenantId]))
        .toEqual([{ type: 'tenant.suspended', count: 1 }, { type: 'tenant.updated', count: 2 }])

      const beforeExternalUpdate = await currentTag(tenantPath)
      await pool.query(`UPDATE core.tenants SET name = 'Renamed externally' WHERE id = $1`, [tenantId])
      expect(await currentTag(tenantPath)).not.toBe(beforeExternalUpdate)
      expect((await patch(tenantPath, { name: 'Overwritten' }, beforeExternalUpdate)).status).toBe(409)
      await pool.query(`UPDATE core.tenants SET status = 'deleted' WHERE id = $1`, [tenantId])
      const archived = await patch(tenantPath, { status: 'active' }, await currentTag(tenantPath))
      expect(archived.status).toBe(409)
      expect(await archived.json()).toMatchObject({ code: 'conflict.tenant_deleted' })
    } finally { await (server ? server.stop() : kernel.stop()) }
  })
}, 25_000)

import { createIdentitySessions, createWrongformKernel, newId, runCoreMigrations, systemRolePermissions } from '@wrongform/kernel'
import { createHttpApp, createPlatformAuthenticator, createPlatformTenancyRoutes, sessionCookies, startServer } from '@wrongform/server'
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
      const app = createHttpApp({
        version: '1.0.0', readiness: { postgres: () => true, migrations: () => true, criticalPlugins: () => true },
        security: { requests: kernel.requests, authenticatePlatform: createPlatformAuthenticator({ sessions }) },
        routes: createPlatformTenancyRoutes({ database, kernel }),
      })
      server = await startServer({ mode: 'api', http: { app, hostname: '127.0.0.1', port: 0 }, kernel, async closeInfrastructure() {} })
      const origin = `http://127.0.0.1:${server.address?.port ?? expect.unreachable('Missing HTTP listener')}`
      function request(path: string, { body, proof = verified, csrf = proof?.csrfToken, key, anonymous = false }: {
        body?: object; proof?: typeof verified; csrf?: string; key?: string; anonymous?: boolean
      } = {}) {
        const headers = new Headers()
        if (!anonymous) headers.set('cookie', sessionCookies(proof).map(cookie => cookie.split(';', 1)[0]).join('; '))
        if (csrf) headers.set('x-wf-csrf', csrf)
        if (body) headers.set('content-type', 'application/json')
        if (key) headers.set('idempotency-key', key)
        return fetch(`${origin}/api/platform/v1/${path}`, {
          method: body ? 'POST' : 'GET', headers, ...(body && { body: JSON.stringify(body) }),
        })
      }
      expect((await request('tenants', { anonymous: true })).status).toBe(401)
      expect((await request('tenants', { proof: pending })).status).toBe(403)
      expect((await request('plans', { proof: ownerSession })).status).toBe(403)
      const limits = { forms: 10, members: 3, submissionsPerMonth: 1000, storageBytes: null, aiTokensPerMonth: 0, customDomains: 0 }
      const starter = { id: 'starter', name: 'Starter', limits }
      expect((await request('plans', { body: starter, csrf: 'wrong' })).status).toBe(403)
      expect((await request('plans', { body: { ...starter, limits: { ...limits, members: -1 } } })).status).toBe(422)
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
      for (const table of ['tenants', 'roles', 'workspaces', 'memberships', 'outbox'] as const) {
        expect(await pool.query(`SELECT 1 FROM core.${table}`)).toEqual([])
      }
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
      expect((await request('tenants', { body: { ...payload, slug: 'another' } })).status).toBe(201)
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
      await pool.query(`UPDATE core.sessions SET active_tenant_id = $1 WHERE id = $2`, [tenantId, verified.id])
      await pool.query(`UPDATE core.tenants SET status = 'suspended' WHERE id = $1`, [tenantId])
      expect((await request('tenants')).status).toBe(200)
    } finally { await (server ? server.stop() : kernel.stop()) }
  })
}, 25_000)

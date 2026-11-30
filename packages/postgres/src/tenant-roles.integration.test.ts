import { createIdentitySessions, createWrongformKernel, newId, runCoreMigrations, systemRolePermissions } from '@wrongform/kernel'
import { createHttpApp, createSessionAuthenticator, createTenantRoleRoutes, sessionCookies, startServer } from '@wrongform/server'
import { expect, test, vi } from 'vitest'
import { identityDatabase } from './identity-test-fixture.js'
import { withTestDatabase } from './test-database.js'

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')('manages tenant roles with scoped grants, revisions and safe archival', async () => {
  await withTestDatabase(async ({ pool }) => {
    await runCoreMigrations(pool)
    const owner = newId('usr')
    const admin = newId('usr')
    const viewer = newId('usr')
    for (const [index, id] of [owner, admin, viewer].entries()) {
      await pool.query('INSERT INTO core.users (id, name, email) VALUES ($1, $1, $2)', [id, `user-${index}@example.test`])
    }
    const first = newId('tnt')
    const second = newId('tnt')
    const firstOwnerRole = newId('rol')
    const pendingUser = newId('usr')
    await pool.query(`INSERT INTO core.users (id, name, email) VALUES ($1, 'Pending', 'pending@example.test')`, [pendingUser])
    await pool.query(`INSERT INTO core.plans (id, name, limits) VALUES ('starter', 'Starter', '{}')`)
    for (const [slug, tenant] of [['tenant-a', first], ['tenant-b', second]] as const) {
      await pool.query(`INSERT INTO core.tenants (id, slug, name, status, plan_id) VALUES ($1, $2, $2, 'active', 'starter')`, [tenant, slug])
      for (const [key, user] of [['owner', owner], ['admin', admin], ['viewer', viewer]] as const) {
        const role = tenant === first && key === 'owner' ? firstOwnerRole : newId('rol')
        await pool.query(`INSERT INTO core.roles (id, tenant_id, key, name, permissions, is_system)
          VALUES ($1, $2, $3, $3, $4, true)`, [role, tenant, key, systemRolePermissions[key]])
        await pool.query(`INSERT INTO core.memberships (id, tenant_id, user_id, role_id, status)
          VALUES ($1, $2, $3, $4, 'active')`, [newId('mem'), tenant, user, role])
      }
    }
    const workspace = newId('ws')
    await pool.query(`INSERT INTO core.workspaces (id, tenant_id, name) VALUES ($1, $2, 'Root')`, [workspace, first])
    const database = identityDatabase(pool)
    const kernel = await createWrongformKernel({
      directory: process.cwd(), database, plugins: [], enabledPluginIds: () => new Set(), hookLogger: { warn() {}, error() {} },
    })
    const { resolvePermissions } = kernel.authorization ?? expect.unreachable('Missing permission resolver')
    const sessions = createIdentitySessions(database, { masterKey: new Uint8Array(32).fill(21) })
    async function signedIn(user: string, tenant: string) {
      const proof = await sessions.issue(user, { mfaSatisfied: false })
      await sessions.switchTenant(proof, tenant)
      return proof
    }
    const [primary, foreign, adminProof, viewerProof] = await Promise.all([
      signedIn(owner, first), signedIn(owner, second), signedIn(admin, first), signedIn(viewer, first),
    ])
    const app = createHttpApp({
      version: '1.0.0', readiness: { postgres: () => true, migrations: () => true, criticalPlugins: () => true },
      security: { requests: kernel.requests, authenticate: createSessionAuthenticator({ sessions, resolvePermissions }) },
      routes: createTenantRoleRoutes({ kernel }),
    })
    const server = await startServer({ mode: 'api', http: { app, hostname: '127.0.0.1', port: 0 }, kernel, async closeInfrastructure() {} })
    const base = `http://127.0.0.1:${server.address?.port ?? expect.unreachable('Missing HTTP listener')}/api/v1/roles`
    const request = (path = '', { method = 'GET', body, proof = primary, etag, key, csrf = proof.csrfToken }: {
      method?: string; body?: object; proof?: typeof primary; etag?: string; key?: string; csrf?: string
    } = {}) => fetch(base + path, {
      method, headers: {
        cookie: sessionCookies(proof).map(item => item.split(';', 1)[0]).join('; '),
        'x-wf-csrf': csrf, ...(body && { 'content-type': 'application/json' }),
        ...(etag && { 'if-match': etag }), ...(key && { 'idempotency-key': key }),
      },
      ...(body && { body: JSON.stringify(body) }),
    })
    try {
      expect((await request('', { proof: viewerProof })).status).toBe(403)
      const draft = { key: 'ops', name: 'Operations', permissions: ['forms:read', 'tenant:manage'] }
      expect((await request('', { method: 'POST', body: draft, proof: adminProof })).status).toBe(403)
      expect((await request('', { method: 'POST', body: draft, csrf: 'bad' })).status).toBe(403)
      expect((await request('', { method: 'POST', body: { ...draft, key: 'owner' } })).status).toBe(409)
      expect((await request('', { method: 'POST', body: { ...draft, permissions: ['forms:unknown'] } })).status).toBe(422)
      const created = await Promise.all([request('', { method: 'POST', body: draft, key: 'shared' }),
        request('', { method: 'POST', body: draft, key: 'shared' })])
      expect(created.map(response => response.status)).toEqual([201, 201])
      const [item, replay]: unknown[] = await Promise.all(created.map(response => response.json()))
      expect(item).toMatchObject({ ...draft, isSystem: false })
      expect(replay).toEqual(item)
      if (!item || typeof item !== 'object' || !('id' in item) || typeof item.id !== 'string') expect.unreachable('Missing role identifier')
      const createdRoleId = item.id
      const path = `/${createdRoleId}`
      const other = await request('', { method: 'POST', proof: foreign, body: draft, key: 'shared' })
      expect(other.status).toBe(201)
      expect(await other.json()).not.toMatchObject({ id: createdRoleId })
      expect((await request(path, { proof: foreign })).status).toBe(404)
      const system = await request(`/${firstOwnerRole}`)
      const systemTag = system.headers.get('etag') ?? expect.unreachable('Missing system role ETag')
      expect((await request(`/${firstOwnerRole}`, { method: 'PATCH', etag: systemTag, body: { name: 'Renamed' } })).status).toBe(409)
      const getTag = async (rolePath = path) => (await request(rolePath)).headers.get('etag') ?? expect.unreachable('Missing role ETag')
      const baseTag = await getTag()
      expect((await request(path, { method: 'PATCH', etag: baseTag, proof: adminProof, body: { permissions: [] } })).status).toBe(403)
      const writes = await Promise.all(['Operations A', 'Operations B'].map(name => request(path, { method: 'PATCH', etag: baseTag, body: { name } })))
      expect(writes.map(response => response.status).sort()).toEqual([200, 409])
      const current = await getTag()
      const member = newId('mem')
      const { archiveWhileAssigned } = await pool.transaction(async sql => {
        await sql.query(`INSERT INTO core.memberships (id, tenant_id, user_id, role_id, status)
          VALUES ($1, $2, $3, $4, 'invited')`, [member, first, pendingUser, createdRoleId])
        const archiveWhileAssigned = request(path, { method: 'DELETE', etag: current })
        await vi.waitFor(async () => {
          const [row] = await pool.query(`
            SELECT EXISTS (SELECT 1 FROM pg_stat_activity WHERE datname = current_database()
              AND wait_event_type = 'Lock' AND query LIKE '%FROM core.roles WHERE tenant_id = $1 AND id = $2%FOR UPDATE%') AS waiting
          `)
          expect(row?.waiting).toBe(true)
        }, { timeout: 2_000 })
        return { archiveWhileAssigned }
      })
      const blockedArchive = await archiveWhileAssigned
      expect(blockedArchive.status).toBe(409)
      expect(await blockedArchive.json()).toMatchObject({ code: 'conflict.role_in_use' })
      await pool.query(`UPDATE core.memberships SET status = 'removed' WHERE id = $1`, [member])
      const grant = newId('grt')
      await pool.query(`INSERT INTO core.workspace_grants (id, tenant_id, workspace_id, principal_id, principal_type, permissions)
        VALUES ($1, $2, $3, $4, 'role', ARRAY['forms:read'])`, [grant, first, workspace, createdRoleId])
      expect((await request(path, { method: 'DELETE', etag: current })).status).toBe(409)
      await pool.query('DELETE FROM core.workspace_grants WHERE id = $1', [grant])
      await pool.query(`ALTER TABLE core.outbox ADD CONSTRAINT fail_role_event CHECK (type <> 'role.deleted')`)
      expect((await request(path, { method: 'DELETE', etag: current })).status).toBe(500)
      expect(await getTag()).toBe(current)
      await pool.query('ALTER TABLE core.outbox DROP CONSTRAINT fail_role_event')
      expect((await request(path, { method: 'DELETE', etag: current })).status).toBe(204)
      expect((await request(path)).status).toBe(404)
      expect((await request('', { method: 'POST', body: draft })).status).toBe(409)
      expect(await pool.query('SELECT archived_at FROM core.roles WHERE id = $1', [createdRoleId])).toEqual([{ archived_at: expect.any(Date) }])
      await expect(pool.query(`UPDATE core.memberships SET status = 'active' WHERE id = $1`, [member])).rejects.toMatchObject({ code: '23503' })
      await expect(pool.query(`INSERT INTO core.workspace_grants (id, tenant_id, workspace_id, principal_id, principal_type, permissions)
        VALUES ($1, $2, $3, $4, 'role', ARRAY['forms:read'])`, [grant, first, workspace, createdRoleId])).rejects.toMatchObject({ code: '23503' })
      expect(await pool.query(`SELECT type FROM core.outbox WHERE tenant_id = $1 AND payload->'subject'->>'id' = $2 ORDER BY type`, [first, createdRoleId]))
        .toEqual([{ type: 'role.created' }, { type: 'role.deleted' }, { type: 'role.updated' }])
      expect(await (await request('?limit=1')).json()).toMatchObject({ items: [expect.any(Object)], nextCursor: expect.any(String) })
    } finally { await server.stop() }
  })
}, 25_000)

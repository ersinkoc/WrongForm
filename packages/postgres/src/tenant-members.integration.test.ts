import { EventEmitter, once } from 'node:events'
import { v } from '@oxog/vld'
import { createApiKeyToken, createIdentitySessions, createWrongformKernel, newId, runCoreMigrations, systemRolePermissions } from '@wrongform/kernel'
import { createHttpApp, createTenantAuthenticator, createTenantMemberRoutes, sessionCookies, startServer } from '@wrongform/server'
import { expect, test } from 'vitest'
import { identityDatabase } from './identity-test-fixture.js'
import { withTestDatabase } from './test-database.js'

const memberPage = v.object({ items: v.array(v.object({ id: v.string() })), nextCursor: v.string().nullable() })

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')('manages current tenant members and closes their access without losing the last owner', async () => {
  await withTestDatabase(async ({ pool }) => {
    await runCoreMigrations(pool)
    const tenantId = newId('tnt')
    const otherTenant = newId('tnt')
    const ownerRole = newId('rol')
    const viewerRole = newId('rol')
    const managerRole = newId('rol')
    const grantedRole = newId('rol')
    const foreignRole = newId('rol')
    const workspace = newId('ws')
    const owner = { user: newId('usr'), member: newId('mem') }
    const second = { user: newId('usr'), member: newId('mem') }
    const manager = { user: newId('usr'), member: newId('mem') }
    const target = { user: newId('usr'), member: newId('mem') }
    const invited = { user: newId('usr'), member: newId('mem') }
    const foreignMember = newId('mem')
    await pool.query(`INSERT INTO core.plans (id, name, limits) VALUES ('starter', 'Starter', '{}')`)
    await pool.query(`INSERT INTO core.tenants (id, slug, name, status, plan_id) VALUES
      ($1, 'first', 'First', 'active', 'starter'), ($2, 'second', 'Second', 'active', 'starter')`, [tenantId, otherTenant])
    for (const [scope, id, key, permissions, system] of [
      [tenantId, ownerRole, 'owner', systemRolePermissions.owner, true],
      [tenantId, viewerRole, 'viewer', systemRolePermissions.viewer, true],
      [tenantId, managerRole, 'manager', [...systemRolePermissions.viewer, 'members:manage'], false],
      [tenantId, grantedRole, 'granted', systemRolePermissions.viewer, false],
      [otherTenant, foreignRole, 'owner', systemRolePermissions.owner, true],
    ] as const) {
      await pool.query(`INSERT INTO core.roles (id, tenant_id, key, name, permissions, is_system)
        VALUES ($1, $2, $3, $3, $4, $5)`, [id, scope, key, permissions, system])
    }
    for (const [person, name, role, status] of [
      [owner, 'Owner', ownerRole, 'active'], [second, 'Second', ownerRole, 'active'], [manager, 'Manager', managerRole, 'active'],
      [target, 'Target', viewerRole, 'active'], [invited, 'Invited', viewerRole, 'invited'],
    ] as const) {
      await pool.query(`INSERT INTO core.users (id, name, email) VALUES ($1, $2, $3)`, [person.user, name, `${name.toLowerCase()}@example.test`])
      await pool.query(`INSERT INTO core.memberships (id, tenant_id, user_id, role_id, status, invite_token_hash)
        VALUES ($1, $2, $3, $4, $5, CASE WHEN $5 = 'invited' THEN 'stored-digest' END)`, [person.member, tenantId, person.user, role, status])
    }
    await pool.query(`INSERT INTO core.memberships (id, tenant_id, user_id, role_id, status) VALUES ($1, $2, $3, $4, 'active')`,
      [foreignMember, otherTenant, target.user, foreignRole])
    await pool.query(`INSERT INTO core.workspaces (id, tenant_id, name) VALUES ($1, $2, 'Root')`, [workspace, tenantId])
    await pool.query(`INSERT INTO core.workspace_grants (id, tenant_id, workspace_id, principal_type, principal_id, permissions) VALUES
      ($1, $3, $4, 'role', $5, ARRAY['forms:publish']), ($2, $3, $4, 'user', $6, ARRAY['forms:edit'])`,
      [newId('grt'), newId('grt'), tenantId, workspace, grantedRole, target.user])
    const key = createApiKeyToken(tenantId)
    const foreignKey = createApiKeyToken(otherTenant)
    for (const [scope, credential] of [[tenantId, key], [otherTenant, foreignKey]] as const) {
      await pool.query(`INSERT INTO core.api_keys (id, tenant_id, name, prefix, token_hash, scopes, created_by)
        VALUES ($1, $2, 'Test', $3, $4, ARRAY['forms:read'], $5)`, [newId('key'), scope, credential.prefix, credential.digest, target.user])
    }
    const database = identityDatabase(pool)
    const kernel = await createWrongformKernel({
      directory: process.cwd(), database, plugins: [], enabledPluginIds: () => new Set(), hookLogger: { warn() {}, error() {} },
    })
    const { resolvePermissions } = kernel.authorization ?? expect.unreachable('Missing permission resolver')
    const sessions = createIdentitySessions(database, { masterKey: new Uint8Array(32).fill(25) })
    async function signIn(userId: string) {
      const session = await sessions.issue(userId, { mfaSatisfied: false })
      await sessions.switchTenant(session, tenantId)
      return session
    }
    const [primary, secondary, limited, subject] = await Promise.all([
      signIn(owner.user), signIn(second.user), signIn(manager.user), signIn(target.user),
    ])
    const gate = new EventEmitter()
    const listAuthenticated = once(gate, 'authenticated')
    const resumeList = once(gate, 'resume')
    const authenticate = createTenantAuthenticator({ database, sessions, resolvePermissions })
    const app = createHttpApp({
      version: '1.0.0', readiness: { postgres: () => true, migrations: () => true, criticalPlugins: () => true },
      security: { requests: kernel.requests, async authenticate(context) {
        const identity = await authenticate(context)
        if (context.request.headers.has('x-test-pause-after-auth')) {
          gate.emit('authenticated')
          await resumeList
        }
        return identity
      } },
      routes: [...createTenantMemberRoutes({ kernel }), {
        path: '/api/v1/fixture-member', method: 'get', operationId: 'checkMembership', summary: 'Check tenant membership',
        authentication: 'required', responses: { 204: { description: 'Active member' } },
        handler: () => new Response(null, { status: 204 }),
      }],
    })
    const server = await startServer({ mode: 'api', http: { app, hostname: '127.0.0.1', port: 0 }, kernel, async closeInfrastructure() {} })
    const base = `http://127.0.0.1:${server.address?.port ?? expect.unreachable('Missing listener')}/api/v1`
    async function request(path: string, { method = 'GET', body, session = primary, bearer, etag, csrf = true, pause = false }: {
      method?: string; body?: object; session?: typeof primary; bearer?: string; etag?: string; csrf?: boolean; pause?: boolean
    } = {}) {
      return fetch(base + path, {
        method, headers: {
          ...(session && { cookie: sessionCookies(session).map(cookie => cookie.split(';', 1)[0]).join('; '),
            ...(csrf && { 'x-wf-csrf': session.csrfToken }) }),
          ...(bearer && { authorization: `Bearer ${bearer}` }), ...(body && { 'content-type': 'application/json' }),
          ...(etag && { 'if-match': etag }),
          ...(pause && { 'x-test-pause-after-auth': '1' }),
        }, ...(body && { body: JSON.stringify(body) }),
      })
    }
    const path = (id: string) => `/members/${id}`
    const tag = async (id: string) => {
      const response = await request(path(id))
      expect(response.status).toBe(200)
      return response.headers.get('etag') ?? expect.unreachable('Missing member ETag')
    }
    try {
      const first = memberPage.parse(await (await request('/members?limit=2')).json())
      const rest = memberPage.parse(await (await request(`/members?cursor=${first.nextCursor}`)).json())
      expect(first.items).toHaveLength(2)
      expect([...first.items, ...rest.items].map(member => member.id)).toEqual([owner, second, manager, target, invited].map(person => person.member).sort())
      expect(rest.nextCursor).toBeNull()
      expect((await request(path(foreignMember))).status).toBe(404)
      expect((await request('/members', { session: subject })).status).toBe(403)
      const pending = await request(path(invited.member))
      expect(pending.headers.get('cache-control')).toBe('no-store')
      expect(await pending.json()).toEqual({ id: invited.member, userId: invited.user, name: 'Invited', email: 'invited@example.test',
        roleId: viewerRole, status: 'invited', createdAt: expect.any(String) })

      const original = await tag(invited.member)
      expect((await request(path(invited.member), { method: 'PATCH', etag: original, body: { roleId: grantedRole }, session: limited })).status).toBe(403)
      expect((await request(path(invited.member), { method: 'PATCH', etag: original, body: { roleId: ownerRole }, session: limited })).status).toBe(403)
      expect((await request(path(invited.member), { method: 'PATCH', etag: original, body: { roleId: foreignRole } })).status).toBe(404)
      expect((await request(path(invited.member), { method: 'PATCH', etag: original, body: { roleId: grantedRole }, csrf: false })).status).toBe(403)
      const changed = await request(path(invited.member), { method: 'PATCH', etag: original, body: { roleId: grantedRole } })
      expect(changed.status).toBe(200)
      expect(await changed.json()).toMatchObject({ roleId: grantedRole })
      const current = changed.headers.get('etag') ?? expect.unreachable('Missing updated ETag')
      expect(current).not.toBe(original)
      expect((await request(path(invited.member), { method: 'DELETE', etag: original })).status).toBe(409)
      expect((await request(path(invited.member), { method: 'PATCH', etag: current, body: { roleId: grantedRole } })).headers.get('etag')).toBe(current)
      await pool.query('UPDATE core.users SET name = $2 WHERE id = $1', [invited.user, 'New Name'])
      expect(await tag(invited.member)).not.toBe(current)
      expect((await request(path(invited.member), { method: 'DELETE', etag: await tag(invited.member) })).status).toBe(204)
      expect(await pool.query('SELECT status, invite_token_hash FROM core.memberships WHERE id = $1', [invited.member]))
        .toEqual([{ status: 'removed', invite_token_hash: null }])

      const targetTag = await tag(target.member)
      const remove = () => request(path(target.member), { method: 'DELETE', etag: targetTag })
      expect((await request(path(target.member), { method: 'DELETE', etag: targetTag, session: limited })).status).toBe(403)
      await pool.query(`ALTER TABLE core.outbox ADD CONSTRAINT fixture_member_failure CHECK (type <> 'member.removed') NOT VALID`)
      expect((await remove()).status).toBe(500)
      expect((await request('/fixture-member', { bearer: key.token })).status).toBe(204)
      expect((await resolvePermissions(target.user, tenantId))?.workspaces.get(workspace)?.has('forms:edit')).toBe(true)
      await pool.query('ALTER TABLE core.outbox DROP CONSTRAINT fixture_member_failure')
      expect((await remove()).status).toBe(204)
      expect((await remove()).status).toBe(404)
      expect((await request('/fixture-member', { session: subject })).status).toBe(401)
      expect((await request('/fixture-member', { bearer: key.token })).status).toBe(401)
      expect((await request('/fixture-member', { bearer: foreignKey.token })).status).toBe(204)
      expect(await pool.query(`SELECT revoked_at FROM core.workspace_grants WHERE tenant_id = $1 AND principal_id = $2`, [tenantId, target.user]))
        .toEqual([{ revoked_at: expect.any(Date) }])
      await pool.query(`UPDATE core.memberships SET status = 'active' WHERE id = $1`, [target.member])
      expect((await request('/fixture-member', { bearer: key.token })).status).toBe(401)
      expect((await resolvePermissions(target.user, tenantId))?.workspaces.has(workspace)).toBe(false)

      const pendingList = request('/members', { session: limited, pause: true })
      await listAuthenticated
      try {
        const demoted = await request(path(manager.member), { method: 'PATCH', etag: await tag(manager.member), body: { roleId: viewerRole } })
        expect(demoted.status).toBe(200)
      } finally { gate.emit('resume') }
      expect((await pendingList).status).toBe(403)

      const [ownerTag, secondTag] = await Promise.all([tag(owner.member), tag(second.member)])
      const race = await Promise.all([
        request(path(owner.member), { method: 'PATCH', body: { roleId: viewerRole }, etag: ownerTag }),
        request(path(second.member), { method: 'DELETE', etag: secondTag, session: secondary }),
      ])
      const blocked = race.find(response => response.status === 409) ?? expect.unreachable('No owner invariant error')
      expect(await blocked.json()).toMatchObject({ code: 'conflict.last_owner' })
      expect(race.filter(response => response.ok)).toHaveLength(1)
      const successful = race[0]?.ok ? secondary : primary
      await pool.query(`UPDATE core.tenants SET status = 'suspended' WHERE id = $1`, [tenantId])
      const suspended = await request('/members', { session: successful })
      expect(suspended.status).toBe(403)
      expect(await suspended.json()).toMatchObject({ code: 'tenant.suspended' })
      expect(await pool.query(`SELECT type, payload->'data' AS data FROM core.outbox
        WHERE tenant_id = $1 AND payload->'subject'->>'id' = $2 ORDER BY type`, [tenantId, invited.member])).toEqual([
        { type: 'member.removed', data: { userId: invited.user, roleKey: 'granted' } },
        { type: 'member.updated', data: { userId: invited.user, roleKey: 'granted' } },
      ])
    } finally { await server.stop() }
  })
}, 25_000)

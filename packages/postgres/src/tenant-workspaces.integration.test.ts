import { can, createIdentitySessions, createWrongformKernel, newId, runCoreMigrations, systemRolePermissions } from '@wrongform/kernel'
import { createFormRoutes, createHttpApp, createSessionAuthenticator, createTenantWorkspaceRoutes, sessionCookies, startServer } from '@wrongform/server'
import { expect, test } from 'vitest'
import { identityDatabase } from './identity-test-fixture.js'
import { withTestDatabase } from './test-database.js'

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')('manages rooted workspaces and the effective scope of active grants', async () => {
  await withTestDatabase(async ({ pool }) => {
    await runCoreMigrations(pool)
    const [owner, manager, viewer, outsider] = [newId('usr'), newId('usr'), newId('usr'), newId('usr')]
    for (const [index, id] of [owner, manager, viewer, outsider].entries()) {
      await pool.query('INSERT INTO core.users (id, name, email) VALUES ($1, $1, $2)', [id, `person-${index}@example.test`])
    }
    const tenant = newId('tnt')
    const other = newId('tnt')
    const root = newId('ws')
    const foreignRoot = newId('ws')
    const ownerRole = newId('rol')
    const viewerRole = newId('rol')
    await pool.query(`INSERT INTO core.plans (id, name, limits) VALUES ('starter', 'Starter', '{}')`)
    await pool.query(`INSERT INTO core.tenants (id, slug, name, status, plan_id)
      VALUES ($1, 'first', 'First', 'active', 'starter'), ($2, 'second', 'Second', 'active', 'starter')`, [tenant, other])
    await pool.query(`INSERT INTO core.workspaces (id, tenant_id, name) VALUES ($1, $2, 'Root'), ($3, $4, 'Root')`,
      [root, tenant, foreignRoot, other])
    for (const [id, scope, user, key, permissions] of [
      [ownerRole, tenant, owner, 'owner', systemRolePermissions.owner],
      [newId('rol'), tenant, manager, 'manager', ['workspaces:manage']],
      [viewerRole, tenant, viewer, 'viewer', systemRolePermissions.viewer],
      [newId('rol'), other, outsider, 'owner', systemRolePermissions.owner],
    ] as const) {
      await pool.query('INSERT INTO core.roles (id, tenant_id, key, name, permissions) VALUES ($1, $2, $3, $3, $4)', [id, scope, key, permissions])
      await pool.query(`INSERT INTO core.memberships (id, tenant_id, user_id, role_id, status) VALUES ($1, $2, $3, $4, 'active')`,
        [newId('mem'), scope, user, id])
    }
    const database = identityDatabase(pool)
    const kernel = await createWrongformKernel({
      directory: process.cwd(), database, plugins: [], enabledPluginIds: () => new Set(), hookLogger: { warn() {}, error() {} },
    })
    const { resolvePermissions } = kernel.authorization ?? expect.unreachable('Missing authorizer')
    const sessions = createIdentitySessions(database, { masterKey: new Uint8Array(32).fill(23) })
    async function signIn(user: string) {
      const session = await sessions.issue(user, { mfaSatisfied: false })
      await sessions.switchTenant(session, tenant)
      return session
    }
    const [ownerSession, managerSession, viewerSession] = await Promise.all([signIn(owner), signIn(manager), signIn(viewer)])
    const app = createHttpApp({
      version: '1.0.0', readiness: { postgres: () => true, migrations: () => true, criticalPlugins: () => true },
      security: { requests: kernel.requests, authenticate: createSessionAuthenticator({ sessions, resolvePermissions }) },
      routes: [...createTenantWorkspaceRoutes({ kernel }), ...createFormRoutes(kernel)],
    })
    const server = await startServer({ mode: 'api', http: { app, hostname: '127.0.0.1', port: 0 }, kernel, async closeInfrastructure() {} })
    const base = `http://127.0.0.1:${server.address?.port ?? expect.unreachable('Missing listener')}/api/v1`
    const request = (path = '', { method = 'GET', body, session = ownerSession, etag, key, collection = 'workspaces' }: {
      method?: string; body?: object; session?: typeof ownerSession; etag?: string; key?: string; collection?: 'workspaces' | 'forms'
    } = {}) => fetch(`${base}/${collection}${path}`, {
      method, headers: {
        cookie: sessionCookies(session).map(cookie => cookie.split(';', 1)[0]).join('; '), 'x-wf-csrf': session.csrfToken,
        ...(body && { 'content-type': 'application/json' }), ...(etag && { 'if-match': etag }), ...(key && { 'idempotency-key': key }),
      },
      ...(body && { body: JSON.stringify(body) }),
    })
    async function readId(response: Response, status = 201) {
      expect(response.status).toBe(status)
      const value: unknown = await response.json()
      if (!value || typeof value !== 'object' || !('id' in value) || typeof value.id !== 'string') expect.unreachable('Missing record ID')
      return value.id
    }
    async function tag(path: string, collection: 'workspaces' | 'forms' = 'workspaces') {
      const response = await request(path, { collection })
      expect(response.status).toBe(200)
      await response.arrayBuffer()
      return response.headers.get('etag') ?? expect.unreachable('Missing revision')
    }
    async function canView(permission: string, workspaceId: string) {
      const resolved = await resolvePermissions(viewer, tenant)
      return Boolean(resolved && can(resolved, permission, { workspaceId }))
    }
    try {
      expect((await request('', { session: viewerSession })).status).toBe(403)
      expect((await request(`/${foreignRoot}`)).status).toBe(404)
      expect((await request('', { method: 'POST', body: { parentId: foreignRoot, name: 'Foreign' } })).status).toBe(404)
      const createA = () => request('', { method: 'POST', body: { parentId: root, name: 'A' }, key: 'workspace-a' })
      const [a, replay] = await Promise.all([createA().then(response => readId(response)), createA().then(response => readId(response))])
      expect(replay).toBe(a)
      const b = await readId(await request('', { method: 'POST', body: { parentId: root, name: 'B' } }))
      const leaf = await readId(await request('', { method: 'POST', body: { parentId: a, name: 'Leaf' } }))
      const aPath = `/${a}`
      const bPath = `/${b}`
      const leafPath = `/${leaf}`
      const grants = aPath + '/grants'
      await pool.query(`
        INSERT INTO core.workspace_grants (id, tenant_id, workspace_id, principal_type, principal_id, permissions)
        VALUES ('grant-legacy', $1, $2, 'role', $3, ARRAY['forms:read'])
      `, [tenant, b, ownerRole])
      expect(await readId(await request(`${bPath}/grants/grant-legacy`), 200)).toBe('grant-legacy')
      expect((await request(`/${root}`, { method: 'DELETE', etag: await tag(`/${root}`) })).status).toBe(409)
      expect((await request(aPath, { method: 'PATCH', etag: await tag(aPath), body: { parentId: leaf } })).status).toBe(409)
      expect((await request(aPath, { method: 'DELETE', etag: await tag(aPath) })).status).toBe(409)
      const edit = { principalType: 'role', principalId: viewerRole, permissions: ['forms:edit'] }
      expect((await request(grants, { method: 'POST', body: edit, session: managerSession })).status).toBe(403)
      expect((await request(grants, { method: 'POST', body: { ...edit, principalType: 'user', principalId: outsider } })).status).toBe(404)
      const roleGrant = await readId(await request(grants, { method: 'POST', body: edit, key: 'edit-grant' }))
      expect(await readId(await request(grants, { method: 'POST', body: edit, key: 'edit-grant' }))).toBe(roleGrant)
      expect((await request(grants, { method: 'POST', body: edit })).status).toBe(409)
      const userGrant = await readId(await request(grants, {
        method: 'POST', body: { principalType: 'user', principalId: viewer, permissions: ['forms:publish'] },
      }))
      const grantPath = `${grants}/${roleGrant}`
      expect((await request(`${bPath}/grants/${roleGrant}`)).status).toBe(404)
      expect(await (await request(grants)).json()).toMatchObject({ items: [expect.any(Object), expect.any(Object)], nextCursor: null })
      const first: unknown = await (await request(grants + '?limit=1')).json()
      if (!first || typeof first !== 'object' || !('nextCursor' in first) || typeof first.nextCursor !== 'string') expect.unreachable('Missing grant cursor')
      expect(await (await request(grants + '?limit=1&cursor=' + first.nextCursor)).json())
        .toMatchObject({ items: [expect.any(Object)], nextCursor: null })
      expect((await request(`${bPath}/grants?cursor=${first.nextCursor}`)).status).toBe(422)
      expect(await canView('forms:edit', leaf)).toBe(true)
      expect(await canView('forms:publish', leaf)).toBe(true)
      const form = await readId(await request('', {
        method: 'POST', collection: 'forms', body: { workspaceId: leaf, title: 'Workspace contract' },
      }))
      const formPath = `/${form}`
      const updateForm = async (body: { title: string } | { workspaceId: string }, session = viewerSession) =>
        request(formPath, { collection: 'forms', method: 'PATCH', etag: await tag(formPath, 'forms'), session, body })
      const inParent = await updateForm({ workspaceId: a })
      expect(inParent.status).toBe(200)
      expect(await inParent.json()).toMatchObject({ workspaceId: a })
      const inLeaf = await updateForm({ workspaceId: leaf })
      expect(inLeaf.status).toBe(200)
      expect(await inLeaf.json()).toMatchObject({ workspaceId: leaf })
      for (const workspaceId of [b, foreignRoot]) {
        const denied = await updateForm({ workspaceId })
        expect(denied.status).toBe(403)
        expect(await denied.json()).toMatchObject({ code: 'auth.forbidden' })
      }
      expect((await request(bPath, { method: 'PATCH', etag: await tag(bPath), session: managerSession, body: { parentId: a } })).status).toBe(403)
      expect((await request(leafPath, { method: 'PATCH', etag: await tag(leafPath), body: { parentId: b } })).status).toBe(200)
      expect(await canView('forms:edit', leaf)).toBe(false)
      expect((await updateForm({ title: 'Outside the granted branch' })).status).toBe(403)
      expect((await updateForm({ workspaceId: a })).status).toBe(403)
      expect((await request(leafPath, { method: 'PATCH', etag: await tag(leafPath), body: { parentId: a } })).status).toBe(200)
      expect((await updateForm({ title: 'Back in the granted branch' })).status).toBe(200)
      expect((await request(grantPath, { method: 'PATCH', etag: await tag(grantPath), body: { permissions: ['forms:comment'] } })).status).toBe(200)
      expect(await canView('forms:edit', leaf)).toBe(false)
      expect(await canView('forms:comment', leaf)).toBe(true)
      expect((await updateForm({ title: 'Comment grant' })).status).toBe(403)
      expect((await request(grantPath, {
        method: 'PATCH', etag: await tag(grantPath), body: { permissions: ['forms:comment', 'forms:edit'] },
      })).status).toBe(200)
      await pool.query(`ALTER TABLE core.outbox ADD CONSTRAINT fixture_grant_failure CHECK (type <> 'workspace.grants_changed') NOT VALID`)
      expect((await request(grantPath, { method: 'DELETE', etag: await tag(grantPath) })).status).toBe(500)
      expect(await canView('forms:comment', leaf)).toBe(true)
      const title = 'Grant retained after rollback'
      expect((await updateForm({ title })).status).toBe(200)
      await pool.query('ALTER TABLE core.outbox DROP CONSTRAINT fixture_grant_failure')
      expect((await request(grantPath, { method: 'DELETE', etag: await tag(grantPath) })).status).toBe(204)
      expect(await canView('forms:comment', leaf)).toBe(false)
      expect((await request(grantPath)).status).toBe(404)
      expect((await updateForm({ title: 'Revoked edit' })).status).toBe(403)
      const current = await request(formPath, { collection: 'forms', session: viewerSession })
      expect(current.status).toBe(200)
      expect(await current.json()).toMatchObject({ id: form, title, workspaceId: leaf })
      expect((await updateForm({ workspaceId: b }, ownerSession)).status).toBe(200)
      expect((await request(leafPath, { method: 'DELETE', etag: await tag(leafPath) })).status).toBe(204)
      expect((await request(leafPath)).status).toBe(404)
      expect((await request(aPath, { method: 'DELETE', etag: await tag(aPath) })).status).toBe(409)
      const userGrantPath = `${grants}/${userGrant}`
      expect((await request(userGrantPath, { method: 'DELETE', etag: await tag(userGrantPath) })).status).toBe(204)
      const [tagA, tagB] = await Promise.all([tag(aPath), tag(bPath)])
      const moved = await Promise.all([
        request(aPath, { method: 'PATCH', etag: tagA, body: { parentId: b } }),
        request(bPath, { method: 'PATCH', etag: tagB, body: { parentId: a } }),
      ])
      expect(moved.map(response => response.status).sort()).toEqual([200, 409])
      expect(await moved.find(response => !response.ok)?.json()).toMatchObject({ code: 'conflict.workspace_cycle' })
      expect(await pool.query('SELECT revoked_at FROM core.workspace_grants WHERE tenant_id = $1 AND workspace_id = $2', [tenant, a]))
        .toEqual([{ revoked_at: expect.any(Date) }, { revoked_at: expect.any(Date) }])
      expect(await (await request('?limit=1')).json()).toMatchObject({ items: [expect.any(Object)], nextCursor: expect.any(String) })
    } finally { await server.stop() }
  })
}, 25_000)

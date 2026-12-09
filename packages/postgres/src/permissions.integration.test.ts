import { can, createIdentitySessions, createWrongformKernel, emptySchema, newId, runCoreMigrations, systemRolePermissions } from '@wrongform/kernel'
import { createFormRoutes, createHttpApp, createSessionAuthenticator, createSessionManagementRoutes, createTenantMemberRoutes,
  createTenantRoleRoutes, createTenantSettingsRoutes, sessionCookies } from '@wrongform/server'
import { expect, test } from 'vitest'
import { identityDatabase } from './identity-test-fixture.js'
import { withTestDatabase } from './test-database.js'

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')('enforces tenant and workspace grants in the live management request context', async () => {
  await withTestDatabase(async ({ pool }) => {
    await runCoreMigrations(pool)
    const tenantId = newId('tnt')
    const otherTenant = newId('tnt')
    const userId = newId('usr')
    const invitedUser = newId('usr')
    const role = newId('rol')
    const roleWithoutMembership = newId('rol')
    const otherRole = newId('rol')
    const root = newId('ws')
    const child = newId('ws')
    const grandchild = newId('ws')
    const sibling = newId('ws')
    const foreignRoot = newId('ws')
    await pool.query(`INSERT INTO core.plans (id, name, limits) VALUES ('fixture', 'Fixture', '{}')`)
    await pool.query(`
      INSERT INTO core.tenants (id, slug, name, status, plan_id)
      VALUES ($1, 'first', 'First', 'active', 'fixture'), ($2, 'second', 'Second', 'active', 'fixture')
    `, [tenantId, otherTenant])
    await pool.query(`
      INSERT INTO core.users (id, name, email) VALUES ($1, 'Viewer', 'viewer@example.test'), ($2, 'Invited', 'invite@example.test')
    `, [userId, invitedUser])
    await pool.query(`
      INSERT INTO core.roles (id, tenant_id, key, name, permissions, is_system)
      VALUES ($1, $2, 'viewer', 'Viewer', $6, true), ($3, $2, 'different', 'Different', '{}', false),
             ($4, $5, 'viewer', 'Viewer', $6, true)
    `, [role, tenantId, roleWithoutMembership, otherRole, otherTenant, systemRolePermissions.viewer])
    await pool.query(`
      INSERT INTO core.memberships (id, tenant_id, user_id, role_id, status)
      VALUES ($1, $2, $3, $4, 'active'), ($5, $2, $6, $4, 'invited')
    `, [newId('mem'), tenantId, userId, role, newId('mem'), invitedUser])
    await pool.query(`
      INSERT INTO core.workspaces (id, tenant_id, parent_id, name)
      VALUES ($1, $2, NULL, 'Root'), ($3, $2, $1, 'Child'), ($4, $2, $3, 'Grandchild'),
             ($5, $2, $1, 'Sibling'), ($6, $7, NULL, 'Foreign')
    `, [root, tenantId, child, grandchild, sibling, foreignRoot, otherTenant])
    await pool.query(`
      INSERT INTO core.workspace_grants (id, tenant_id, workspace_id, principal_type, principal_id, permissions)
      VALUES ($1, $2, $3, 'role', $4, ARRAY['forms:edit']),
             ($5, $2, $6, 'user', $7, ARRAY['forms:publish','forms:edit']),
             ($8, $2, $3, 'role', $9, ARRAY['forms:delete']),
             ($10, $11, $12, 'user', $7, ARRAY['forms:delete'])
    `, ['grant-root', tenantId, root, role, 'grant-child', child, userId, 'grant-unassigned',
      roleWithoutMembership, 'grant-foreign', otherTenant, foreignRoot])
    const db = identityDatabase(pool)
    const kernel = await createWrongformKernel({
      directory: process.cwd(), database: db, plugins: [],
      enabledPluginIds: () => new Set(), hookLogger: { warn() {}, error() {} },
    })
    try {
      const authz = kernel.authorization ?? expect.unreachable('Expected PostgreSQL authorization')
      const resolvePermissions = authz.resolvePermissions
      const sessions = createIdentitySessions(db, { masterKey: new Uint8Array(32).fill(8) })
      const credentials = await sessions.issue(userId, { mfaSatisfied: false })
      await sessions.switchTenant(credentials, tenantId)
      const cookies = sessionCookies(credentials).map(cookie => cookie.split(';')[0]).join('; ')
      let suspendAfterProfile = false
      const profileSessions = { ...sessions, async profile(subjectId: string) {
        const profile = await sessions.profile(subjectId)
        if (suspendAfterProfile) {
          suspendAfterProfile = false
          await pool.query(`UPDATE core.tenants SET status = 'suspended' WHERE id = $1`, [tenantId])
        }
        return profile
      } }
      const app = createHttpApp({
        version: '1.0.0', readiness: { postgres: () => true, migrations: () => true, criticalPlugins: () => true },
        security: { requests: kernel.requests, authenticate: createSessionAuthenticator({ sessions, resolvePermissions }) },
        adminSpa: { asset: () => undefined, render: async (_request, scope) => Response.json({ tenantId: scope }) },
        routes: [...createSessionManagementRoutes({ sessions: profileSessions, resolvePermissions }), {
          method: 'get', path: '/api/v1/fixture-permissions', operationId: 'checkFixturePermissions', summary: 'Read workspace and tenant permissions',
          authentication: 'required', responses: { 200: { description: 'Permissions' } },
          async handler() {
            const context = kernel.requests.require()
            expect(await resolvePermissions(userId, tenantId)).toBe(context.permissions)
            return Response.json({
              tenantId: context.tenantId, read: can(context.permissions, 'forms:read'),
              rootEdit: can(context.permissions, 'forms:edit', { workspaceId: root }),
              childPublish: can(context.permissions, 'forms:publish', { workspaceId: grandchild }),
              siblingPublish: can(context.permissions, 'forms:publish', { workspaceId: sibling }),
              tenantEdit: can(context.permissions, 'forms:edit'),
              foreignDelete: can(context.permissions, 'forms:delete', { workspaceId: foreignRoot }),
            })
          },
        }],
      })
      const request = (path: string) => app.fetch(new Request(`https://wrongform.test${path}`, { headers: { cookie: cookies } }))
      expect(await resolvePermissions(userId, otherTenant)).toBeNull()
      expect(await resolvePermissions(invitedUser, tenantId)).toBeNull()
      expect(await (await request('/api/v1/fixture-permissions')).json()).toEqual({
        tenantId, read: true, rootEdit: true, childPublish: true, siblingPublish: false, tenantEdit: false, foreignDelete: false,
      })
      expect(await (await request('/api/v1/me')).json()).toMatchObject({
        activeTenantId: tenantId,
        permissions: {
          tenant: ['analytics:read', 'forms:read', 'submissions:read'],
          workspaces: { [root]: ['forms:edit'], [child]: ['forms:edit', 'forms:publish'],
            [grandchild]: ['forms:edit', 'forms:publish'], [sibling]: ['forms:edit'] },
        },
      })
      expect(await (await request('/admin/')).json()).toEqual({ tenantId })
      await pool.query(`DELETE FROM core.workspace_grants WHERE tenant_id = $1 AND id = 'grant-root'`, [tenantId])
      await pool.query(`UPDATE core.roles SET permissions = ARRAY['analytics:read'] WHERE tenant_id = $1 AND id = $2`, [tenantId, role])
      expect(await (await request('/api/v1/fixture-permissions')).json()).toMatchObject({ read: false, rootEdit: false, childPublish: true })
      suspendAfterProfile = true
      expect(await (await request('/api/v1/me')).json()).toMatchObject({ memberships: [], activeTenantId: null, permissions: { tenant: [], workspaces: {} } })
      expect(await resolvePermissions(invitedUser, tenantId)).toBeNull()
      const suspended = await request('/api/v1/fixture-permissions')
      expect(suspended.status).toBe(403)
      expect(await suspended.json()).toMatchObject({ code: 'tenant.suspended' })
      expect(await (await request('/api/v1/me')).json()).toMatchObject({ memberships: [], activeTenantId: null, permissions: { tenant: [], workspaces: {} } })
      expect(await (await request('/admin/')).json()).toEqual({ tenantId: null })
      await pool.query(`UPDATE core.tenants SET status = 'deleted' WHERE id = $1`, [tenantId])
      expect(await resolvePermissions(userId, tenantId)).toBeNull()
    } finally { await kernel.stop() }
  })
}, 20_000)

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')('enforces the documented management reads for every default role in both organizations', async () => {
  await withTestDatabase(async ({ pool }) => {
    await runCoreMigrations(pool)
    await pool.query("INSERT INTO core.plans (id, name, limits) VALUES ('role-contract', 'Role contract', '{}')")
    const roles = [
      { key: 'owner', manage: 200, create: 200 },
      { key: 'admin', manage: 200, create: 200 },
      { key: 'editor', manage: 403, create: 200 },
      { key: 'reviewer', manage: 403, create: 403 },
      { key: 'viewer', manage: 403, create: 403 },
    ] as const
    const accounts = roles.map(role => ({ ...role, userId: newId('usr') }))
    for (const { key, userId } of accounts) {
      await pool.query('INSERT INTO core.users (id, name, email) VALUES ($1, $2, $3)', [userId, key, key + '@example.test'])
    }
    const owner = accounts[0]?.userId ?? expect.unreachable('Expected the organization owner')
    async function seedOrganization(slug: string) {
      const tenantId = newId('tnt')
      const workspaceId = newId('ws')
      const formId = newId('frm')
      await pool.query("INSERT INTO core.tenants (id, slug, name, status, plan_id) VALUES ($1,$2,$2,'active','role-contract')", [tenantId, slug])
      await pool.query("INSERT INTO core.workspaces (id, tenant_id, name) VALUES ($1,$2,'Forms workspace')", [workspaceId, tenantId])
      await pool.query(`INSERT INTO core.forms (id, tenant_id, workspace_id, title, slug, status, draft_schema, created_by)
        VALUES ($1,$2,$3,'Fixture form','fixture','draft',$4::jsonb,$5)`, [formId, tenantId, workspaceId, emptySchema('en'), owner])
      for (const { key, userId } of accounts) {
        const roleId = newId('rol')
        await pool.query('INSERT INTO core.roles (id, tenant_id, key, name, permissions, is_system) VALUES ($1,$2,$3,$3,$4,true)',
          [roleId, tenantId, key, systemRolePermissions[key]])
        await pool.query("INSERT INTO core.memberships (id, tenant_id, user_id, role_id, status) VALUES ($1,$2,$3,$4,'active')",
          [newId('mem'), tenantId, userId, roleId])
      }
      return { tenantId, formId }
    }
    const north = await seedOrganization('north-contract')
    const south = await seedOrganization('south-contract')
    const database = identityDatabase(pool)
    const kernel = await createWrongformKernel({
      directory: process.cwd(), database, plugins: [], enabledPluginIds: () => new Set(), hookLogger: { warn() {}, error() {} },
    })
    try {
      const authz = kernel.authorization ?? expect.unreachable('Expected PostgreSQL authorization')
      const sessions = createIdentitySessions(database, { masterKey: new Uint8Array(32).fill(93) })
      const app = createHttpApp({
        version: '1.0.0', readiness: { postgres: () => true, migrations: () => true, criticalPlugins: () => true },
        security: { requests: kernel.requests, authenticate: createSessionAuthenticator({ sessions, resolvePermissions: authz.resolvePermissions }) },
        routes: [...createFormRoutes(kernel), ...createTenantSettingsRoutes({ kernel }),
          ...createTenantMemberRoutes({ kernel }), ...createTenantRoleRoutes({ kernel })],
      })
      for (const account of accounts) {
        for (const [current, other] of [[north, south], [south, north]] as const) {
          const session = await sessions.issue(account.userId, { mfaSatisfied: false })
          await sessions.switchTenant(session, current.tenantId)
          const cookie = sessionCookies(session).map(value => value.split(';', 1)[0]).join('; ')
          const request = (path: string) => app.fetch(new Request('https://wrongform.test/api/v1' + path, { headers: { cookie } }))
          const visibleForm = await request('/forms/' + current.formId)
          expect(visibleForm.status, account.key).toBe(200)
          expect(await visibleForm.json()).toMatchObject({ id: current.formId })
          for (const [path, status] of [
            ['/forms/' + other.formId, 404], ['/forms/workspace-options', account.create],
            ['/tenant', account.manage], ['/members', account.manage], ['/roles', account.manage],
          ] as const) {
            const response = await request(path)
            expect(response.status, account.key + ' ' + path).toBe(status)
            await response.body?.cancel()
          }
        }
      }
    } finally { await kernel.stop() }
  })
}, 25_000)

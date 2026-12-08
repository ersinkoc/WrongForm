import { createIdentitySessions, createWrongformKernel, newId, runCoreMigrations } from '@wrongform/kernel'
import { changeScimGroup, createHttpApp, createScimRoleSettingsRoutes, createSessionAuthenticator, createTenantMemberRoutes, createTenantRoleRoutes, createTenantWorkspaceRoutes } from '@wrongform/server'
import { expect, test } from 'vitest'
import { seedRealtimeForm } from './draft-realtime-test-fixture.js'
import { withTestDatabase } from './test-database.js'

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')('saves only delegated directory group roles with a current organization revision', async () => {
  await withTestDatabase(async ({ pool }) => {
    await runCoreMigrations(pool)
    const masterKey = Buffer.alloc(32, 54)
    const { database, tenantId, cookie, csrfToken, roleId } = await seedRealtimeForm(pool, masterKey)
    const workspaceId = newId('ws')
    await pool.query("INSERT INTO core.workspaces (id,tenant_id,name) VALUES ($1,$2,'Provisioning')", [workspaceId, tenantId])
    const sessions = createIdentitySessions(database, { masterKey })
    const kernel = await createWrongformKernel({ directory: process.cwd(), database, plugins: [], hookLogger: { warn() {}, error() {} } })
    try {
      const { resolvePermissions } = kernel.authorization ?? expect.unreachable('Expected authorization')
      const app = createHttpApp({
        version: '1.0.0', readiness: { postgres: () => true, migrations: () => true, criticalPlugins: () => true },
        security: { requests: kernel.requests, authenticate: createSessionAuthenticator({ sessions, resolvePermissions }) },
        routes: [...createScimRoleSettingsRoutes(kernel), ...createTenantMemberRoutes({ kernel }), ...createTenantRoleRoutes({ kernel }), ...createTenantWorkspaceRoutes({ kernel })],
      })
      const url = 'https://forms.example.test/api/v1/tenant/scim-role-mapping'
      const get = () => app.fetch(new Request(url, { headers: { cookie } }))
      const write = (value: object, version: string) => app.fetch(new Request(url, {
        method: 'PUT', headers: { cookie, 'if-match': version, 'x-wf-csrf': csrfToken, 'content-type': 'application/json' },
        body: JSON.stringify(value),
      }))
      expect((await get()).status).toBe(403)
      await pool.query("UPDATE core.roles SET permissions = permissions || ARRAY['tenant:manage', 'members:manage', 'roles:manage', 'workspaces:manage'] WHERE tenant_id = $1 AND id = $2", [tenantId, roleId])
      const viewer = newId('rol')
      const builder = newId('rol')
      const reviewer = newId('rol')
      await pool.query(`
        INSERT INTO core.roles (id,tenant_id,key,name,permissions,is_system) VALUES
          ($1,$5,'viewer','Viewer',ARRAY['forms:read'],true), ($2,$5,'builder','Builder',ARRAY['forms:read','forms:edit'],false),
          ($3,$5,'restricted','Restricted',ARRAY['workspace:manage'],false),
          ($4,$5,'identity-admin','Identity admin',ARRAY['tenant:manage'],false),
          ($6,$5,'reviewer','Reviewer',ARRAY['forms:read'],false)
      `, [viewer, builder, newId('rol'), newId('rol'), tenantId, reviewer])
      const group = newId('scg')
      const externalGroup = newId('scg')
      const secondGroup = newId('scg')
      const otherTenant = newId('tnt')
      await pool.query("INSERT INTO core.tenants (id,slug,name,status,plan_id) VALUES ($1,'other-directory','Other directory','active','realtime-test')", [otherTenant])
      await pool.query(`
        INSERT INTO core.scim_groups (id,tenant_id,display_name) VALUES ($1,$3,'Builders'), ($2,$4,'External'), ($5,$3,'Reviewers')
      `, [group, externalGroup, tenantId, otherTenant, secondGroup])
      const account = newId('usr')
      const membership = newId('mem')
      const directoryUser = newId('scu')
      await pool.query("INSERT INTO core.users (id,email,name) VALUES ($1,'directory@example.test','Directory member')", [account])
      await pool.query(`INSERT INTO core.memberships (id,tenant_id,user_id,role_id,status) VALUES ($1,$2,$3,$4,'active')`,
        [membership, tenantId, account, viewer])
      await pool.query(`INSERT INTO core.scim_users (id,tenant_id,user_id,user_name) VALUES ($1,$2,$3,'directory@example.test')`,
        [directoryUser, tenantId, account])
      const credentialId = newId('sct')
      const changeGroup = (operation: 'add' | 'remove', target = group) => database.withPlatform('identity', tx => changeScimGroup(tx,
        { tenantId, credentialId }, target, { members: [{ operation, ids: [directoryUser] }] }))
      const currentRole = async () => (await pool.query('SELECT role_id FROM core.memberships WHERE tenant_id = $1 AND id = $2',
        [tenantId, membership]))[0]?.role_id
      const patchResource = async (path: string, value: object) => {
        const target = new URL(path, url)
        const found = await app.fetch(new Request(target, { headers: { cookie } }))
        const etag = found.headers.get('etag') ?? expect.unreachable('Expected a resource revision')
        return app.fetch(new Request(target, {
          method: 'PATCH', headers: { cookie, 'if-match': etag, 'x-wf-csrf': csrfToken, 'content-type': 'application/json' },
          body: JSON.stringify(value),
        }))
      }
      await changeGroup('add', secondGroup)
      await changeGroup('add')
      expect(await currentRole()).toBe(viewer)
      const initial = await get()
      expect(await initial.json()).toEqual({ rules: [] })
      const initialTag = initial.headers.get('etag') ?? expect.unreachable('Expected an ETag')
      expect((await write({ rules: [] }, initialTag)).headers.get('etag')).toBe(initialTag)
      expect((await write({ rules: [{ equals: externalGroup, roleKey: 'viewer' }] }, initialTag)).status).toBe(422)
      expect((await write({ rules: [{ equals: group, roleKey: 'restricted' }] }, initialTag)).status).toBe(403)
      expect((await write({ rules: [{ equals: group, roleKey: 'identity-admin' }] }, initialTag)).status).toBe(422)

      const mapping = { rules: [{ equals: group, roleKey: 'builder', workspaceGrants: [{ workspaceId, permissions: ['forms:edit'] }] },
        { equals: secondGroup, roleKey: 'reviewer' }] }
      const accepted = await write(mapping, initialTag)
      expect(accepted.status, await accepted.clone().text()).toBe(200)
      expect(await accepted.json()).toEqual(mapping)
      const currentTag = accepted.headers.get('etag') ?? expect.unreachable('Expected a new ETag')
      expect(currentTag).not.toBe(initialTag)
      expect((await write(mapping, currentTag)).headers.get('etag')).toBe(currentTag)
      expect((await write({ rules: [] }, initialTag)).status).toBe(409)
      await pool.query("UPDATE core.scim_groups SET display_name = 'Renamed' WHERE tenant_id = $1 AND id = $2", [tenantId, group])
      expect(await (await get()).json()).toEqual(mapping)
      const directs = '/api/v1/workspaces/' + workspaceId + '/grants'
      const [managed] = await pool.query(`SELECT id FROM core.workspace_grants WHERE tenant_id = $1 AND principal_id = $2
        AND scim_managed AND revoked_at IS NULL`, [tenantId, account])
      const managedId = typeof managed?.id === 'string' ? managed.id : expect.unreachable('Expected a directory workspace grant')
      expect((await app.fetch(new Request(new URL(directs + '/' + managedId, url), { headers: { cookie } }))).status).toBe(404)
      const direct = await app.fetch(new Request(new URL(directs, url), {
        method: 'POST', headers: { cookie, 'x-wf-csrf': csrfToken, 'content-type': 'application/json' },
        body: JSON.stringify({ principalType: 'user', principalId: account, permissions: ['forms:read'] }),
      }))
      expect(direct.status, await direct.clone().text()).toBe(201)
      const workspacePermissions = async () => [...(await resolvePermissions(account, tenantId))?.workspaces.get(workspaceId) ?? []].sort()
      expect(await workspacePermissions()).toEqual(['forms:edit', 'forms:read'])
      expect(await currentRole()).toBe(builder)
      const administrative = await patchResource('/api/v1/roles/' + builder, { permissions: ['forms:read', 'members:manage'] })
      expect(administrative.status).toBe(409)
      await changeGroup('remove')
      expect(await currentRole()).toBe(reviewer)
      expect(await workspacePermissions()).toEqual(['forms:read'])
      await changeGroup('remove', secondGroup)
      expect(await currentRole()).toBe(viewer)
      await changeGroup('add')
      expect(await currentRole()).toBe(builder)
      expect(await workspacePermissions()).toEqual(['forms:edit', 'forms:read'])
      const manual = await patchResource('/api/v1/members/' + membership, { roleId: viewer })
      expect(manual.status, await manual.clone().text()).toBe(200)
      await changeGroup('remove')
      await changeGroup('add')
      expect(await currentRole()).toBe(viewer)
      expect(await workspacePermissions()).toEqual(['forms:read'])
      const audit = await pool.query("SELECT action, data FROM core.audit_log WHERE tenant_id = $1 AND action = 'scim.role_mapping_updated'", [tenantId])
      expect(audit).toEqual([{ action: 'scim.role_mapping_updated', data: { ruleCount: 2 } }])
    } finally { await kernel.stop() }
  })
})

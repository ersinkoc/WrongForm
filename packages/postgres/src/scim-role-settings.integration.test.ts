import { createIdentitySessions, createWrongformKernel, newId, runCoreMigrations } from '@wrongform/kernel'
import { createHttpApp, createScimRoleSettingsRoutes, createSessionAuthenticator } from '@wrongform/server'
import { expect, test } from 'vitest'
import { seedRealtimeForm } from './draft-realtime-test-fixture.js'
import { withTestDatabase } from './test-database.js'

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')('saves only delegated directory group roles with a current organization revision', async () => {
  await withTestDatabase(async ({ pool }) => {
    await runCoreMigrations(pool)
    const masterKey = Buffer.alloc(32, 54)
    const { database, tenantId, cookie, csrfToken, roleId } = await seedRealtimeForm(pool, masterKey)
    const sessions = createIdentitySessions(database, { masterKey })
    const kernel = await createWrongformKernel({ directory: process.cwd(), database, plugins: [], hookLogger: { warn() {}, error() {} } })
    try {
      const { resolvePermissions } = kernel.authorization ?? expect.unreachable('Expected authorization')
      const app = createHttpApp({
        version: '1.0.0', readiness: { postgres: () => true, migrations: () => true, criticalPlugins: () => true },
        security: { requests: kernel.requests, authenticate: createSessionAuthenticator({ sessions, resolvePermissions }) },
        routes: createScimRoleSettingsRoutes(kernel),
      })
      const url = 'https://forms.example.test/api/v1/tenant/scim-role-mapping'
      const get = () => app.fetch(new Request(url, { headers: { cookie } }))
      const write = (value: object, version: string) => app.fetch(new Request(url, {
        method: 'PUT', headers: { cookie, 'if-match': version, 'x-wf-csrf': csrfToken, 'content-type': 'application/json' },
        body: JSON.stringify(value),
      }))
      expect((await get()).status).toBe(403)
      await pool.query("UPDATE core.roles SET permissions = array_append(permissions, 'tenant:manage') WHERE tenant_id = $1 AND id = $2", [tenantId, roleId])
      await pool.query(`
        INSERT INTO core.roles (id,tenant_id,key,name,permissions) VALUES
          ($1,$5,'viewer','Viewer',ARRAY['forms:read']), ($2,$5,'builder','Builder',ARRAY['forms:read','forms:edit']),
          ($3,$5,'restricted','Restricted',ARRAY['workspace:manage']), ($4,$5,'identity-admin','Identity admin',ARRAY['tenant:manage'])
      `, [newId('rol'), newId('rol'), newId('rol'), newId('rol'), tenantId])
      const group = newId('scg')
      const externalGroup = newId('scg')
      const otherTenant = newId('tnt')
      await pool.query("INSERT INTO core.tenants (id,slug,name,status,plan_id) VALUES ($1,'other-directory','Other directory','active','realtime-test')", [otherTenant])
      await pool.query(`
        INSERT INTO core.scim_groups (id,tenant_id,display_name) VALUES ($1,$3,'Builders'), ($2,$4,'External')
      `, [group, externalGroup, tenantId, otherTenant])
      const initial = await get()
      expect(await initial.json()).toEqual({ rules: [] })
      const initialTag = initial.headers.get('etag') ?? expect.unreachable('Expected an ETag')
      expect((await write({ rules: [] }, initialTag)).headers.get('etag')).toBe(initialTag)
      expect((await write({ rules: [{ equals: externalGroup, roleKey: 'viewer' }] }, initialTag)).status).toBe(422)
      expect((await write({ rules: [{ equals: group, roleKey: 'restricted' }] }, initialTag)).status).toBe(403)
      expect((await write({ rules: [{ equals: group, roleKey: 'identity-admin' }] }, initialTag)).status).toBe(422)

      const mapping = { rules: [{ equals: group, roleKey: 'builder' }] }
      const accepted = await write(mapping, initialTag)
      expect(accepted.status, await accepted.clone().text()).toBe(200)
      expect(await accepted.json()).toEqual(mapping)
      const currentTag = accepted.headers.get('etag') ?? expect.unreachable('Expected a new ETag')
      expect(currentTag).not.toBe(initialTag)
      expect((await write(mapping, currentTag)).headers.get('etag')).toBe(currentTag)
      expect((await write({ rules: [] }, initialTag)).status).toBe(409)
      await pool.query("UPDATE core.scim_groups SET display_name = 'Renamed' WHERE tenant_id = $1 AND id = $2", [tenantId, group])
      expect(await (await get()).json()).toEqual(mapping)
      const audit = await pool.query("SELECT action, data FROM core.audit_log WHERE tenant_id = $1 AND action = 'scim.role_mapping_updated'", [tenantId])
      expect(audit).toEqual([{ action: 'scim.role_mapping_updated', data: { ruleCount: 1 } }])
    } finally { await kernel.stop() }
  })
})

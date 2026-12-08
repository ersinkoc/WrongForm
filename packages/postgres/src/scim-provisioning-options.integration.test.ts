import { createIdentitySessions, createWrongformKernel, newId, runCoreMigrations } from '@wrongform/kernel'
import { createHttpApp, createScimProvisioningOptionsRoutes, createSessionAuthenticator } from '@wrongform/server'
import { v } from '@oxog/vld'
import { expect, test } from 'vitest'
import { seedRealtimeForm } from './draft-realtime-test-fixture.js'
import { withTestDatabase } from './test-database.js'

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')('shows only active local directory groups and eligible role options to a manager', async () => {
  await withTestDatabase(async ({ pool }) => {
    await runCoreMigrations(pool)
    const masterKey = Buffer.alloc(32, 54)
    const { database, tenantId, cookie, roleId } = await seedRealtimeForm(pool, masterKey)
    const kernel = await createWrongformKernel({ directory: process.cwd(), database, plugins: [], hookLogger: { warn() {}, error() {} } })
    try {
      const sessions = createIdentitySessions(database, { masterKey })
      const { resolvePermissions } = kernel.authorization ?? expect.unreachable('Expected authorization')
      const app = createHttpApp({
        version: '1.0.0', readiness: { postgres: () => true, migrations: () => true, criticalPlugins: () => true },
        security: { requests: kernel.requests, authenticate: createSessionAuthenticator({ sessions, resolvePermissions }) },
        routes: createScimProvisioningOptionsRoutes(kernel),
      })
      const base = 'https://forms.example.test/api/v1/tenant/'
      const fetch = (path: string, authenticated = true) => app.fetch(new Request(base + path, { headers: authenticated ? { cookie } : {} }))
      expect((await fetch('scim-groups', false)).status).toBe(401)
      expect((await fetch('scim-groups')).status).toBe(403)
      await pool.query("UPDATE core.roles SET permissions = array_append(permissions, 'tenant:manage') WHERE tenant_id = $1 AND id = $2",
        [tenantId, roleId])
      const [editorGroup, reviewGroup, retired, foreignGroup] = [newId('scg'), newId('scg'), newId('scg'), newId('scg')]
      const foreign = newId('tnt')
      await pool.query("INSERT INTO core.tenants (id,slug,name,status,plan_id) VALUES ($1,'other-directory','Other directory','active','realtime-test')", [foreign])
      await pool.query(`
        INSERT INTO core.scim_groups (id,tenant_id,display_name,deleted_at) VALUES
          ($1,$5,'Editors',NULL), ($2,$5,'Reviewers',NULL), ($3,$5,'Retired',statement_timestamp()), ($4,$6,'Foreign',NULL)
      `, [editorGroup, reviewGroup, retired, foreignGroup, tenantId, foreign])
      const record = v.strictObject({ items: v.array(v.strictObject({ id: v.string(), displayName: v.string() })), nextCursor: v.string().nullable() })
      const first = record.parse(await (await fetch('scim-groups?limit=1')).json())
      const next = first.nextCursor ?? expect.unreachable('Expected a cursor')
      const second = record.parse(await (await fetch('scim-groups?limit=1&cursor=' + next)).json())
      expect([...first.items, ...second.items].map(group => group.id).sort()).toEqual([editorGroup, reviewGroup].sort())
      const search = await fetch('scim-groups?q=EDITOR')
      expect(await search.json()).toEqual({ items: [{ id: editorGroup, displayName: 'Editors' }], nextCursor: null })
      expect(await (await fetch('scim-groups/' + editorGroup)).json()).toEqual({ id: editorGroup, displayName: 'Editors' })
      expect((await fetch('scim-groups/' + retired)).status).toBe(404)
      expect((await fetch('scim-groups/' + foreignGroup)).status).toBe(404)
      const viewer = newId('rol')
      await pool.query(`
        INSERT INTO core.roles (id,tenant_id,key,name,permissions) VALUES
          ($1,$4,'viewer','Viewer',ARRAY['forms:read']), ($2,$4,'publisher','Publisher',ARRAY['forms:publish']),
          ($3,$4,'owner','Owner',ARRAY['forms:read'])
      `, [viewer, newId('rol'), newId('rol'), tenantId])
      expect(await (await fetch('scim-role-options')).json()).toEqual({ items: [{ id: viewer, key: 'viewer', name: 'Viewer' }], nextCursor: null })
    } finally { await kernel.stop() }
  })
})

import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createIdentitySessions, newId, runCoreMigrations, systemRolePermissions } from '@wrongform/kernel'
import { sessionCookies, startConfiguredServer } from '@wrongform/server'
import { expect, test } from 'vitest'
import { seedRealtimeFormRows } from './draft-realtime-test-fixture.js'
import { identityDatabase } from './identity-test-fixture.js'
import { PostgresJobQueue, postgresOutboxSubscriber } from './pg-boss.js'
import { withTestDatabase } from './test-database.js'

const analytics = { id: 'analytics', package: '@wrongform/plugin-analytics', version: '0.1.0', trust: 'core' } as const
const admin = { id: 'example-admin-page', package: '@wrongform/plugin-example-admin-page', version: '0.1.0', trust: 'platform' } as const
const widget = { id: 'example-dashboard-widget', package: '@wrongform/plugin-example-dashboard-widget', version: '0.1.0', trust: 'platform' } as const
const plugins = [analytics, admin, widget]
const adminPath = '/api/v1/admin-pages'
const widgetPath = '/api/v1/dashboards/widget-types'

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')('enforces extension catalog permissions for every default role in two organizations', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'wrongform-extension-catalogs-'))
  try {
    await mkdir(join(directory, 'node_modules', '@wrongform'), { recursive: true })
    await Promise.all(plugins.map(({ id, package: name }) => {
      const folder = id.startsWith('example-') ? 'examples/' + id.slice('example-'.length) : id
      return symlink(fileURLToPath(new URL(`../../../plugins/${folder}/`, import.meta.url)), join(directory, 'node_modules', name), 'junction')
    }))
    const lock = Object.fromEntries(plugins.map(({ id, ...entry }) => [id, { ...entry, permissions: [] }]))
    await writeFile(join(directory, 'wrongform.plugins.lock.json'), JSON.stringify({ version: 1, plugins: lock }))
    await withTestDatabase(async ({ pool, url }) => {
      await runCoreMigrations(pool)
      const { tenantId, roleId, userId, formId } = await seedRealtimeFormRows(pool)
      const otherTenant = newId('tnt')
      await pool.query("INSERT INTO core.tenants (id,slug,name,status,plan_id) VALUES ($1,'other-catalog','Other','active','realtime-test')", [otherTenant])
      await pool.query("UPDATE core.roles SET key='fixture', permissions=ARRAY['forms:edit','analytics:manage'] WHERE tenant_id=$1 AND id=$2",
        [tenantId, roleId])
      const masterKey = Buffer.alloc(32, 54)
      const database = identityDatabase(pool, ['migrations', 'outbox', 'jobs', 'tenancy', 'plugins'])
      const queue = new PostgresJobQueue(url, () => {})
      const server = await startConfiguredServer({
        directory, database, installationPool: pool, queue, subscribe: postgresOutboxSubscriber(url),
        closeInfrastructure: () => queue.close(), hookLogger: { warn() {}, error() {} },
        corePackages: new Map([[analytics.id, analytics.package]]),
        config: { publicUrl: 'http://127.0.0.1', mode: 'api', database: { url }, storage: { default: 'local' },
          masterKey: masterKey.toString('base64'), plugins },
        http: { hostname: '127.0.0.1', port: 0,
          adminDirectory: fileURLToPath(new URL('../../../apps/admin/dist/', import.meta.url)),
          browserDirectory: fileURLToPath(new URL('../../../apps/server/dist/browser-assets/', import.meta.url)) },
      })
      try {
        const { port } = server.address ?? expect.unreachable('Expected the HTTP listener')
        const origin = 'http://127.0.0.1:' + port
        const sessions = createIdentitySessions(database, { masterKey })
        const memberCookie = async (tenant: string, user: string) => {
          const session = await sessions.issue(user, { mfaSatisfied: false })
          await sessions.switchTenant(session, tenant)
          return sessionCookies(session).map(value => value.split(';', 1)[0]).join('; ')
        }
        const cookie = await memberCookie(tenantId, userId)
        const get = (path: string, session?: string) => fetch(origin + path, { headers: session ? { cookie: session } : {} })

        await pool.query(`
          INSERT INTO core.tenant_plugins (tenant_id,plugin_id,enabled)
          SELECT $1,id,true FROM unnest($2::text[]) AS enabled(id)
        `, [tenantId, plugins.map(entry => entry.id)])

        expect((await get(adminPath)).status).toBe(401)
        expect((await get(widgetPath)).status).toBe(401)
        for (const organization of [tenantId, otherTenant]) {
          for (const [role, permissions] of Object.entries(systemRolePermissions)) {
            const member = newId('usr')
            const defaultRole = newId('rol')
            await pool.query('INSERT INTO core.users (id,name,email) VALUES ($1,$2,$3)', [member, role, member + '@example.test'])
            await pool.query('INSERT INTO core.roles (id,tenant_id,key,name,permissions,is_system) VALUES ($1,$2,$3,$3,$4,true)',
              [defaultRole, organization, role, permissions])
            await pool.query("INSERT INTO core.memberships (id,tenant_id,user_id,role_id,status) VALUES ($1,$2,$3,$4,'active')",
              [newId('mem'), organization, member, defaultRole])
            const current = await memberCookie(organization, member)
            const label = `${role} in ${organization === tenantId ? 'enabled' : 'disabled'} organization`
            const [pages, widgets] = await Promise.all([get(adminPath, current), get(widgetPath, current)])
            expect(pages.status, label).toBe(200)
            const catalog: unknown = await pages.json()
            if (organization === tenantId && ['owner', 'admin', 'editor'].includes(role)) {
              expect(catalog, label).toMatchObject({ tenantId, pages: [{ pluginId: admin.id, id: 'form-checklist' }] })
            } else {
              expect(catalog, label).toEqual({ tenantId: organization, pages: [] })
            }
            if (role === 'owner' || role === 'admin') {
              expect(widgets.status, label).toBe(200)
              const types: unknown = await widgets.json()
              if (organization === tenantId) expect(types, label).toMatchObject([{ pluginId: widget.id, type: widget.id + '/team-note' }])
              else expect(types, label).toEqual([])
            } else {
              expect(widgets.status, label).toBe(403)
            }
          }
        }
        expect((await get(widgetPath, cookie)).status).toBe(200)
        await pool.query(`
          INSERT INTO core.workspace_grants (id,tenant_id,workspace_id,principal_type,principal_id,permissions)
          SELECT $3,tenant_id,workspace_id,'role',$4,ARRAY['forms:edit'] FROM core.forms WHERE tenant_id=$1 AND id=$2
        `, [tenantId, formId, newId('wsg'), roleId])
        await pool.query("UPDATE core.roles SET permissions = ARRAY[]::text[] WHERE tenant_id=$1 AND id=$2", [tenantId, roleId])
        expect(await (await get(adminPath, cookie)).json()).toEqual({ tenantId, pages: [] })
        expect((await get(widgetPath, cookie)).status).toBe(403)

        await pool.query("UPDATE core.roles SET permissions = ARRAY['forms:edit','analytics:manage'] WHERE tenant_id=$1 AND id=$2", [tenantId, roleId])
        await pool.query("UPDATE core.tenant_plugins SET enabled=false WHERE tenant_id=$1 AND plugin_id = ANY($2::text[])", [tenantId, [admin.id, widget.id]])
        expect(await (await get(adminPath, cookie)).json()).toEqual({ tenantId, pages: [] })
        expect(await (await get(widgetPath, cookie)).json()).toEqual([])
      } finally { await server.stop() }
    })
  } finally { await rm(directory, { recursive: true, force: true }) }
}, 20_000)

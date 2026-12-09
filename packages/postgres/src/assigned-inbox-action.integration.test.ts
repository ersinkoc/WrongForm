import { v } from '@oxog/vld'
import { createIdentitySessions, createWrongformKernel, emptySchema, newId, runCoreMigrations } from '@wrongform/kernel'
import type { TenantContentReader } from '@wrongform/kernel'
import { createHttpApp, createInboxActionRoutes, createTenantAuthenticator } from '@wrongform/server'
import { expect, test, vi } from 'vitest'
import { seedRealtimeForm } from './draft-realtime-test-fixture.js'
import { identityDatabase } from './identity-test-fixture.js'
import { withTestDatabase } from './test-database.js'

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')('runs enabled inbox actions only with current assigned form responses', { timeout: 25_000 }, async () => {
  await withTestDatabase(async ({ pool: source }) => withTestDatabase(async ({ pool: target }) => {
    await Promise.all([runCoreMigrations(source), runCoreMigrations(target)])
    const masterKey = Buffer.alloc(32, 63)
    const { database, tenantId, formId, roleId, cookie, csrfToken } = await seedRealtimeForm(source, masterKey)
    const [original] = await source.query('SELECT workspace_id FROM core.forms WHERE tenant_id = $1 AND id = $2', [tenantId, formId])
    const workspace = v.string().parse(original?.workspace_id)
    await source.query("UPDATE core.tenants SET db_target = 'dedicated:inbox-action' WHERE id = $1", [tenantId])
    await target.query("INSERT INTO core.plans (id,name,limits) VALUES ('realtime-test','Assigned','{}')")
    await target.query("INSERT INTO core.tenants (id,slug,name,plan_id,status) VALUES ($1,'assigned','Assigned','realtime-test','active')", [tenantId])
    await target.query("INSERT INTO core.workspaces (id,tenant_id,name) VALUES ($1,$2,'Assigned')", [workspace, tenantId])
    const schema = emptySchema('en')
    const version = newId('fv')
    const active = newId('sub')
    const retained = newId('sub')
    await target.query(`INSERT INTO core.forms (id,tenant_id,workspace_id,slug,title,status,draft_schema,created_by)
      VALUES ($1,$2,$3,'assigned-form','Assigned form','published',$4,'fixture')`, [formId, tenantId, workspace, schema])
    for (const [pool, id] of [[source, retained], [target, active]] as const) {
      await pool.query(`INSERT INTO core.form_versions (id,tenant_id,form_id,version,schema,schema_hash,plugin_lock,draft_rev,published_by)
        VALUES ($1,$2,$3,1,$4,'fixture','{}',0,'fixture')`, [version, tenantId, formId, schema])
      await pool.query(`INSERT INTO core.submissions (id,tenant_id,form_id,form_version_id,number,values,meta)
        VALUES ($1,$2,$3,$4,1,'{}','{}')`, [id, tenantId, formId, version])
    }
    const plugin = 'inbox-fixture'
    await source.query("INSERT INTO core.plugin_installations (plugin_id,version,trust,manifest,status) VALUES ($1,'1.0.0','core','{}','installed')", [plugin])
    await source.query('INSERT INTO core.tenant_plugins (tenant_id,plugin_id,enabled) VALUES ($1,$2,true)', [tenantId, plugin])
    const assigned = identityDatabase(target)
    const content: Pick<TenantContentReader, 'read'> = { read: (id, _, run) => assigned.withTenant(id, run, { snapshot: true }) }
    const kernel = await createWrongformKernel({ directory: process.cwd(), database, plugins: [], hookLogger: { warn() {}, error() {} } })
    try {
      const execute = vi.fn<(ids: readonly string[], input: unknown) => Promise<{ message: { en: string } }>>(async () => {
        expect(kernel.requests.require().tenantId).toBe(tenantId)
        return { message: { en: 'Review queued' } }
      })
      kernel.registries.inboxActions.registerForReload(plugin, {
        name: 'review', label: { en: 'Queue review' }, icon: 'check', permission: 'submissions:edit', scope: 'single', execute,
      })
      const publicUrl = 'https://assigned-inbox.example.test'
      const resolvePermissions = kernel.authorization?.resolvePermissions ?? expect.unreachable('Expected authorization')
      const app = createHttpApp({ version: '1.0.0', readiness: { postgres: () => true, migrations: () => true, criticalPlugins: () => true },
        security: { requests: kernel.requests, publicUrl, authenticate: createTenantAuthenticator({
          database, sessions: createIdentitySessions(database, { masterKey }), resolvePermissions,
        }) },
        routes: createInboxActionRoutes(kernel, content),
      })
      const path = publicUrl + '/api/v1/forms/' + formId + '/inbox-actions'
      const list = () => app.fetch(new Request(path, { headers: { cookie } }))
      const perform = (id: string) => app.fetch(new Request(path + '/' + plugin + '/review', { method: 'POST',
        headers: { cookie, origin: publicUrl, 'x-wf-csrf': csrfToken, 'content-type': 'application/json' },
        body: JSON.stringify({ ids: [id], mode: 'single', params: { note: 'Review' } }),
      }))
      const setPermissions = (current: readonly string[]) => source.query('UPDATE core.roles SET permissions = $3 WHERE tenant_id = $1 AND id = $2',
        [tenantId, roleId, current])
      await setPermissions(['submissions:read'])
      expect(await (await list()).json()).toEqual({ items: [] })
      expect((await perform(active)).status).toBe(403)
      await setPermissions(['submissions:read', 'submissions:edit'])
      expect(await (await list()).json()).toMatchObject({ items: [{ pluginId: plugin, name: 'review' }] })
      expect((await perform(retained)).status).toBe(404)
      expect(await (await perform(active)).json()).toEqual({ message: { en: 'Review queued' } })
      expect(execute).toHaveBeenCalledExactlyOnceWith([active], { note: 'Review' })
      await source.query('UPDATE core.tenant_plugins SET enabled = false WHERE tenant_id = $1 AND plugin_id = $2', [tenantId, plugin])
      expect(await (await list()).json()).toEqual({ items: [] })
      expect((await perform(active)).status).toBe(404)
      expect(execute).toHaveBeenCalledTimes(1)
      await source.query('UPDATE core.workspaces SET archived_at = now() WHERE tenant_id = $1 AND id = $2', [tenantId, workspace])
      expect((await list()).status).toBe(404)
    } finally { await kernel.stop() }
  }))
})

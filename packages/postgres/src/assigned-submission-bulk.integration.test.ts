import { v } from '@oxog/vld'
import { createIdentitySessions, createWrongformKernel, emptySchema, newId, runCoreMigrations } from '@wrongform/kernel'
import type { TenantContentRouter } from '@wrongform/kernel'
import { createHttpApp, createSubmissionBulkRoute, createTenantAuthenticator } from '@wrongform/server'
import { expect, test } from 'vitest'
import { seedRealtimeForm } from './draft-realtime-test-fixture.js'
import { identityDatabase } from './identity-test-fixture.js'
import { withTestDatabase } from './test-database.js'

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')('updates only the selected assigned responses with canonical permissions and assignees', { timeout: 25_000 }, async () => {
  await withTestDatabase(async ({ pool: source }) => withTestDatabase(async ({ pool: target }) => {
    await Promise.all([runCoreMigrations(source), runCoreMigrations(target)])
    const masterKey = Buffer.alloc(32, 63)
    const { database, tenantId, formId, roleId, cookie, csrfToken } = await seedRealtimeForm(source, masterKey)
    const [original] = await source.query('SELECT created_by, workspace_id FROM core.forms WHERE tenant_id = $1 AND id = $2', [tenantId, formId])
    const { created_by: owner, workspace_id: workspace } = v.object({ created_by: v.string(), workspace_id: v.string() }).parse(original)
    await source.query("UPDATE core.tenants SET db_target = 'dedicated:bulk-fixture' WHERE id = $1", [tenantId])
    await target.query("INSERT INTO core.plans (id,name,limits) VALUES ('realtime-test','Assigned','{}')")
    await target.query("INSERT INTO core.tenants (id,slug,name,plan_id,status) VALUES ($1,'assigned','Assigned','realtime-test','active')", [tenantId])
    await target.query("INSERT INTO core.workspaces (id,tenant_id,name) VALUES ($1,$2,'Assigned')", [workspace, tenantId])
    const schema = emptySchema('en')
    const version = newId('fv')
    const first = newId('sub')
    const second = newId('sub')
    await target.query(`INSERT INTO core.forms (id,tenant_id,workspace_id,slug,title,status,draft_schema,created_by)
      VALUES ($1,$2,$3,'assigned-form','Assigned form','published',$4,$5)`, [formId, tenantId, workspace, schema, owner])
    await target.query(`INSERT INTO core.form_versions (id,tenant_id,form_id,version,schema,schema_hash,plugin_lock,draft_rev,published_by)
      VALUES ($1,$2,$3,1,$4,'fixture','{}',0,$5)`, [version, tenantId, formId, schema, owner])
    await target.query('UPDATE core.forms SET current_version_id = $3 WHERE tenant_id = $1 AND id = $2', [tenantId, formId, version])
    await target.query(`INSERT INTO core.submissions (id,tenant_id,form_id,form_version_id,number,values,meta)
      VALUES ($1,$3,$4,$5,40,'{}','{}'),($2,$3,$4,$5,80,'{}','{}')`, [first, second, tenantId, formId, version])
    const assigned = identityDatabase(target)
    const content: Pick<TenantContentRouter, 'write'> = { write: (id, _, run) => assigned.withTenant(id, run) }
    const kernel = await createWrongformKernel({ directory: process.cwd(), database, plugins: [], hookLogger: { warn() {}, error() {} } })
    try {
      const publicUrl = 'https://assigned-bulk.example.test'
      const resolvePermissions = kernel.authorization?.resolvePermissions ?? expect.unreachable('Expected authorization')
      const app = createHttpApp({ version: '1.0.0', readiness: { postgres: () => true, migrations: () => true, criticalPlugins: () => true },
        security: { requests: kernel.requests, publicUrl, authenticate: createTenantAuthenticator({
          database, sessions: createIdentitySessions(database, { masterKey }), resolvePermissions,
        }) },
        routes: [createSubmissionBulkRoute(kernel, content)],
      })
      const post = (body: object) => app.fetch(new Request(publicUrl + '/api/v1/submissions/bulk', { method: 'POST',
        headers: { cookie, origin: publicUrl, 'x-wf-csrf': csrfToken, 'content-type': 'application/json' },
        body: JSON.stringify({ formId, ...body }),
      }))
      const setPermissions = (current: readonly string[]) => source.query('UPDATE core.roles SET permissions = $3 WHERE tenant_id = $1 AND id = $2',
        [tenantId, roleId, current])
      const tag = { filter: { field: 'number', op: 'eq', value: 80 }, action: 'addTags', params: { tags: ['reviewed'] } }
      expect((await post(tag)).status).toBe(403)
      await setPermissions(['submissions:read', 'submissions:edit'])
      expect((await post({ ids: [second, newId('sub')], action: 'addTags', params: { tags: ['bad'] } })).status).toBe(404)
      expect(await (await post(tag)).json()).toEqual({ matched: 1, updated: 1 })
      expect(await (await post(tag)).json()).toEqual({ matched: 1, updated: 0 })
      const assign = { ids: [first], action: 'assign', params: { assigneeId: owner } }
      expect(await (await post(assign)).json()).toEqual({ matched: 1, updated: 1 })
      await setPermissions(['submissions:edit'])
      expect((await post({ ...assign, ids: [second] })).status).toBe(422)
      const next = schema.settings.statuses.find(status => status.key !== 'new')?.key ?? expect.unreachable('Expected a published status')
      expect(await (await post({ ids: [first], action: 'setStatus', params: { status: next } })).json()).toEqual({ matched: 1, updated: 1 })
      await source.query('UPDATE core.workspaces SET archived_at = now() WHERE tenant_id = $1 AND id = $2', [tenantId, workspace])
      expect((await post(tag)).status).toBe(404)
      expect(await target.query('SELECT status, assignee_id, tags FROM core.submissions WHERE tenant_id = $1 ORDER BY number', [tenantId]))
        .toEqual([{ status: next, assignee_id: owner, tags: [] }, { status: 'new', assignee_id: null, tags: ['reviewed'] }])
      expect(await target.query("SELECT type FROM core.outbox WHERE tenant_id = $1 AND type LIKE 'submission.%' ORDER BY type", [tenantId]))
        .toEqual(['submission.assigned', 'submission.status_changed', 'submission.tagged'].map(type => ({ type })))
      expect(await source.query('SELECT id FROM core.outbox WHERE tenant_id = $1', [tenantId])).toEqual([])
    } finally { await kernel.stop() }
  }))
})

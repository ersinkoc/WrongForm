import { v } from '@oxog/vld'
import { createIdentitySessions, createWrongformKernel, emptySchema, newId, runCoreMigrations } from '@wrongform/kernel'
import { createHttpApp, createInboxActionRoutes, createSessionAuthenticator, createSubmissionBulkRoute } from '@wrongform/server'
import { expect, test, vi } from 'vitest'
import { seedRealtimeForm } from './draft-realtime-test-fixture.js'
import { withTestDatabase } from './test-database.js'

const runInPostgres = test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')
const masterKey = Buffer.alloc(32, 215)
const user = v.object({ user_id: v.string() })

runInPostgres('applies scoped bulk metadata changes atomically and emits each timeline event once', async () => {
  await withTestDatabase(async ({ pool }) => {
    await runCoreMigrations(pool)
    const { database, tenantId, formId, roleId, cookie, csrfToken } = await seedRealtimeForm(pool, masterKey)
    const versionId = newId('fv')
    await pool.query(`
      INSERT INTO core.form_versions (id,tenant_id,form_id,version,schema,schema_hash,plugin_lock,draft_rev,published_by)
      VALUES ($1,$2,$3,1,$4::jsonb,'current','{}',0,'fixture')
    `, [versionId, tenantId, formId, emptySchema('en')])
    await pool.query("UPDATE core.forms SET current_version_id = $3, status = 'published' WHERE tenant_id = $1 AND id = $2", [tenantId, formId, versionId])
    const ids = [newId('sub'), newId('sub')]
    await pool.query(`
      INSERT INTO core.submissions (id,tenant_id,form_id,form_version_id,number,"values",meta)
      VALUES ($1,$3,$4,$5,1,'{"answer":"First"}','{}'),($2,$3,$4,$5,2,'{"answer":"Second"}','{}')
    `, [...ids, tenantId, formId, versionId])
    const [membership] = await pool.query('SELECT user_id FROM core.memberships WHERE tenant_id = $1 AND role_id = $2', [tenantId, roleId])
    const assigneeId = user.parse(membership).user_id
    const plugin = 'inbox-fixture'
    await pool.query("INSERT INTO core.plugin_installations (plugin_id, version, trust, manifest, status) VALUES ($1,'1.0.0','core','{}','installed')", [plugin])
    await pool.query('INSERT INTO core.tenant_plugins (tenant_id,plugin_id,enabled) VALUES ($1,$2,true)', [tenantId, plugin])
    const kernel = await createWrongformKernel({ directory: process.cwd(), database, plugins: [], hookLogger: { warn() {}, error() {} } })
    try {
      const { resolvePermissions } = kernel.authorization ?? expect.unreachable('Expected authorization')
      const sessions = createIdentitySessions(database, { masterKey })
      const execute = vi.fn<(ids: readonly string[], params: unknown) => Promise<{ message: { en: string } }>>(async () => {
        expect(kernel.requests.require().tenantId).toBe(tenantId)
        return { message: { en: 'Review queued' } }
      })
      kernel.registries.inboxActions.registerForReload(plugin, {
        name: 'review', label: { en: 'Queue review' }, icon: 'check', permission: 'submissions:edit', scope: 'single',
        describeParams: () => ({ type: 'object' }), execute,
      })
      const app = createHttpApp({
        version: '1.0.0', readiness: { postgres: () => true, migrations: () => true, criticalPlugins: () => true },
        security: { requests: kernel.requests, authenticate: createSessionAuthenticator({ sessions, resolvePermissions }) },
        routes: [createSubmissionBulkRoute(kernel), ...createInboxActionRoutes(kernel)],
      })
      const send = (input: object) => app.fetch(new Request('https://forms.example.test/api/v1/submissions/bulk', {
        method: 'POST', headers: { cookie, 'x-wf-csrf': csrfToken, 'content-type': 'application/json' },
        body: JSON.stringify({ formId, ...input }),
      }))
      const actionPath = `https://forms.example.test/api/v1/forms/${formId}/inbox-actions`
      const listActions = () => app.fetch(new Request(actionPath, { headers: { cookie } }))
      const perform = (selection: readonly string[]) => app.fetch(new Request(actionPath + '/' + plugin + '/review', {
        method: 'POST', headers: { cookie, 'x-wf-csrf': csrfToken, 'content-type': 'application/json' },
        body: JSON.stringify({ ids: selection, mode: 'single', params: { note: 'Review' } }),
      }))
      const status = { ids, action: 'setStatus', params: { status: 'in_review' } }
      expect((await send(status)).status).toBe(403)
      await pool.query("UPDATE core.roles SET permissions = ARRAY['submissions:read'] WHERE tenant_id = $1 AND id = $2", [tenantId, roleId])
      expect(await (await listActions()).json()).toEqual({ items: [] })
      expect((await perform(ids.slice(0, 1))).status).toBe(403)
      await pool.query("UPDATE core.roles SET permissions = ARRAY['submissions:read','submissions:edit'] WHERE tenant_id = $1 AND id = $2", [tenantId, roleId])
      expect((await send({ ...status, ids: [ids[0], newId('sub')] })).status).toBe(404)
      expect(await pool.query('SELECT DISTINCT status FROM core.submissions WHERE tenant_id = $1', [tenantId])).toEqual([{ status: 'new' }])
      expect((await send({ ...status, params: { status: 'unavailable' } })).status).toBe(422)

      const updated = await send(status)
      expect(updated.status).toBe(200)
      expect(await updated.json()).toEqual({ matched: 2, updated: 2 })
      expect(await (await send(status)).json()).toEqual({ matched: 2, updated: 0 })
      const filter = { field: 'status', op: 'eq', value: 'in_review' }
      expect(await (await send({ filter, action: 'addTags', params: { tags: ['Urgent'] } })).json()).toEqual({ matched: 2, updated: 2 })
      expect(await (await send({ ids: [ids[0]], action: 'assign', params: { assigneeId } })).json()).toEqual({ matched: 1, updated: 1 })
      expect(await (await send({ ids: [ids[0]], action: 'removeTags', params: { tags: ['Urgent'] } })).json()).toEqual({ matched: 1, updated: 1 })
      const stored = await pool.query('SELECT status, tags, assignee_id, "values" FROM core.submissions WHERE tenant_id = $1 ORDER BY number', [tenantId])
      expect(stored).toEqual([
        { status: 'in_review', tags: [], assignee_id: assigneeId, values: { answer: 'First' } },
        { status: 'in_review', tags: ['Urgent'], assignee_id: null, values: { answer: 'Second' } },
      ])
      const latestId = ids.toSorted().at(-1) ?? expect.unreachable('Expected a response')
      const full = Array.from({ length: 32 }, (_, index) => 'Existing ' + index)
      await pool.query('UPDATE core.submissions SET tags = $3::text[] WHERE tenant_id = $1 AND id = $2', [tenantId, latestId, full])
      expect((await send({ ids, action: 'addTags', params: { tags: ['Would overflow'] } })).status).toBe(422)
      expect(await pool.query("SELECT id FROM core.submissions WHERE tenant_id = $1 AND 'Would overflow' = ANY(tags)", [tenantId])).toEqual([])
      expect((await send({ ids, action: 'assign', params: { assigneeId: newId('usr') } })).status).toBe(422)
      const timeline = await pool.query('SELECT type, count(*)::int AS count FROM core.submission_events WHERE tenant_id = $1 GROUP BY type ORDER BY type', [tenantId])
      expect(timeline).toEqual([{ type: 'assigned', count: 1 }, { type: 'status_changed', count: 2 }, { type: 'tagged', count: 3 }])
      const outbox = await pool.query("SELECT count(*)::int AS count FROM core.outbox WHERE tenant_id = $1 AND type LIKE 'submission.%'", [tenantId])
      expect(outbox).toEqual([{ count: 6 }])
      expect(await (await listActions()).json()).toEqual({ items: [
        { pluginId: plugin, name: 'review', label: { en: 'Queue review' }, icon: 'check', scope: 'single', paramsSchema: { type: 'object' } },
      ] })
      expect((await perform(ids)).status).toBe(422)
      expect((await perform([newId('sub')])).status).toBe(404)
      expect(await (await perform(ids.slice(0, 1))).json()).toEqual({ message: { en: 'Review queued' } })
      expect(execute).toHaveBeenCalledExactlyOnceWith(ids.slice(0, 1), { note: 'Review' })
      await pool.query('UPDATE core.tenant_plugins SET enabled = false WHERE tenant_id = $1 AND plugin_id = $2', [tenantId, plugin])
      expect(await (await listActions()).json()).toEqual({ items: [] })
      expect((await perform(ids.slice(0, 1))).status).toBe(404)

    } finally { await kernel.stop() }
  })
}, 20_000)

import { v } from '@oxog/vld'
import { createIdentitySessions, createWrongformKernel, emptySchema, newId, runCoreMigrations } from '@wrongform/kernel'
import { createHttpApp, createInboxActionRoutes, createSessionAuthenticator, createSubmissionAssigneesRoute, createSubmissionBulkRoute, createSubmissionDetailRoute, createSubmissionMetadataRoute, createSubmissionNoteMentionsRoute, createSubmissionNoteRoute, createWorkflowNotificationRoutes, sessionCookies } from '@wrongform/server'
import { expect, test, vi } from 'vitest'
import { seedRealtimeForm } from './draft-realtime-test-fixture.js'
import { withTestDatabase } from './test-database.js'

const runInPostgres = test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')
const masterKey = Buffer.alloc(32, 215)
const user = v.object({ user_id: v.string() })
const assigneesPage = v.strictObject({
  items: v.array(v.strictObject({ id: v.string(), name: v.string() })), nextCursor: v.string().nullable(),
})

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
    const ids = [newId('sub'), newId('sub')] as const
    await pool.query(`
      INSERT INTO core.submissions (id,tenant_id,form_id,form_version_id,number,"values",meta)
      VALUES ($1,$3,$4,$5,1,'{"answer":"First"}','{}'),($2,$3,$4,$5,2,'{"answer":"Second"}','{}')
    `, [...ids, tenantId, formId, versionId])
    const [membership] = await pool.query('SELECT user_id FROM core.memberships WHERE tenant_id = $1 AND role_id = $2', [tenantId, roleId])
    const assigneeId = user.parse(membership).user_id
    const root = v.object({ id: v.string() }).parse((await pool.query('SELECT id FROM core.workspaces WHERE tenant_id = $1', [tenantId]))[0]).id
    const child = newId('ws')
    const sibling = newId('ws')
    await pool.query(`
      INSERT INTO core.workspaces (id, tenant_id, parent_id, name) VALUES ($1,$3,$4,'Intake'), ($2,$3,NULL,'Support')
    `, [child, sibling, tenantId, root])
    await pool.query('UPDATE core.forms SET workspace_id = $3 WHERE tenant_id = $1 AND id = $2', [tenantId, formId, child])
    const scopedRole = newId('rol')
    await pool.query("INSERT INTO core.roles (id,tenant_id,key,name,permissions) VALUES ($1,$2,'scoped','Scoped', '{}')", [scopedRole, tenantId])
    const ada = newId('usr')
    const beren = newId('usr')
    const cecil = newId('usr')
    for (const [memberId, name, workspace, userStatus] of [
      [ada, 'Ada Review', root, 'active'],
      [beren, 'Beren Review', sibling, 'active'],
      [cecil, 'Cecil Review', root, 'disabled'],
    ] as const) {
      await pool.query("INSERT INTO core.users (id,email,name,status) VALUES ($1,$2,$3,$4)", [memberId, `${memberId}@example.test`, name, userStatus])
      await pool.query("INSERT INTO core.memberships (id,tenant_id,user_id,role_id,status) VALUES ($1,$2,$3,$4,'active')", [newId('mem'), tenantId, memberId, scopedRole])
      await pool.query(`
        INSERT INTO core.workspace_grants (id,tenant_id,workspace_id,principal_type,principal_id,permissions)
        VALUES ($1,$2,$3,'user',$4, ARRAY['submissions:read'])
      `, [newId('grt'), tenantId, workspace, memberId])
    }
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
        routes: [createSubmissionBulkRoute(kernel), createSubmissionAssigneesRoute(kernel), createSubmissionDetailRoute(kernel),
          createSubmissionMetadataRoute(kernel), createSubmissionNoteRoute(kernel), createSubmissionNoteMentionsRoute(kernel),
          ...createWorkflowNotificationRoutes(kernel), ...createInboxActionRoutes(kernel)],
      })
      const send = (input: object) => app.fetch(new Request('https://forms.example.test/api/v1/submissions/bulk', {
        method: 'POST', headers: { cookie, 'x-wf-csrf': csrfToken, 'content-type': 'application/json' },
        body: JSON.stringify({ formId, ...input }),
      }))
      const actionPath = `https://forms.example.test/api/v1/forms/${formId}/inbox-actions`
      const listActions = () => app.fetch(new Request(actionPath, { headers: { cookie } }))
      const listAssignees = (query: string) => app.fetch(new Request(
        `https://forms.example.test/api/v1/forms/${formId}/submissions/assignees${query}`, { headers: { cookie } },
      ))
      const perform = (selection: readonly string[]) => app.fetch(new Request(actionPath + '/' + plugin + '/review', {
        method: 'POST', headers: { cookie, 'x-wf-csrf': csrfToken, 'content-type': 'application/json' },
        body: JSON.stringify({ ids: selection, mode: 'single', params: { note: 'Review' } }),
      }))
      const status = { ids, action: 'setStatus', params: { status: 'in_review' } }
      expect((await send(status)).status).toBe(403)
      await pool.query("UPDATE core.roles SET permissions = ARRAY['submissions:read'] WHERE tenant_id = $1 AND id = $2", [tenantId, roleId])
      expect(await (await listActions()).json()).toEqual({ items: [] })
      expect((await perform(ids.slice(0, 1))).status).toBe(403)
      expect((await listAssignees('?q=review')).status).toBe(403)
      await pool.query("UPDATE core.roles SET permissions = ARRAY['submissions:read','submissions:edit'] WHERE tenant_id = $1 AND id = $2", [tenantId, roleId])
      expect(await (await listAssignees('?q=REVIEW')).json()).toEqual({ items: [{ id: ada, name: 'Ada Review' }], nextCursor: null })
      const first = assigneesPage.parse(await (await listAssignees('?limit=1')).json())
      expect(first.items).toHaveLength(1)
      const cursor = first.nextCursor ?? expect.unreachable('Expected an assignee cursor')
      expect((await listAssignees(`?q=review&cursor=${cursor}`)).status).toBe(422)
      const second = assigneesPage.parse(await (await listAssignees(`?limit=1&cursor=${cursor}`)).json())
      expect(second.nextCursor).toBeNull()
      expect([...first.items, ...second.items]).toEqual(expect.arrayContaining([{ id: ada, name: 'Ada Review' }, { id: assigneeId, name: 'Editor' }]))
      for (const memberId of [beren, cecil]) {
        expect((await send({ ids, action: 'assign', params: { assigneeId: memberId } })).status).toBe(422)
      }
      expect((await send({ ...status, ids: [ids[0], newId('sub')] })).status).toBe(404)
      expect(await pool.query('SELECT DISTINCT status FROM core.submissions WHERE tenant_id = $1', [tenantId])).toEqual([{ status: 'new' }])
      expect((await send({ ...status, params: { status: 'unavailable' } })).status).toBe(422)

      const updated = await send(status)
      expect(updated.status).toBe(200)
      expect(await updated.json()).toEqual({ matched: 2, updated: 2 })
      expect(await (await send(status)).json()).toEqual({ matched: 2, updated: 0 })
      const filter = { field: 'status', op: 'eq', value: 'in_review' }
      expect(await (await send({ filter, action: 'addTags', params: { tags: ['Urgent'] } })).json()).toEqual({ matched: 2, updated: 2 })
      expect(await (await send({ ids: [ids[0]], action: 'assign', params: { assigneeId: ada } })).json()).toEqual({ matched: 1, updated: 1 })
      expect(await (await send({ ids: [ids[0]], action: 'removeTags', params: { tags: ['Urgent'] } })).json()).toEqual({ matched: 1, updated: 1 })
      const stored = await pool.query('SELECT status, tags, assignee_id, "values" FROM core.submissions WHERE tenant_id = $1 ORDER BY number', [tenantId])
      expect(stored).toEqual([
        { status: 'in_review', tags: [], assignee_id: ada, values: { answer: 'First' } },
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

      const item = `https://forms.example.test/api/v1/submissions/${ids[0]}`
      const details = () => app.fetch(new Request(item, { headers: { cookie } }))
      function patch(body: object, tag: string, session = { cookie, csrfToken }) {
        return app.fetch(new Request(item, { method: 'PATCH', headers: { 'content-type': 'application/json', 'if-match': tag,
          cookie: session.cookie, 'x-wf-csrf': session.csrfToken }, body: JSON.stringify(body) }))
      }
      const originalTag = (await details()).headers.get('etag') ?? expect.unreachable('Expected a response revision')
      expect((await patch({ tags: ['Review', 'Review'] }, originalTag)).status).toBe(422)
      expect((await patch({ status: 'new', tags: ['Review'], assigneeId: beren }, originalTag)).status).toBe(422)
      expect((await details()).headers.get('etag')).toBe(originalTag)
      const updatedMetadata = { status: 'new', assigneeId: null, tags: ['Review'] }
      const saved = await patch(updatedMetadata, originalTag)
      expect(saved.status).toBe(200)
      expect(await saved.json()).toMatchObject({ id: ids[0], ...updatedMetadata, updatedAt: expect.any(String) })
      const savedTag = saved.headers.get('etag') ?? expect.unreachable('Expected an updated response revision')
      expect(savedTag).not.toBe(originalTag)
      expect((await patch({ tags: ['Stale'] }, originalTag)).status).toBe(409)
      expect((await patch(updatedMetadata, savedTag)).headers.get('etag')).toBe(savedTag)
      const detail = await details()
      expect(detail.headers.get('etag')).toBe(savedTag)
      expect(await detail.json()).toMatchObject({ ...updatedMetadata, values: { answer: 'First' }, events: expect.arrayContaining([
        expect.objectContaining({ type: 'status_changed', data: { from: 'in_review', to: 'new' } }),
        expect.objectContaining({ type: 'assigned', data: { assigneeId: null } }),
        expect.objectContaining({ type: 'tagged', data: expect.objectContaining({ added: ['Review'] }) }),
      ]) })
      await pool.query(`UPDATE core.workspace_grants SET permissions = ARRAY['submissions:read','submissions:edit']
        WHERE tenant_id = $1 AND workspace_id = $2 AND principal_id = $3`, [tenantId, sibling, beren])
      const other = await sessions.issue(beren, { mfaSatisfied: false })
      await sessions.switchTenant(other, tenantId)
      const scoped = { cookie: sessionCookies(other).map(value => value.split(';', 1)[0]).join('; '), csrfToken: other.csrfToken }
      expect((await patch({ tags: ['Unrelated'] }, savedTag, scoped)).status).toBe(404)
      const competing = await Promise.all([patch({ tags: ['First editor'] }, savedTag), patch({ tags: ['Second editor'] }, savedTag)])
      expect(competing.map(response => response.status).sort()).toEqual([200, 409])
      expect(await pool.query("SELECT count(*)::int AS count FROM core.outbox WHERE tenant_id = $1 AND type LIKE 'submission.%'", [tenantId]))
        .toEqual([{ count: 10 }])
      const beforeValueUpdate = await details()
      const valueRevision = beforeValueUpdate.headers.get('etag') ?? expect.unreachable('Expected revision before value update')
      const snapshot = v.object({ updatedAt: v.string() })
      const { updatedAt } = snapshot.parse(await beforeValueUpdate.json())
      await pool.query(`UPDATE core.submissions SET "values" = '{"answer":"New value"}' WHERE tenant_id = $1 AND id = $2`, [tenantId, ids[0]])
      const afterValueUpdate = await details()
      expect(afterValueUpdate.headers.get('etag')).not.toBe(valueRevision)
      expect(await afterValueUpdate.json()).toMatchObject({ updatedAt, values: { answer: 'New value' } })
      expect((await patch({ tags: ['Old form data'] }, valueRevision)).status).toBe(409)

      const notes = item + '/notes'
      function addNote(text: string, key: string, session = { cookie, csrfToken }) {
        return app.fetch(new Request(notes, { method: 'POST', headers: { 'content-type': 'application/json', 'idempotency-key': key,
          cookie: session.cookie, 'x-wf-csrf': session.csrfToken }, body: JSON.stringify({ text }) }))
      }
      expect((await addNote('Confidential review detail', 'first-note')).status).toBe(403)
      await pool.query(`UPDATE core.roles SET permissions = array_append(permissions, 'submissions:comment') WHERE tenant_id = $1 AND id = $2`, [tenantId, roleId])
      await pool.query(`UPDATE core.workspace_grants SET permissions = array_append(permissions, 'submissions:comment')
        WHERE tenant_id = $1 AND workspace_id = $2 AND principal_id = $3`, [tenantId, sibling, beren])
      const peer = await sessions.issue(beren, { mfaSatisfied: false })
      await sessions.switchTenant(peer, tenantId)
      const otherWorkspace = { cookie: sessionCookies(peer).map(value => value.split(';', 1)[0]).join('; '), csrfToken: peer.csrfToken }
      expect((await addNote('Not this workspace', 'wrong-workspace-note', otherWorkspace)).status).toBe(404)
      expect((await addNote('   ', 'blank-note')).status).toBe(422)
      const tagBeforeNote = (await details()).headers.get('etag')
      const [firstNote, sameNote] = await Promise.all([
        addNote('  Confidential review detail  ', 'first-note'), addNote('Confidential review detail', 'first-note'),
      ])
      expect([firstNote.status, sameNote.status]).toEqual([201, 201])
      const receipt = v.strictObject({ id: v.string(), createdAt: v.string() }).parse(await firstNote.json())
      expect(await sameNote.json()).toEqual(receipt)
      expect((await addNote('Different note', 'first-note')).status).toBe(409)
      const afterNote = await details()
      expect(afterNote.headers.get('etag')).toBe(tagBeforeNote)
      expect(await afterNote.json()).toMatchObject({ events: expect.arrayContaining([{
        ...receipt, type: 'note', actor: { type: 'user', id: assigneeId }, data: { text: 'Confidential review detail' },
      }]) })
      expect(await pool.query(`SELECT payload->'data' AS data FROM core.outbox WHERE tenant_id = $1 AND type = 'submission.note_added'`, [tenantId]))
        .toEqual([{ data: { noteId: receipt.id } }])
      const mentionsPath = `https://forms.example.test/api/v1/submissions/${ids[0]}/notes`
      const findMentions = (sessionCookie: string, search: string) => app.fetch(new Request(mentionsPath + '/mentions?q=' + search,
        { headers: { cookie: sessionCookie } }))
      expect(await (await findMentions(cookie, 'review')).json()).toEqual({ items: [{ id: ada, name: 'Ada Review' }] })
      expect((await findMentions(otherWorkspace.cookie, 'review')).status).toBe(404)
      const mention = (mentionUserIds: string[], key: string, text = 'Private follow-up') => app.fetch(new Request(mentionsPath, {
        method: 'POST', headers: { cookie, 'x-wf-csrf': csrfToken, 'content-type': 'application/json', 'idempotency-key': key },
        body: JSON.stringify({ text, mentionUserIds }),
      }))
      expect((await mention([ada, beren], 'bad-mention')).status).toBe(422)
      expect((await mention([assigneeId], 'self-mention')).status).toBe(422)
      const [mentioned, repeated] = await Promise.all([mention([ada], 'mention'), mention([ada, ada], 'mention')])
      expect([mentioned.status, repeated.status]).toEqual([201, 201])
      const mentionReceipt = v.strictObject({ id: v.string(), createdAt: v.string() }).parse(await mentioned.json())
      expect(await repeated.json()).toEqual(mentionReceipt)
      const recipient = await sessions.issue(ada, { mfaSatisfied: false })
      await sessions.switchTenant(recipient, tenantId)
      const recipientCookie = sessionCookies(recipient).map(value => value.split(';', 1)[0]).join('; ')
      const notices = (sessionCookie: string) => app.fetch(new Request('https://forms.example.test/api/v1/notifications', {
        headers: { cookie: sessionCookie },
      }))
      expect(await (await notices(recipientCookie)).json()).toMatchObject({ unread: 1, items: [{
        kind: 'note_mentioned', target: { noteId: mentionReceipt.id, submissionId: ids[0], formId },
      }] })
      expect(await (await notices(otherWorkspace.cookie)).json()).toEqual({ items: [], unread: 0 })
      const [mentionEvent] = await pool.query(`SELECT payload -> 'data' AS data FROM core.outbox
        WHERE tenant_id = $1 AND type = 'submission.note_added' AND payload #>> '{data,noteId}' = $2`, [tenantId, mentionReceipt.id])
      expect(mentionEvent?.data).toEqual({ noteId: mentionReceipt.id })
      await pool.query(`UPDATE core.users SET preferences = '{"workflowInApp":false}' WHERE id = $1`, [ada])
      expect((await mention([ada], 'muted-mention')).status).toBe(201)
      expect(await (await notices(recipientCookie)).json()).toMatchObject({ unread: 1 })



    } finally { await kernel.stop() }
  })
}, 20_000)

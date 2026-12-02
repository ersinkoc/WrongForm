import { formCommentCountsSchema, formCommentPageSchema, formCommentSchema } from '@wrongform/builder-core'
import { createIdentitySessions, createWrongformKernel, emptySchema, newId, runCoreMigrations } from '@wrongform/kernel'
import { createFormCommentRoutes, createHttpApp, createSessionAuthenticator } from '@wrongform/server'
import { expect, test } from 'vitest'
import { seedRealtimeForm } from './draft-realtime-test-fixture.js'
import { withTestDatabase } from './test-database.js'

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')('keeps form comment threads through deleted anchors and enforces form scope', async () => {
  await withTestDatabase(async ({ pool }) => {
    await runCoreMigrations(pool)
    const masterKey = Buffer.alloc(32, 69)
    const { database, tenantId, formId, roleId, cookie, csrfToken } = await seedRealtimeForm(pool, masterKey)
    const workspace = newId('ws')
    const siblingForm = newId('frm')
    const hiddenForm = newId('frm')
    const foreign = newId('frm')
    const foreignTenant = newId('tnt')
    const foreignWorkspace = newId('ws')
    await pool.query("UPDATE core.roles SET permissions = '{}' WHERE tenant_id = $1 AND id = $2", [tenantId, roleId])
    const grantId = newId('wsg')
    await pool.query(`INSERT INTO core.workspace_grants (id, tenant_id, workspace_id, principal_type, principal_id, permissions)
      SELECT $3, tenant_id, workspace_id, 'role', $4, ARRAY['forms:read','forms:comment'] FROM core.forms WHERE tenant_id = $1 AND id = $2`,
    [tenantId, formId, grantId, roleId])
    await pool.query("INSERT INTO core.workspaces (id, tenant_id, name) VALUES ($1, $2, 'Hidden')", [workspace, tenantId])
    await pool.query(`INSERT INTO core.forms (id, tenant_id, workspace_id, slug, title, status, draft_schema, created_by)
      SELECT $3, tenant_id, workspace_id, 'sibling', 'Sibling', 'draft', draft_schema, created_by FROM core.forms WHERE tenant_id = $1 AND id = $2
      UNION ALL SELECT $4, tenant_id, $5, 'hidden', 'Hidden', 'draft', draft_schema, created_by FROM core.forms WHERE tenant_id = $1 AND id = $2`,
    [tenantId, formId, siblingForm, hiddenForm, workspace])
    await pool.query(`INSERT INTO core.tenants (id, slug, name, plan_id, status)
      SELECT $2, 'other-comments', 'Other comments', plan_id, 'active' FROM core.tenants WHERE id = $1`, [tenantId, foreignTenant])
    await pool.query("INSERT INTO core.workspaces (id, tenant_id, name) VALUES ($1, $2, 'Other')", [foreignWorkspace, foreignTenant])
    await pool.query(`INSERT INTO core.forms (id, tenant_id, workspace_id, slug, title, status, draft_schema, created_by)
      SELECT $3, $4, $5, 'foreign', 'Foreign', 'draft', draft_schema, created_by FROM core.forms WHERE tenant_id = $1 AND id = $2`,
    [tenantId, formId, foreign, foreignTenant, foreignWorkspace])
    const blank = emptySchema('en')
    const originalPage = blank.pages[0] ?? expect.unreachable('Expected the default page')
    const nodeId = newId('nd')
    const draft = { ...blank, pages: [{ ...originalPage, children: [nodeId] }], nodes: {
      [nodeId]: { id: nodeId, kind: 'field', type: 'sample/input', typeVersion: 1, key: 'name', props: {}, layout: { span: 12 } },
    } }
    const saveDraft = (value: Readonly<Record<string, unknown>>, revision: number) => pool.query(`UPDATE core.forms SET draft_schema = $3::jsonb, draft_rev = $4
      WHERE tenant_id = $1 AND id = $2`, [tenantId, formId, value, revision])
    await saveDraft(draft, 5)

    const kernel = await createWrongformKernel({ directory: process.cwd(), database, plugins: [], hookLogger: { warn() {}, error() {} } })
    try {
      const sessions = createIdentitySessions(database, { masterKey })
      const { resolvePermissions } = kernel.authorization ?? expect.unreachable('Expected the tenant authorizer')
      const app = createHttpApp({
        version: '1.0.0', readiness: { postgres: () => true, migrations: () => true, criticalPlugins: () => true },
        security: { requests: kernel.requests, authenticate: createSessionAuthenticator({ sessions, resolvePermissions }) },
        routes: createFormCommentRoutes(kernel),
      })
      const request = (target: string, method: 'GET' | 'POST' | 'PATCH', suffix = '', body?: object, key?: string) =>
        app.fetch(new Request(`http://127.0.0.1/api/v1/forms/${target}/comments${suffix}`, {
          method, headers: { cookie, 'X-WF-CSRF': csrfToken, 'Content-Type': 'application/json', ...(key && { 'Idempotency-Key': key }) },
          ...(body && { body: JSON.stringify(body) }),
        }))
      expect((await request(hiddenForm, 'GET')).status).toBe(403)
      expect((await request(hiddenForm, 'GET', '/counts')).status).toBe(403)
      expect((await request(foreign, 'GET')).status).toBe(404)
      expect((await request(formId, 'POST', '', { body: 'Missing', anchor: { nodeId: newId('nd') } })).status).toBe(422)
      const body = { body: '  Explain the name field to @reviewers.  ', anchor: { nodeId } }
      const attempts = await Promise.all([request(formId, 'POST', '', body, 'same-comment'), request(formId, 'POST', '', body, 'same-comment')])
      const results: unknown[] = await Promise.all(attempts.map(result => result.json()))
      expect(attempts.map(result => result.status), JSON.stringify(results)).toEqual([201, 201])
      expect(results[0]).toEqual(results[1])
      const root = formCommentSchema.parse(results[0])
      expect(root).toMatchObject({ anchor: { nodeId }, anchorUnavailable: false, parentId: null,
        authorName: 'Editor', body: 'Explain the name field to @reviewers.', resolvedAt: null })
      expect((await request(formId, 'POST', '', { ...body, body: 'Different' }, 'same-comment')).status).toBe(409)
      expect((await request(siblingForm, 'POST', '', { body: 'Other form', parentId: root.id })).status).toBe(404)
      expect((await request(siblingForm, 'PATCH', `/${root.id}`, { resolved: true })).status).toBe(404)

      const replyResponse = await request(formId, 'POST', '', { body: 'Add an example.', parentId: root.id })
      expect(replyResponse.status).toBe(201)
      const reply = formCommentSchema.parse(await replyResponse.json())
      expect(reply).toMatchObject({ parentId: root.id, anchor: { nodeId }, anchorUnavailable: false })
      expect((await request(formId, 'POST', '', { body: 'Nested', parentId: reply.id })).status).toBe(404)
      expect((await request(formId, 'PATCH', `/${reply.id}`, { resolved: true })).status).toBe(404)
      const anotherResponse = await request(formId, 'POST', '', { body: 'Check the title.', anchor: { pageId: originalPage.id } })
      expect(anotherResponse.status).toBe(201)
      const counts = async () => formCommentCountsSchema.parse(await (await request(formId, 'GET', '/counts')).json())
      expect(await counts()).toEqual({ total: 2, nodes: { [nodeId]: 1 } })
      const another = formCommentSchema.parse(await anotherResponse.json())
      const firstPage = formCommentPageSchema.parse(await (await request(formId, 'GET', '?limit=1')).json())
      expect(firstPage.items.map(item => item.id)).toEqual([root.id])
      expect(firstPage.nextCursor).toBeTruthy()
      const secondPage = formCommentPageSchema.parse(await (await request(formId, 'GET', `?cursor=${firstPage.nextCursor}`)).json())
      expect(secondPage.items.map(item => item.id)).toEqual([another.id])
      const replies = formCommentPageSchema.parse(await (await request(formId, 'GET', `?parentId=${root.id}`)).json())
      expect(replies.items.map(item => item.id)).toEqual([reply.id])

      await saveDraft(blank, 6)
      const resolve = async (value: boolean) => formCommentSchema.parse(await (await request(formId, 'PATCH', `/${root.id}`, { resolved: value })).json())
      const solved = await resolve(true)
      expect(await counts()).toEqual({ total: 1, nodes: {} })
      expect(solved).toMatchObject({ resolvedAt: expect.any(String), anchorUnavailable: true })
      expect(await resolve(true)).toEqual(solved)
      expect(await resolve(false)).toMatchObject({ resolvedAt: null, anchorUnavailable: true })
      const afterDeletion = formCommentPageSchema.parse(await (await request(formId, 'GET')).json())
      expect(afterDeletion.items).toMatchObject([{ id: root.id, anchorUnavailable: true }, { id: another.id, anchorUnavailable: false }])
      const afterDeletionReplies = formCommentPageSchema.parse(await (await request(formId, 'GET', `?parentId=${root.id}`)).json())
      expect(afterDeletionReplies.items).toMatchObject([{ id: reply.id, anchorUnavailable: true }])
      expect(await pool.query('SELECT draft_rev::text AS rev FROM core.forms WHERE tenant_id = $1 AND id = $2', [tenantId, formId])).toEqual([{ rev: '6' }])
      const events = await pool.query(`SELECT payload->'data' AS data FROM core.outbox WHERE tenant_id = $1 AND type = 'form.comment_changed'`, [tenantId])
      expect(events).toHaveLength(5)
      expect(events).toEqual(expect.arrayContaining([{ data: { commentId: root.id } }, { data: { commentId: reply.id } }, { data: { commentId: another.id } }]))
      const permissions = [tenantId, grantId] as const
      await pool.query("UPDATE core.workspace_grants SET permissions = ARRAY['forms:read'] WHERE tenant_id = $1 AND id = $2", permissions)
      expect((await request(formId, 'GET')).status).toBe(200)
      expect((await request(formId, 'POST', '', { body: 'Read only' })).status).toBe(403)
    } finally { await kernel.stop() }
  })
})

import { v } from '@oxog/vld'
import { createIdentitySessions, createWrongformKernel, newId, runCoreMigrations } from '@wrongform/kernel'
import { createHttpApp, createSessionAuthenticator, createWorkflowDefinitionRoutes, createWorkflowMemberRoute } from '@wrongform/server'
import { expect, test } from 'vitest'
import { seedRealtimeForm } from './draft-realtime-test-fixture.js'
import { withTestDatabase } from './test-database.js'

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')('workflow drafts are scoped, conditional and separate from the published version', async () => {
  await withTestDatabase(async ({ pool }) => {
    await runCoreMigrations(pool)
    const masterKey = Buffer.alloc(32, 61)
    const { database, tenantId, formId, roleId, cookie, csrfToken } = await seedRealtimeForm(pool, masterKey)
    const otherForm = newId('frm')
    await pool.query(`INSERT INTO core.forms (id, tenant_id, workspace_id, title, slug, status, draft_schema, created_by)
      SELECT $3, tenant_id, workspace_id, 'Other form', 'other-form', 'draft', draft_schema, created_by
      FROM core.forms WHERE tenant_id = $1 AND id = $2`, [tenantId, formId, otherForm])
    const kernel = await createWrongformKernel({ directory: process.cwd(), database, plugins: [], hookLogger: { warn() {}, error() {} } })
    try {
      const sessions = createIdentitySessions(database, { masterKey })
      const { resolvePermissions } = kernel.authorization ?? expect.unreachable('Expected the tenant authorizer')
      const app = createHttpApp({
        version: '1.0.0', readiness: { postgres: () => true, migrations: () => true, criticalPlugins: () => true },
        security: { requests: kernel.requests, authenticate: createSessionAuthenticator({ sessions, resolvePermissions }) },
        routes: [...createWorkflowDefinitionRoutes(kernel), createWorkflowMemberRoute(kernel)],
      })
      const path = `/api/v1/forms/${formId}/workflows`
      const request = (target: string, method: 'GET' | 'POST' | 'PUT', body?: object, headers?: Record<string, string>) =>
        app.fetch(new Request('http://127.0.0.1' + target, {
          method, headers: { cookie, 'X-WF-CSRF': csrfToken, 'Content-Type': 'application/json', ...headers },
          ...(body && { body: JSON.stringify(body) }),
        }))

      expect((await request(path, 'GET')).status).toBe(403)
      const membersPath = `/api/v1/forms/${formId}/workflow-members`
      expect((await request(membersPath, 'GET')).status).toBe(403)
      await pool.query("UPDATE core.roles SET permissions = ARRAY['forms:read','workflows:manage','submissions:read'] WHERE tenant_id = $1 AND id = $2", [tenantId, roleId])
      const [editor] = await pool.query('SELECT user_id AS id FROM core.memberships WHERE tenant_id = $1 AND role_id = $2', [tenantId, roleId])
      const excluded = newId('usr')
      await pool.query("INSERT INTO core.users (id, name, email) VALUES ($1,'Other organization','outside@example.test')", [excluded])
      expect(await (await request(membersPath + '?q=edit', 'GET')).json()).toEqual({ items: [{ id: editor?.id, name: 'Editor' }] })
      expect(await (await request(membersPath + '?q=other&selected=' + excluded, 'GET')).json()).toEqual({ items: [] })
      const create = (name: string) => request(path, 'POST', { name }, { 'Idempotency-Key': 'first-draft' })
      const created = await create('Expense approval')
      const createdBody: unknown = await created.json()
      const draft = v.object({ id: v.string(), name: v.string(), draft: v.record(v.unknown()) }).parse(createdBody)
      expect(created.status, JSON.stringify(draft)).toBe(201)
      expect(createdBody).toMatchObject({ name: 'Expense approval', status: 'draft', currentVersion: null, draft: { steps: {} } })
      expect(await (await create('Expense approval')).json()).toEqual(createdBody)
      expect((await create('Other name with same key')).status).toBe(409)
      expect((await request(`/api/v1/forms/${otherForm}/workflows/${draft.id}`, 'GET')).status).toBe(404)
      expect(await (await request(path, 'GET')).json()).toEqual({
        items: [{ id: draft.id, name: draft.name, status: 'draft', currentVersion: null }], nextCursor: null,
      })

      await pool.query(`INSERT INTO core.workflow_versions (tenant_id, workflow_id, version, definition, published_by)
        VALUES ($1,$2,1,$3::jsonb,'system')`, [tenantId, draft.id, draft.draft])
      await pool.query(`UPDATE core.workflows SET status = 'published', current_version = 1, revision = revision + 1
        WHERE tenant_id = $1 AND id = $2`, [tenantId, draft.id])
      const target = `${path}/${draft.id}`
      const history = `${target}/versions`
      const newer = { ...draft.draft, condition: '$amount > 10' }
      await pool.query(`INSERT INTO core.workflow_versions (tenant_id, workflow_id, version, definition, published_by)
        VALUES ($1,$2,2,$3::jsonb,'system')`, [tenantId, draft.id, newer])
      const first = await request(history + '?limit=1', 'GET')
      expect(first.status).toBe(200)
      const versions = v.object({ items: v.array(v.object({ version: v.number(), publishedAt: v.iso.datetime() })), nextCursor: v.string() })
      const firstPage = versions.parse(await first.json())
      expect(firstPage.items.map(item => item.version)).toEqual([2])
      expect(await (await request(history + '?cursor=' + firstPage.nextCursor, 'GET')).json()).toMatchObject({
        items: [{ version: 1 }], nextCursor: null,
      })
      expect((await request(`/api/v1/forms/${otherForm}/workflows/${draft.id}/versions/1`, 'GET')).status).toBe(404)
      expect((await request(history + '/3', 'GET')).status).toBe(404)
      expect((await request(history + '/2147483648', 'GET')).status).toBe(422)
      const opened = await request(target, 'GET')
      const tag = opened.headers.get('etag') ?? expect.unreachable('Expected the draft revision')
      const change = { name: 'Expense approval updated', draft: { ...draft.draft, condition: '$amount > 100' } }
      const attempts = await Promise.all([request(target, 'PUT', change, { 'If-Match': tag }), request(target, 'PUT', change, { 'If-Match': tag })])
      expect(attempts.map(result => result.status).sort()).toEqual([200, 409])
      expect(await (await request(target, 'GET')).json()).toMatchObject({ ...change, status: 'published', currentVersion: 1 })
      expect(await (await request(history + '/1', 'GET')).json()).toMatchObject({ version: 1, definition: draft.draft })
      expect(await (await request(history + '/2', 'GET')).json()).toMatchObject({ version: 2, definition: newer })
      await pool.query("UPDATE core.roles SET permissions = ARRAY['forms:read'] WHERE tenant_id = $1 AND id = $2", [tenantId, roleId])
      expect((await request(history, 'GET')).status).toBe(403)
      expect((await request(history + '/1', 'GET')).status).toBe(403)
    } finally { await kernel.stop() }
  })
})

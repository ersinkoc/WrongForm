import { v } from '@oxog/vld'
import { createIdentitySessions, createWrongformKernel, emptySchema, newId, runCoreMigrations } from '@wrongform/kernel'
import { createHttpApp, createSavedViewRoutes, createSessionAuthenticator, createSubmissionListRoute, sessionCookies } from '@wrongform/server'
import { expect, test } from 'vitest'
import { seedRealtimeForm } from './draft-realtime-test-fixture.js'
import { withTestDatabase } from './test-database.js'

const masterKey = Buffer.alloc(32, 217)
const viewRecord = v.object({ id: v.string(), name: v.string(), visibility: v.enum(['personal', 'shared']), revision: v.number() })
const collection = v.object({ items: v.array(viewRecord) })
const submissions = v.object({ items: v.array(v.object({ number: v.number() })), nextCursor: v.string().nullable() })

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')('keeps saved views private by owner and applies the shared query with revision checks', async () => {
  await withTestDatabase(async ({ pool }) => {
    await runCoreMigrations(pool)
    const { database, tenantId, formId, roleId, cookie, csrfToken } = await seedRealtimeForm(pool, masterKey)
    const otherId = newId('usr')
    const otherRole = newId('rol')
    await pool.query("INSERT INTO core.users (id, name, email) VALUES ($1,'Reader','view-reader@example.test')", [otherId])
    await pool.query(`
      INSERT INTO core.roles (id,tenant_id,key,name,permissions) VALUES ($1,$2,'view-reader','Reader',ARRAY['submissions:read'])
    `, [otherRole, tenantId])
    await pool.query("INSERT INTO core.memberships (id,tenant_id,user_id,role_id,status) VALUES ($1,$2,$3,$4,'active')",
      [newId('mem'), tenantId, otherId, otherRole])
    await pool.query("UPDATE core.roles SET permissions = ARRAY['submissions:read'] WHERE tenant_id = $1 AND id = $2", [tenantId, roleId])
    const versionId = newId('fv')
    await pool.query(`
      INSERT INTO core.form_versions (id,tenant_id,form_id,version,schema,schema_hash,plugin_lock,draft_rev,published_by)
      VALUES ($1,$2,$3,1,$4::jsonb,'current','{}',0,'fixture')
    `, [versionId, tenantId, formId, emptySchema('en')])
    await pool.query("UPDATE core.forms SET current_version_id = $3, status = 'published' WHERE tenant_id = $1 AND id = $2", [tenantId, formId, versionId])
    const literalTag = "O'Brien 100%_2026"
    await pool.query(`
      INSERT INTO core.submissions (id,tenant_id,form_id,form_version_id,number,status,"values",meta,tags)
      VALUES ($1,$4,$5,$6,1,'new','{}','{}',ARRAY[$7::text]),
        ($2,$4,$5,$6,2,'closed','{}','{}','{}'),
        ($3,$4,$5,$6,3,'new','{}','{}',ARRAY[$8::text])
    `, [newId('sub'), newId('sub'), newId('sub'), tenantId, formId, versionId, literalTag, "O'Brien 100X2026"])

    const sessions = createIdentitySessions(database, { masterKey })
    const otherSession = await sessions.issue(otherId, { mfaSatisfied: false })
    await sessions.switchTenant(otherSession, tenantId)
    const other = { cookie: sessionCookies(otherSession).map(value => value.split(';', 1)[0]).join('; '), csrfToken: otherSession.csrfToken }
    const kernel = await createWrongformKernel({ directory: process.cwd(), database, plugins: [], hookLogger: { warn() {}, error() {} } })
    try {
      const { resolvePermissions } = kernel.authorization ?? expect.unreachable('Expected authorization')
      const app = createHttpApp({
        version: '1.0.0', readiness: { postgres: () => true, migrations: () => true, criticalPlugins: () => true },
        security: { requests: kernel.requests, authenticate: createSessionAuthenticator({ sessions, resolvePermissions }) },
        routes: [...createSavedViewRoutes(kernel), createSubmissionListRoute(kernel)],
      })
      const base = `https://forms.example.test/api/v1/forms/${formId}`
      function request(path: string, method: 'GET' | 'POST' | 'PATCH' | 'DELETE' = 'GET', body?: object, headers?: Readonly<Record<string, string>>,
        actor = { cookie, csrfToken }) {
        const input = new Headers(headers)
        input.set('cookie', actor.cookie)
        input.set('x-wf-csrf', actor.csrfToken)
        if (body) input.set('content-type', 'application/json')
        return app.fetch(new Request(base + path, { method, headers: input, ...(body && { body: JSON.stringify(body) }) }))
      }
      const query = { filter: { field: 'status', op: 'eq', value: 'new' } }
      const privateInput = { name: 'New requests', visibility: 'personal', query }
      const sharedInput = { ...privateInput, name: 'Shared requests', visibility: 'shared' }
      const [created, replay] = await Promise.all([
        request('/views', 'POST', privateInput, { 'idempotency-key': 'private-view' }),
        request('/views', 'POST', privateInput, { 'idempotency-key': 'private-view' }),
      ])
      expect(created.status).toBe(201)
      expect(replay.status).toBe(201)
      const personal = viewRecord.parse(await created.json())
      expect(viewRecord.parse(await replay.json())).toEqual(personal)
      const personalPath = '/views/' + personal.id
      const ownView = await request(personalPath)
      expect(ownView.status).toBe(200)
      expect(viewRecord.parse(await ownView.json())).toEqual(personal)
      expect((await request(personalPath, 'GET', undefined, undefined, other)).status).toBe(404)
      const etag = created.headers.get('etag') ?? expect.unreachable('Missing view revision')
      expect((await request('/views', 'POST', sharedInput)).status).toBe(403)
      expect((await request('/views/' + personal.id, 'PATCH', { name: 'Other name' }, { 'if-match': etag }, other)).status).toBe(404)
      expect(collection.parse(await (await request('/views', 'GET', undefined, undefined, other)).json()).items).toEqual([])
      expect((await request('/submissions?view=' + personal.id, 'GET', undefined, undefined, other)).status).toBe(404)

      const updated = await request('/views/' + personal.id, 'PATCH', { name: 'My new requests' }, { 'if-match': etag })
      expect(updated.status).toBe(200)
      expect(viewRecord.parse(await updated.json())).toMatchObject({ name: 'My new requests', revision: 2 })
      expect((await request('/views/' + personal.id, 'PATCH', { name: 'Old change' }, { 'if-match': etag })).status).toBe(409)

      await pool.query("UPDATE core.roles SET permissions = ARRAY['submissions:read','submissions:edit'] WHERE tenant_id = $1 AND id = $2", [tenantId, roleId])
      const shared = await request('/views', 'POST', sharedInput)
      expect(shared.status).toBe(201)
      const published = viewRecord.parse(await shared.json())
      const sharedPath = '/views/' + published.id
      const sharedView = await request(sharedPath, 'GET', undefined, undefined, other)
      expect(sharedView.status).toBe(200)
      expect(viewRecord.parse(await sharedView.json())).toEqual(published)
      expect(collection.parse(await (await request('/views', 'GET', undefined, undefined, other)).json()).items).toEqual([published])
      const otherUpdate = await request('/views/' + published.id, 'PATCH', { name: 'Unpermitted' }, { 'if-match': shared.headers.get('etag') ?? '' }, other)
      expect(otherUpdate.status).toBe(403)
      const filtered = await request('/submissions?view=' + published.id, 'GET', undefined, undefined, other)
      expect(filtered.status).toBe(200)
      expect(submissions.parse(await filtered.json()).items.map(item => item.number).sort()).toEqual([1, 3])
      const tagFilter = JSON.stringify({ field: 'tags', op: 'contains', value: literalTag })
      const exactTag = await request('/submissions?' + new URLSearchParams({ view: published.id, filter: tagFilter }), 'GET', undefined, undefined, other)
      expect(exactTag.status).toBe(200)
      expect(submissions.parse(await exactTag.json())).toEqual({ items: [{ number: 1 }], nextCursor: null })
      const firstPage = await request('/submissions?' + new URLSearchParams({ view: published.id, limit: '1' }))
      const cursor = submissions.parse(await firstPage.json()).nextCursor ?? expect.unreachable('Expected a continuation')
      const revisedView = await request('/views/' + published.id, 'PATCH', { name: 'Team requests' }, { 'if-match': shared.headers.get('etag') ?? '' })
      expect(revisedView.status).toBe(200)
      expect((await request('/submissions?' + new URLSearchParams({ view: published.id, cursor }))).status).toBe(422)
      const override = JSON.stringify({ field: 'status', op: 'eq', value: 'closed' })
      const revised = await request('/submissions?' + new URLSearchParams({ view: published.id, filter: override }), 'GET', undefined, undefined, other)
      expect(submissions.parse(await revised.json()).items).toEqual([{ number: 2 }])
      const latestPersonal = { 'if-match': updated.headers.get('etag') ?? '' }
      const latestShared = { 'if-match': revisedView.headers.get('etag') ?? '' }
      expect((await request(personalPath, 'DELETE', undefined, latestPersonal, other)).status).toBe(404)
      expect((await request(sharedPath, 'DELETE', undefined, latestShared, other)).status).toBe(403)
      expect((await request(personalPath, 'DELETE', undefined, { 'if-match': etag })).status).toBe(409)
      await pool.query("ALTER TABLE core.outbox ADD CONSTRAINT fixture_view_delete_failure CHECK (type <> 'saved_view.deleted')")
      expect((await request(sharedPath, 'DELETE', undefined, latestShared)).status).toBe(500)
      expect((await request(sharedPath)).status).toBe(200)
      await pool.query('ALTER TABLE core.outbox DROP CONSTRAINT fixture_view_delete_failure')
      const removed = await Promise.all([request(personalPath, 'DELETE', undefined, latestPersonal), request(personalPath, 'DELETE', undefined, latestPersonal)])
      expect(removed.map(result => result.status).sort()).toEqual([204, 404])
      expect((await request(sharedPath, 'DELETE', undefined, latestShared)).status).toBe(204)
      expect((await request('/submissions?view=' + published.id)).status).toBe(404)
      expect(collection.parse(await (await request('/views')).json()).items).toEqual([])
      expect(await pool.query('SELECT id FROM core.saved_views WHERE tenant_id = $1 AND form_id = $2', [tenantId, formId])).toEqual([])
      expect(await pool.query(`
        SELECT payload->'subject'->>'id' AS id, payload->'data' AS data
        FROM core.outbox WHERE tenant_id = $1 AND type = 'saved_view.deleted' ORDER BY payload->'data'->>'visibility'
      `, [tenantId])).toEqual([
        { id: personal.id, data: { formId, visibility: 'personal' } },
        { id: published.id, data: { formId, visibility: 'shared' } },
      ])
      expect(await pool.query(`
        SELECT subject_id AS id, data, source_event_id IS NOT NULL AS linked
        FROM core.audit_log WHERE tenant_id = $1 AND action = 'saved_view.deleted' ORDER BY seq
      `, [tenantId])).toEqual([{ id: personal.id, data: {}, linked: true }, { id: published.id, data: {}, linked: true }])
    } finally { await kernel.stop() }
  })
}, 20_000)

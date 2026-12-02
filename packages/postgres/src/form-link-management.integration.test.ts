import { v } from '@oxog/vld'
import { createIdentitySessions, createWrongformKernel, newId, runCoreMigrations } from '@wrongform/kernel'
import { createFormLinkRoutes, createHttpApp, createSessionAuthenticator } from '@wrongform/server'
import { expect, test } from 'vitest'
import { seedRealtimeForm } from './draft-realtime-test-fixture.js'
import { withTestDatabase } from './test-database.js'

const origin = 'https://forms.example.test'
const link = v.object({ id: v.string(), etag: v.string(), publicUrl: v.string().nullable() })
const issuance = v.object({ link, url: v.string().nullable() })
const paged = v.object({ items: v.array(link), nextCursor: v.string().nullable() })

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')('manages links within a form workspace and reveals token addresses only at creation', async () => {
  await withTestDatabase(async ({ pool }) => {
    await runCoreMigrations(pool)
    const masterKey = Buffer.alloc(32, 83)
    const { database, tenantId, formId, roleId, cookie, csrfToken } = await seedRealtimeForm(pool, masterKey)
    const kernel = await createWrongformKernel({ directory: process.cwd(), database, plugins: [], hookLogger: { warn() {}, error() {} } })
    try {
      const { resolvePermissions } = kernel.authorization ?? expect.unreachable('Missing tenant authorizer')
      const app = createHttpApp({
        version: '1.0.0', readiness: { postgres: () => true, migrations: () => true, criticalPlugins: () => true },
        security: { requests: kernel.requests, authenticate: createSessionAuthenticator({ sessions: createIdentitySessions(database, { masterKey }), resolvePermissions }) },
        routes: createFormLinkRoutes(kernel, origin),
      })
      const path = '/api/v1/forms/' + formId + '/links'
      const request = (method: string, url: string, body?: object, headers?: Record<string, string>) => app.fetch(new Request(origin + url, {
        method, headers: { cookie, 'X-WF-CSRF': csrfToken, ...(body && { 'Content-Type': 'application/json' }), ...headers },
        ...(body && { body: JSON.stringify(body) }),
      }))
      expect((await request('GET', path)).status).toBe(403)

      const [row] = await pool.query('SELECT workspace_id AS id FROM core.forms WHERE tenant_id = $1 AND id = $2', [tenantId, formId])
      const workspace = v.string().parse(row?.id)
      const restricted = newId('ws')
      const restrictedForm = newId('frm')
      const adjacentForm = newId('frm')
      const foreign = newId('tnt')
      const foreignWorkspace = newId('ws')
      const foreignForm = newId('frm')
      await pool.query("INSERT INTO core.tenants (id, slug, name, status, plan_id) VALUES ($1, 'other-link-test', 'Other', 'active', 'realtime-test')", [foreign])
      await pool.query("INSERT INTO core.workspaces (id, tenant_id, name) VALUES ($1, $2, 'Restricted'), ($3, $4, 'Foreign')", [restricted, tenantId, foreignWorkspace, foreign])
      await pool.query(`
        INSERT INTO core.forms (id, tenant_id, workspace_id, title, slug, status, draft_schema, created_by)
        SELECT fixture.id, fixture.tenant, fixture.workspace, 'Fixture form', fixture.slug, 'draft', f.draft_schema, f.created_by
        FROM core.forms f CROSS JOIN (VALUES ($3::text,$1,$4::text,'restricted'), ($5,$1,$6,'adjacent'), ($7,$8,$9,'foreign'))
          AS fixture(id, tenant, workspace, slug)
        WHERE f.tenant_id = $1 AND f.id = $2
      `, [tenantId, formId, restrictedForm, restricted, adjacentForm, workspace, foreignForm, foreign, foreignWorkspace])
      await pool.query(`INSERT INTO core.workspace_grants (id, tenant_id, workspace_id, principal_type, principal_id, permissions)
        VALUES ($1, $2, $3, 'role', $4, ARRAY['links:manage'])`, [newId('wsg'), tenantId, workspace, roleId])
      expect((await request('GET', path.replace(formId, restrictedForm))).status).toBe(403)
      expect((await request('GET', path.replace(formId, foreignForm))).status).toBe(404)

      const listing = await request('GET', path)
      expect(listing.status).toBe(200)
      expect(listing.headers.get('cache-control')).toBe('no-store')
      const publicLink = paged.parse(await listing.json()).items[0] ?? expect.unreachable('Missing public link')
      expect(publicLink.publicUrl).toBe(origin + '/f/realtime-test/realtime-form')
      const publicPath = path + '/' + publicLink.id
      expect((await request('DELETE', publicPath, undefined, { 'If-Match': publicLink.etag })).status).toBe(422)
      const paused = await request('PATCH', publicPath, { status: 'paused' }, { 'If-Match': publicLink.etag })
      expect(paused.status).toBe(200)
      expect(await paused.json()).toMatchObject({ status: 'paused', publicUrl: publicLink.publicUrl })
      expect((await request('PATCH', publicPath, { status: 'active' }, { 'If-Match': publicLink.etag })).status).toBe(409)
      const unpause = await request('PATCH', publicPath, { status: 'active' }, { 'If-Match': paused.headers.get('etag') ?? '' })
      expect(unpause.status).toBe(200)

      expect((await request('POST', path, { kind: 'expiring' })).status).toBe(422)
      expect((await request('POST', path, { kind: 'single_use', maxSubmissions: 2 })).status).toBe(422)
      expect((await request('POST', path, { kind: 'personal', recipient: { email: 'bad' } })).status).toBe(422)
      const body = { kind: 'personal', recipient: { email: 'person@example.test', name: 'Example' }, prefill: { email: 'person@example.test' }, lockedKeys: ['email'] }
      const key = { 'Idempotency-Key': 'first-personal-link' }
      const creations = await Promise.all([request('POST', path, body, key), request('POST', path, body, key)])
      const receipts = await Promise.all(creations.map(async result => {
        expect(result.status).toBe(201)
        expect(result.headers.get('cache-control')).toBe('no-store')
        return issuance.parse(await result.json())
      }))
      expect(receipts.filter(receipt => receipt.url !== null)).toHaveLength(1)
      const issued = receipts.find(receipt => receipt.url !== null) ?? expect.unreachable('Missing first issuance')
      expect(receipts).toContainEqual({ link: issued.link, url: null })
      expect(issued.url).toMatch(/^https:\/\/forms\.example\.test\/l\/[A-Za-z0-9_-]{43}$/u)
      expect(issued.link.publicUrl).toBeNull()
      const repeat = await request('POST', path, body, key)
      expect(repeat.status).toBe(201)
      expect(issuance.parse(await repeat.json())).toEqual({ link: issued.link, url: null })
      expect((await request('POST', path, { ...body, recipient: { email: 'other@example.test' } }, key)).status).toBe(409)

      const all = await request('GET', path)
      const listBody = await all.text()
      expect(listBody).not.toContain(new URL(issued.url ?? expect.unreachable()).pathname.slice(3))
      expect(listBody).not.toMatch(/token|tokenHash|token_hash/u)
      const listed = paged.parse(JSON.parse(listBody))
      expect(listed.items.map(item => item.id)).toEqual([publicLink.id, issued.link.id])
      const first = paged.parse(await (await request('GET', path + '?limit=1')).json())
      const next = paged.parse(await (await request('GET', path + '?limit=1&cursor=' + first.nextCursor)).json())
      expect([...first.items, ...next.items]).toEqual(listed.items)
      expect(next.nextCursor).toBeNull()

      const address = path + '/' + issued.link.id
      expect((await request('PATCH', address.replace(formId, adjacentForm), { status: 'paused' }, { 'If-Match': issued.link.etag })).status).toBe(404)
      const update = await request('PATCH', address, { maxSubmissions: 5, closesAt: '2027-01-03T10:00:00Z' }, { 'If-Match': issued.link.etag })
      expect(update.status).toBe(200)
      expect(await update.json()).toMatchObject({ maxSubmissions: 5, closesAt: '2027-01-03T10:00:00.000Z' })
      expect((await request('DELETE', address, undefined, { 'If-Match': issued.link.etag })).status).toBe(409)
      const revoked = await request('DELETE', address, undefined, { 'If-Match': update.headers.get('etag') ?? '' })
      expect(revoked.status).toBe(200)
      expect(await revoked.json()).toMatchObject({ status: 'revoked' })
      expect((await request('PATCH', address, { status: 'active' }, { 'If-Match': revoked.headers.get('etag') ?? '' })).status).toBe(409)

      expect(await pool.query("SELECT response FROM core.tenant_creation_requests WHERE tenant_id = $1 AND operation = 'form.link.create'", [tenantId]))
        .toEqual([{ response: { id: issued.link.id } }])
      expect(await pool.query(`SELECT type, payload->'data' AS data FROM core.outbox WHERE tenant_id = $1
        AND payload #>> '{subject,id}' = $2 ORDER BY occurred_at, id`, [tenantId, issued.link.id])).toEqual([
        { type: 'link.created', data: { formId, kind: 'personal' } },
        { type: 'link.revoked', data: { formId, kind: 'personal' } },
      ])
    } finally { await kernel.stop() }
  })
})

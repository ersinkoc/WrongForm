import { createIdentitySessions, createWrongformKernel, newId, runCoreMigrations } from '@wrongform/kernel'
import { createHttpApp, createLegalHoldManagementRoutes, createSessionAuthenticator } from '@wrongform/server'
import { expect, test } from 'vitest'
import { seedRealtimeForm } from './draft-realtime-test-fixture.js'
import { withTestDatabase } from './test-database.js'

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')('manages organization hold history while limiting access to the private reason', async () => {
  await withTestDatabase(async ({ pool }) => {
    await runCoreMigrations(pool)
    const masterKey = Buffer.alloc(32, 54)
    const { database, tenantId, formId, roleId, cookie, csrfToken } = await seedRealtimeForm(pool, masterKey)
    const sessions = createIdentitySessions(database, { masterKey })
    const kernel = await createWrongformKernel({ directory: process.cwd(), database, plugins: [], hookLogger: { warn() {}, error() {} } })
    try {
      const { resolvePermissions } = kernel.authorization ?? expect.unreachable('Expected authorization')
      const app = createHttpApp({
        version: '1.0.0', readiness: { postgres: () => true, migrations: () => true, criticalPlugins: () => true },
        security: { requests: kernel.requests, authenticate: createSessionAuthenticator({ sessions, resolvePermissions }) },
        routes: createLegalHoldManagementRoutes(kernel),
      })
      const base = 'https://forms.example.test/api/v1/tenant/legal-holds'
      const get = (suffix = '') => app.fetch(new Request(base + suffix, { headers: { cookie } }))
      const post = (body: object | null, suffix = '', headers: Record<string, string> = {}) => app.fetch(new Request(base + suffix, {
        method: 'POST', headers: { cookie, 'X-WF-CSRF': csrfToken, ...headers, ...(body && { 'Content-Type': 'application/json' }) },
        ...(body && { body: JSON.stringify(body) }),
      }))
      const revision = (result: Response) => result.headers.get('etag') ?? expect.unreachable('Expected a hold ETag')
      expect((await get()).status).toBe(403)
      await pool.query("UPDATE core.roles SET permissions = array_append(permissions, 'gdpr:manage') WHERE tenant_id = $1 AND id = $2", [tenantId, roleId])
      const reason = 'Private fixture case notes'
      const input = { subjectType: 'form', subjectId: formId, reason }
      const key = { 'Idempotency-Key': 'open-first-hold' }

      expect((await post({ ...input, subjectType: 'submission' })).status).toBe(422)
      expect((await post({ ...input, subjectId: newId('frm') })).status).toBe(404)
      const created = await post(input, '', key)
      expect(created.status, await created.clone().text()).toBe(201)
      const path = created.headers.get('location')?.slice('/api/v1/tenant/legal-holds'.length) ?? expect.unreachable('Expected a location')
      const id = path.slice(1)
      const body: unknown = await created.json()
      expect(body).toMatchObject({ id, subjectId: formId, releasedAt: null, releasedBy: null })
      expect(body).not.toHaveProperty('reason')
      expect(await (await post(input, '', key)).json()).toEqual(body)
      expect((await post({ ...input, reason: 'Different notes' }, '', key)).status).toBe(409)
      expect((await post(input)).status).toBe(409)
      expect(await (await get()).json()).toEqual({ items: [body], nextCursor: null })
      const detail = await get(path)
      expect(revision(detail)).toBe(revision(created))
      expect(await detail.json()).toMatchObject({ reason })

      const other = newId('tnt')
      const otherForm = newId('frm')
      const otherHold = newId('lhd')
      await pool.query("INSERT INTO core.tenants (id,slug,name,status,plan_id) VALUES ($1,'other-company','Other company','active','realtime-test')", [other])
      const workspace = newId('ws')
      await pool.query("INSERT INTO core.workspaces (id,tenant_id,name) VALUES ($1,$2,'Other workspace')", [workspace, other])
      await pool.query(`
        INSERT INTO core.forms (id,tenant_id,workspace_id,slug,title,status,draft_schema,created_by)
        SELECT $1,$2,$3,'other-form','Other form','draft',draft_schema,created_by FROM core.forms WHERE tenant_id = $4 AND id = $5
      `, [otherForm, other, workspace, tenantId, formId])
      await pool.query(`
        INSERT INTO core.legal_holds (id,tenant_id,subject_type,subject_id,created_by,reason)
        SELECT $1,tenant_id,'form',id,created_by,'Other notes' FROM core.forms WHERE tenant_id = $2 AND id = $3
      `, [otherHold, other, otherForm])
      expect((await post({ ...input, subjectId: otherForm })).status).toBe(404)
      expect((await get('/' + otherHold)).status).toBe(404)

      const released = await post(null, path + '/release', { 'If-Match': revision(created) })
      expect(released.status, await released.clone().text()).toBe(200)
      expect(await released.json()).toMatchObject({ id, releasedAt: expect.any(String), releasedBy: expect.any(String) })
      expect(await (await get()).json()).toEqual({ items: [], nextCursor: null })
      expect(await (await get('?status=released')).json()).toMatchObject({ items: [{ id }], nextCursor: null })
      expect((await post(null, path + '/release', { 'If-Match': revision(created) })).status).toBe(409)
      expect(revision(await post(null, path + '/release', { 'If-Match': revision(released) }))).toBe(revision(released))

      const replay = await pool.query('SELECT response FROM core.tenant_creation_requests WHERE tenant_id = $1 AND operation = $2',
        [tenantId, 'legal_hold.create'])
      expect(replay).toEqual([{ response: body }])
      expect(await pool.query('SELECT action, data FROM core.audit_log WHERE tenant_id = $1 AND subject_id = $2 ORDER BY seq', [tenantId, id]))
        .toEqual(['legal_hold.created', 'legal_hold.released'].map(action => ({ action, data: { subjectType: 'form', subjectId: formId } })))
    } finally { await kernel.stop() }
  })
})

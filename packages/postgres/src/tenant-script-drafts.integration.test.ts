import { createHash } from 'node:crypto'
import { createIdentitySessions, createWrongformKernel, newId, runCoreMigrations } from '@wrongform/kernel'
import { createHttpApp, createSessionAuthenticator, createTenantScriptRoutes } from '@wrongform/server'
import { expect, test } from 'vitest'
import { seedRealtimeForm } from './draft-realtime-test-fixture.js'
import { withTestDatabase } from './test-database.js'

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')('saves immutable draft versions with session scope, conditional writes and private sources', async () => {
  await withTestDatabase(async ({ pool }) => {
    await runCoreMigrations(pool)
    const masterKey = Buffer.alloc(32, 63)
    const { database, tenantId, cookie, csrfToken, roleId } = await seedRealtimeForm(pool, masterKey)
    const sessions = createIdentitySessions(database, { masterKey })
    const kernel = await createWrongformKernel({ directory: process.cwd(), database, plugins: [], hookLogger: { warn() {}, error() {} } })
    try {
      const { resolvePermissions } = kernel.authorization ?? expect.unreachable('Expected authorization')
      const app = createHttpApp({
        version: '1.0.0', readiness: { postgres: () => true, migrations: () => true, criticalPlugins: () => true },
        security: { requests: kernel.requests, authenticate: createSessionAuthenticator({ sessions, resolvePermissions }) },
        routes: createTenantScriptRoutes(kernel),
      })
      const base = 'https://forms.example.test/api/v1/tenant/scripts'
      const get = (path = '') => app.fetch(new Request(base + path, { headers: { cookie } }))
      const post = (body: object, path = '', headers: Record<string, string> = {}) => app.fetch(new Request(base + path, {
        method: 'POST', headers: { cookie, 'content-type': 'application/json', 'x-wf-csrf': csrfToken, ...headers },
        body: JSON.stringify(body),
      }))
      expect((await get()).status).toBe(403)
      await pool.query("UPDATE core.roles SET permissions = permissions || ARRAY['tenant:manage'] WHERE tenant_id = $1 AND id = $2", [tenantId, roleId])
      const source = 'export default () => "taslak-betik-bir"'
      const secondSource = 'export default () => "taslak-betik-iki"'
      const initial = { kind: 'function', name: 'price', source }
      const key = { 'idempotency-key': 'script-first-draft' }
      const created = await post(initial, '', key)
      expect(created.status, await created.clone().text()).toBe(201)
      expect(created.headers.get('cache-control')).toBe('no-store')
      const creationTag = created.headers.get('etag') ?? expect.unreachable('Expected a creation revision')
      const path = created.headers.get('location')?.slice('/api/v1/tenant/scripts'.length) ?? expect.unreachable('Expected a location')
      const id = path.slice(1)
      const metadata: unknown = await created.json()
      expect(metadata).toMatchObject({ id, status: 'draft', latestVersion: 1 })
      expect(JSON.stringify(metadata)).not.toContain(source)
      expect(await (await post(initial, '', key)).json()).toEqual(metadata)
      expect((await post({ ...initial, source: secondSource }, '', key)).status).toBe(409)
      expect((await post(initial)).status).toBe(409)
      expect((await post({ ...initial, name: 'too_long', source: 'ş'.repeat(16_385) })).status).toBe(422)

      const initialDetail = await get(path)
      expect(initialDetail.headers.get('etag')).toBe(creationTag)
      expect(await initialDetail.json()).toMatchObject({ script: metadata, latest: { version: 1, source } })
      const edits = await Promise.all([
        post({ source: secondSource }, path + '/versions', { 'if-match': creationTag }),
        post({ source: 'export default () => 3' }, path + '/versions', { 'if-match': creationTag }),
      ])
      expect(edits.map(response => response.status).sort()).toEqual([201, 409])
      const latest = edits.find(response => response.status === 201) ?? expect.unreachable('Expected a successful update')
      const tag = latest.headers.get('etag') ?? expect.unreachable('Expected a new revision')
      expect(tag).not.toBe(creationTag)
      expect(await latest.json()).toMatchObject({ id, latestVersion: 2, status: 'draft' })
      const list = await get(path + '/versions?limit=1')
      const history = await list.json() as { items: unknown[]; nextCursor: string }
      expect(history.items).toMatchObject([{ version: 2 }])
      expect(history.items[0]).not.toHaveProperty('source')
      const older = await get(path + '/versions?cursor=' + history.nextCursor)
      expect(await older.json()).toMatchObject({ items: [{ version: 1 }], nextCursor: null })
      expect(await (await get(path + '/versions/1')).json()).toMatchObject({
        source, version: 1, sourceHash: createHash('sha256').update(source).digest('hex'),
      })
      const saved = await (await get(path + '/versions/2')).json() as { source: string }
      expect((await post({ source: saved.source }, path + '/versions', { 'if-match': tag })).status).toBe(200)
      expect(await (await get()).json()).toMatchObject({ items: [{ id, status: 'draft', latestVersion: 2 }] })

      const otherTenant = newId('tnt')
      const otherId = newId('tsc')
      await pool.query("INSERT INTO core.tenants (id,slug,name,status,plan_id) VALUES ($1,'other-script','Other script','active','realtime-test')", [otherTenant])
      await pool.query("INSERT INTO core.tenant_scripts (id,tenant_id,kind,name,created_by) VALUES ($1,$2,'function','price',$3)", [otherId, otherTenant, newId('usr')])
      expect((await get('/' + otherId)).status).toBe(404)
      expect((await get('/' + otherId + '/versions')).status).toBe(404)
      expect((await post({ source }, '/' + otherId + '/versions', { 'if-match': tag })).status).toBe(404)
      const replay = await pool.query('SELECT response FROM core.tenant_creation_requests WHERE tenant_id = $1', [tenantId])
      expect(replay).toMatchObject([{ response: expect.objectContaining({ id }) }])
      expect(replay[0]?.response).not.toHaveProperty('source')
      const audit = await pool.query("SELECT action, data FROM core.audit_log WHERE tenant_id = $1 AND subject_id = $2 ORDER BY seq", [tenantId, id])
      expect(audit).toEqual([
        { action: 'tenant.script_created', data: { kind: 'function', version: 1 } },
        { action: 'tenant.script_version_created', data: { kind: 'function', version: 2 } },
      ])
      await pool.query("UPDATE core.roles SET permissions = array_remove(permissions, 'tenant:manage') WHERE tenant_id = $1 AND id = $2", [tenantId, roleId])
      for (const resource of [path, path + '/versions', path + '/versions/1']) {
        expect((await get(resource)).status).toBe(403)
      }
    } finally { await kernel.stop() }
  })
})

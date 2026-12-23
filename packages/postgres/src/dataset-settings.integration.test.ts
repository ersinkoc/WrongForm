import { v } from '@oxog/vld'
import { createIdentitySessions, createWrongformKernel, newId, runCoreMigrations } from '@wrongform/kernel'
import { createDatasetRoutes, createDatasetRowRoutes, createHttpApp, createTenantAuthenticator, searchDatasetRows, sessionCookies } from '@wrongform/server'
import { expect, test } from 'vitest'
import { seedRealtimeForm } from './draft-realtime-test-fixture.js'
import { withTestDatabase } from './test-database.js'

const dataset = v.object({ id: v.string(), name: v.string(), archivedAt: v.string().nullable() })
const page = v.object({ items: v.array(dataset), nextCursor: v.string().nullable() })

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')('manages typed dataset records with revisions and tenant-owned keys', async () => {
  await withTestDatabase(async ({ pool }) => {
    await runCoreMigrations(pool)
    const masterKey = Buffer.alloc(32, 30)
    const { database, tenantId, roleId, cookie, csrfToken } = await seedRealtimeForm(pool, masterKey)
    const otherTenant = newId('tnt')
    const otherUser = newId('usr')
    const otherRole = newId('rol')
    await pool.query("INSERT INTO core.tenants (id,slug,name,plan_id,status) VALUES ($1,'other','Other','realtime-test','active')", [otherTenant])
    await pool.query("INSERT INTO core.users (id,name,email) VALUES ($1,'Other','other-owner@example.test')", [otherUser])
    await pool.query("INSERT INTO core.roles (id,tenant_id,key,name,permissions) VALUES ($1,$2,'owner','Owner',ARRAY['datasets:manage'])", [otherRole, otherTenant])
    await pool.query("INSERT INTO core.memberships (id,tenant_id,user_id,role_id,status) VALUES ($1,$2,$3,$4,'active')", [newId('mem'), otherTenant, otherUser, otherRole])
    const sessions = createIdentitySessions(database, { masterKey })
    const other = await sessions.issue(otherUser, { mfaSatisfied: false })
    await sessions.switchTenant(other, otherTenant)
    const otherCookie = sessionCookies(other).map(value => value.split(';', 1)[0]).join('; ')
    const kernel = await createWrongformKernel({ directory: process.cwd(), database, plugins: [], hookLogger: { warn() {}, error() {} } })
    try {
      const { resolvePermissions } = kernel.authorization ?? expect.unreachable('Missing permission resolver')
      const app = createHttpApp({
        version: '1.0.0', readiness: { postgres: () => true, migrations: () => true, criticalPlugins: () => true },
        routes: [...createDatasetRoutes(kernel), ...createDatasetRowRoutes(kernel)],
        security: { requests: kernel.requests, authenticate: createTenantAuthenticator({ database, sessions, resolvePermissions }) },
      })
      function request(path = '', method = 'GET', body?: object, headers?: Record<string, string>, foreign = false) {
        return app.fetch(new Request('https://forms.example.test/api/v1/datasets' + path, { method,
          headers: { cookie: foreign ? otherCookie : cookie, 'x-wf-csrf': foreign ? other.csrfToken : csrfToken,
            ...(body && { 'Content-Type': 'application/json' }), ...headers },
          ...(body && { body: JSON.stringify(body) }),
        }), '127.0.0.1')
      }
      const match = (response: Response) => ({ 'If-Match': response.headers.get('etag') ?? expect.unreachable('Missing dataset revision') })
      const input = {
        key: 'offices', name: 'Offices', rowKeyColumn: 'code',
        columns: [{ key: 'code', label: 'Office code', type: 'string' }, { key: 'enabled', label: 'Enabled', type: 'boolean' }],
      }
      expect((await request()).status).toBe(403)
      await pool.query("UPDATE core.roles SET permissions = array_append(permissions, 'datasets:manage') WHERE id = $1", [roleId])
      expect((await request('', 'POST', { ...input, rowKeyColumn: 'missing' })).status).toBe(422)
      expect((await request('', 'POST', { ...input, columns: [input.columns[0], input.columns[0]] })).status).toBe(422)
      const idempotency = { 'Idempotency-Key': 'dataset-office' }
      const [created, replay] = await Promise.all([request('', 'POST', input, idempotency), request('', 'POST', input, idempotency)])
      expect([created.status, replay.status]).toEqual([201, 201])
      const value = await created.json()
      const current = dataset.parse(value)
      expect(value).toMatchObject({ ...input, activeVersion: 0, rowCount: 0, archivedAt: null })
      expect(await replay.json()).toEqual(value)
      expect((await request('', 'POST', input)).status).toBe(409)
      expect((await request('', 'POST', input, idempotency, true)).status).toBe(201)
      const path = '/' + current.id
      expect((await request(path, 'GET', undefined, undefined, true)).status).toBe(404)
      expect(await database.withTenant(otherTenant, tx => tx.query('SELECT id FROM core.datasets WHERE id = $1', [current.id]))).toEqual([])

      const updated = await request(path, 'PATCH', { name: 'Office directory' }, match(created))
      expect(updated.status).toBe(200)
      expect(await updated.json()).toMatchObject({ name: 'Office directory' })
      function upload(revision: Response, body: string | Uint8Array<ArrayBuffer>, type: string, mode = 'replace', key = 'dataset-import') {
        return app.fetch(new Request('https://forms.example.test/api/v1/datasets' + path + '/rows?mode=' + mode, {
          method: 'PUT', headers: { cookie, 'X-WF-CSRF': csrfToken, 'Content-Type': type, ...match(revision), 'Idempotency-Key': key }, body,
        }), '127.0.0.1')
      }
      const firstImport = await upload(updated, 'code,enabled\nber,true\npar,false', 'text/csv')
      expect(firstImport.status).toBe(200)
      expect(await firstImport.json()).toMatchObject({ activeVersion: 1, rowCount: 2 })
      const searchCodes = (q: string) => database.withTenant(tenantId, tx => searchDatasetRows(
        tx, tenantId, { datasetKey: 'offices', labelColumn: 'code' }, { q, after: null, limit: 10 },
      ))
      expect(await searchCodes('PAR')).toEqual([{ rowKey: 'par', data: { code: 'par', enabled: false } }])
      const rowsPath = path + '/rows'
      const firstPage = await (await request(rowsPath + '?limit=1')).json()
      expect(firstPage).toMatchObject({ version: 1, items: [{ rowKey: 'ber', data: { code: 'ber', enabled: true } }], nextCursor: expect.any(String) })
      const next = v.object({ nextCursor: v.string() }).parse(firstPage).nextCursor
      expect((await request(rowsPath, 'GET', undefined, undefined, true)).status).toBe(404)
      const broken = await upload(firstImport, 'code,enabled\nber,true\nber,false', 'text/csv', 'replace', 'broken')
      expect(broken.status).toBe(422)
      const badEncoding = await upload(firstImport, new Uint8Array([0xC3, 0x28]), 'text/csv', 'replace', 'encoding')
      expect(badEncoding.status).toBe(422)
      expect(await badEncoding.json()).toMatchObject({ code: 'validation.dataset_encoding' })
      expect((await upload(firstImport, ' '.repeat(20 * 1024 * 1024 + 1), 'text/csv', 'replace', 'too-large')).status).toBe(413)
      expect(await pool.query('SELECT version FROM core.dataset_versions WHERE tenant_id = $1 AND dataset_id = $2', [tenantId, current.id]))
        .toEqual([{ version: 1 }])

      const payload = JSON.stringify([{ code: 'par', enabled: true }, { code: 'rom', enabled: null }])
      const [upsert, repeated] = await Promise.all([
        upload(firstImport, payload, 'application/json', 'upsert', 'upsert'),
        upload(firstImport, payload, 'application/json', 'upsert', 'upsert'),
      ])
      expect([upsert.status, repeated.status]).toEqual([200, 200])
      const updatedDataset = await upsert.json()
      expect(updatedDataset).toMatchObject({ activeVersion: 2, rowCount: 3 })
      expect(await repeated.json()).toEqual(updatedDataset)
      expect((await upload(firstImport, payload, 'application/json', 'replace', 'stale')).status).toBe(409)
      expect((await request(rowsPath + '?cursor=' + next)).status).toBe(409)
      expect(await (await request(rowsPath)).json()).toEqual({ version: 2, items: [
        { rowKey: 'ber', data: { code: 'ber', enabled: true } },
        { rowKey: 'par', data: { code: 'par', enabled: true } },
        { rowKey: 'rom', data: { code: 'rom', enabled: null } },
      ], nextCursor: null })
      expect(await searchCodes('PAR')).toEqual([{ rowKey: 'par', data: { code: 'par', enabled: true } }])
      expect(await searchCodes('BER')).toHaveLength(1)
      await pool.query(`INSERT INTO core.dataset_rows (tenant_id, dataset_id, version, row_key, data)
        SELECT $1, $2, 2, 'bulk-' || n, '{}' FROM generate_series(1, 99997) AS n`, [tenantId, current.id])
      const beyondLimit = await upload(upsert, '[{"code":"one-more","enabled":true}]', 'application/json', 'upsert', 'beyond-limit')
      expect(beyondLimit.status).toBe(402)
      expect(await beyondLimit.json()).toMatchObject({ code: 'quota.dataset_rows' })
      await pool.query("DELETE FROM core.dataset_rows WHERE tenant_id = $1 AND dataset_id = $2 AND row_key LIKE 'bulk-%'", [tenantId, current.id])
      expect((await request(path, 'PATCH', { rowKeyColumn: 'enabled' }, match(upsert))).status).toBe(409)
      expect((await request(path, 'DELETE', undefined, match(firstImport))).status).toBe(409)
      expect((await request(path, 'DELETE', undefined, match(upsert))).status).toBe(204)
      expect(await pool.query('SELECT version, row_count FROM core.dataset_versions WHERE tenant_id = $1 AND dataset_id = $2 ORDER BY version',
        [tenantId, current.id])).toEqual([{ version: 1, row_count: 2 }, { version: 2, row_count: 3 }])
      expect(await pool.query("SELECT data->>'enabled' AS enabled FROM core.dataset_rows WHERE tenant_id = $1 AND dataset_id = $2 AND version = 1 AND row_key = 'par'",
        [tenantId, current.id])).toEqual([{ enabled: 'false' }])
      expect(page.parse(await (await request()).json()).items).toEqual([])
      const archived = await request(path)
      expect(dataset.parse(await archived.json()).archivedAt).toBeTruthy()
      expect(page.parse(await (await request('?archived=true')).json()).items[0]?.id).toBe(current.id)
      expect((await request(path, 'PATCH', { archived: false }, match(archived))).status).toBe(200)
      expect((await request(path)).headers.get('cache-control')).toBe('no-store')
      expect(await pool.query("SELECT payload->'data' AS payload FROM core.outbox WHERE tenant_id = $1 AND type LIKE 'dataset.%' AND type <> 'dataset.imported'", [tenantId]))
        .toEqual(Array.from({ length: 4 }, () => ({ payload: {} })))
    } finally { await kernel.stop() }
  })
}, 25_000)

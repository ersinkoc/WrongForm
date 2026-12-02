import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { v } from '@oxog/vld'
import { emptySchema, newId, runCoreMigrations } from '@wrongform/kernel'
import { startConfiguredServer } from '@wrongform/server'
import { expect, test } from 'vitest'
import { seedRealtimeForm } from './draft-realtime-test-fixture.js'
import { PostgresJobQueue, postgresOutboxSubscriber } from './pg-boss.js'
import { withTestDatabase } from './test-database.js'

const publicUrl = 'https://storage-fixture.example.test'
const maxPart = 8 * 1024 ** 2
const storageCases = {
  s3: process.env.WRONGFORM_TEST_S3_ENDPOINT && process.env.WRONGFORM_TEST_S3_BUCKET ? {
    s3: { bucket: process.env.WRONGFORM_TEST_S3_BUCKET, endpoint: process.env.WRONGFORM_TEST_S3_ENDPOINT, region: 'us-east-1', forcePathStyle: true },
  } : undefined,
  azure: process.env.WRONGFORM_TEST_AZURE_CONNECTION && process.env.WRONGFORM_TEST_AZURE_CONTAINER ? {
    azure: { container: process.env.WRONGFORM_TEST_AZURE_CONTAINER, connectionString: process.env.WRONGFORM_TEST_AZURE_CONNECTION },
  } : undefined,
}
const collection = '/api/public/v1/uploads'
const linkResponse = v.object({ url: v.string() })

for (const [provider, settings] of Object.entries(storageCases)) {
  test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1' && settings !== undefined)(
    `resumes and serves a private multipart upload through the configured ${provider} plugin`, { timeout: 60_000 }, async () => {
      if (!settings) return expect.unreachable('Missing fixture storage')
      const directory = await mkdtemp(join(tmpdir(), 'wrongform-cloud-storage-'))
      const id = `storage-${provider}`
      const plugin = { id, package: `@wrongform/plugin-${id}`, version: '0.1.0', trust: 'core' } as const
      try {
        await mkdir(join(directory, 'node_modules', '@wrongform'), { recursive: true })
        await Promise.all([
          symlink(fileURLToPath(new URL(`../../../plugins/${id}/`, import.meta.url)), join(directory, 'node_modules', plugin.package), 'junction'),
          writeFile(join(directory, 'wrongform.plugins.lock.json'), JSON.stringify({ version: 1, plugins: {
            [id]: { package: plugin.package, version: plugin.version, trust: plugin.trust, permissions: [] },
          } })),
          writeFile(join(directory, 'index.html'), '<!doctype html><html><head><!-- wrongform:import-map --></head><body><main>Cloud storage fixture</main></body></html>'),
        ])
        await withTestDatabase(async ({ pool, url }) => {
          await runCoreMigrations(pool)
          const masterKey = Buffer.alloc(32, 83)
          const { database, tenantId, formId } = await seedRealtimeForm(pool, masterKey)
          const field = {
            id: newId('nd'), key: 'receipt', kind: 'field', type: 'core-fields/file', typeVersion: 1,
            props: { maxSizeMb: 16 }, layout: { span: 12 },
          }
          const base = emptySchema('en')
          const schema = { ...base, nodes: { [field.id]: field }, pages: base.pages.map(page => ({ ...page, children: [field.id] })) }
          const versionId = newId('fv')
          await pool.query(`
            INSERT INTO core.form_versions (id, tenant_id, form_id, version, schema, schema_hash, plugin_lock, draft_rev, published_by)
            VALUES ($1,$2,$3,1,$4::jsonb,'fixture','{}',0,'test')
          `, [versionId, tenantId, formId, schema])
          await pool.query("UPDATE core.forms SET current_version_id = $3, status = 'published' WHERE tenant_id = $1 AND id = $2", [tenantId, formId, versionId])
          const queue = new PostgresJobQueue(url, () => {})
          const api = await startConfiguredServer({
            directory, database, installationPool: pool, queue, subscribe: postgresOutboxSubscriber(url),
            corePackages: new Map([[id, plugin.package]]), hookLogger: { warn() {}, error() {} },
            closeInfrastructure: () => queue.close(),
            config: { publicUrl, database: { url, platformUrl: url }, storage: { default: provider, ...settings },
              masterKey: masterKey.toString('base64'), plugins: [plugin], mode: 'api' },
            http: {
              hostname: '127.0.0.1', port: 0, adminDirectory: directory,
              browserDirectory: fileURLToPath(new URL('../../../apps/server/dist/browser-assets/', import.meta.url)),
            },
          })
          try {
            const origin = `http://127.0.0.1:${api.address?.port ?? expect.unreachable('Missing cloud fixture listener')}`
            const fetchApi = (path: string, init?: RequestInit) => fetch(origin + path, init)
            const readiness = await fetchApi('/readyz')
            expect(readiness.status).toBe(200)
            const opened = await fetchApi('/api/public/v1/sessions', {
              method: 'POST', headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ link: { tenantSlug: 'realtime-test', slug: 'realtime-form' } }),
            })
            expect(opened.status).toBe(201)
            const { bootstrap: { session }, sessionToken } = v.object({
              sessionToken: v.string(), bootstrap: v.object({ session: v.object({ id: v.string() }) }),
            }).parse(await opened.json())
            const headers = { Authorization: 'Bearer ' + sessionToken, 'Tus-Resumable': '1.0.0' }
            const metadata = Object.entries({ fieldKey: 'receipt', name: 'receipt.bin', mime: 'application/octet-stream' })
              .map(([name, value]) => `${name} ${Buffer.from(value).toString('base64')}`).join(',')
            const parts = [new Uint8Array(maxPart).fill(0x61), new Uint8Array([0x78, 0x79, 0x7a])] as const
            const length = maxPart + parts[1].byteLength
            const created = await fetchApi(collection, {
              method: 'POST', headers: { ...headers, 'Upload-Length': String(length), 'Upload-Metadata': metadata },
            })
            expect(created.status).toBe(201)
            const path = created.headers.get('Location') ?? expect.unreachable('Missing cloud upload location')
            const append = (offset: number, bytes: Uint8Array<ArrayBuffer>) => fetchApi(path, {
              method: 'PATCH', headers: { ...headers, 'Upload-Offset': String(offset), 'Content-Type': 'application/offset+octet-stream',
                'Content-Length': String(bytes.byteLength) }, body: bytes,
            })
            expect((await append(0, parts[0])).status).toBe(204)
            expect((await fetchApi(path, { method: 'HEAD', headers })).headers.get('Upload-Offset')).toBe(String(maxPart))
            expect((await append(0, parts[1])).status).toBe(409)
            const finished = await append(maxPart, parts[1])
            expect(finished.status).toBe(204)
            expect(finished.headers.get('X-WF-File-Status')).toBe('clean')
            const fileId = finished.headers.get('X-WF-File-Id') ?? expect.unreachable('Missing stored fixture ID')
            const issued = await fetchApi(`/api/public/v1/sessions/${session.id}/attachments/${fileId}/url`, { headers })
            expect(issued.status).toBe(200)
            const address = new URL(linkResponse.parse(await issued.json()).url)
            expect(address.origin).toBe(publicUrl)
            expect((await fetchApi(address.pathname)).status).toBe(404)
            const range = await fetchApi(address.pathname + address.search, { headers: { Range: `bytes=${maxPart - 2}-${length - 1}` } })
            expect(range.status).toBe(206)
            expect(await range.text()).toBe('aaxyz')
            const [file] = await pool.query(`
              SELECT f.adapter, f.sha256, u.staged_deleted_at FROM core.files f
              JOIN core.uploads u ON u.tenant_id = f.tenant_id AND u.file_id = f.id
              WHERE f.tenant_id = $1 AND f.id = $2
            `, [tenantId, fileId])
            expect(file).toMatchObject({
              adapter: provider, sha256: createHash('sha256').update(parts[0]).update(parts[1]).digest('hex'),
              staged_deleted_at: expect.any(Date),
            })
          } finally { await api.stop() }
        })
      } finally { await rm(directory, { recursive: true, force: true }) }
    })
}

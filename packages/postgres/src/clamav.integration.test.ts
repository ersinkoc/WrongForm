import { once } from 'node:events'
import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises'
import { createConnection, createServer } from 'node:net'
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

const daemonHost = process.env.WRONGFORM_TEST_CLAMD_HOST
const daemonPort = Number(process.env.WRONGFORM_TEST_CLAMD_PORT ?? '3310')
const publicUrl = 'https://scan-fixture.example.test'
const plugins = ['antivirus-clamav', 'storage-local'].map(id => ({
  id, package: '@wrongform/plugin-' + id, version: '0.1.0', trust: 'core' as const,
}))
const sessionResponse = v.object({ sessionToken: v.string(), bootstrap: v.object({ session: v.object({ id: v.string() }) }) })

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1' && daemonHost !== undefined)(
  'retries a disconnected scanner and rejects EICAR through the configured worker', { timeout: 65_000 }, async () => {
    if (!daemonHost) return expect.unreachable('Missing fixture daemon')
    let connected = false
    await using relay = createServer(client => {
      if (!connected) {
        client.destroy()
        return
      }
      const upstream = createConnection({ host: daemonHost, port: daemonPort })
      client.on('error', () => upstream.destroy())
      upstream.on('error', () => client.destroy())
      client.once('close', () => upstream.destroy())
      client.pipe(upstream).pipe(client)
    }).listen(0, '127.0.0.1')
    await once(relay, 'listening')
    const endpoint = relay.address()
    if (!endpoint || typeof endpoint === 'string') expect.unreachable('Missing scanner relay address')
    const directory = await mkdtemp(join(tmpdir(), 'wrongform-clamav-job-'))
    try {
      await mkdir(join(directory, 'node_modules', '@wrongform'), { recursive: true })
      const lock = Object.fromEntries(plugins.map(({ id, ...entry }) => [id, { ...entry, permissions: [] }]))
      await Promise.all([
        ...plugins.map(plugin => symlink(fileURLToPath(new URL(`../../../plugins/${plugin.id}/`, import.meta.url)),
          join(directory, 'node_modules', plugin.package), 'junction')),
        writeFile(join(directory, 'wrongform.plugins.lock.json'), JSON.stringify({ version: 1, plugins: lock })),
        writeFile(join(directory, 'index.html'), '<!doctype html><html><head><!-- wrongform:import-map --></head><body><main>Scan fixture</main></body></html>'),
      ])
      await withTestDatabase(async ({ pool, url }) => {
        await runCoreMigrations(pool)
        const masterKey = Buffer.alloc(32, 57)
        const { database, tenantId, formId } = await seedRealtimeForm(pool, masterKey)
        const base = emptySchema('en')
        const field = {
          id: newId('nd'), key: 'receipt', kind: 'field', type: 'core-fields/file', typeVersion: 1,
          props: { maxFiles: 3 }, layout: { span: 12 },
        }
        const schema = { ...base, nodes: { [field.id]: field }, pages: base.pages.map(page => ({ ...page, children: [field.id] })) }
        const version = newId('fv')
        await pool.query(`
          INSERT INTO core.form_versions (id, tenant_id, form_id, version, schema, schema_hash, plugin_lock, draft_rev, published_by)
          VALUES ($1,$2,$3,1,$4::jsonb,'fixture','{}',0,'test')
        `, [version, tenantId, formId, schema])
        await pool.query("UPDATE core.forms SET current_version_id = $3, status = 'published' WHERE tenant_id = $1 AND id = $2", [tenantId, formId, version])
        const queue = new PostgresJobQueue(url, () => {})
        await queue.start()
        await pool.query('GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA pgboss TO wrongform_platform')
        const server = await startConfiguredServer({
          directory, database, installationPool: pool, queue, subscribe: postgresOutboxSubscriber(url),
          corePackages: new Map(plugins.map(plugin => [plugin.id, plugin.package])), hookLogger: { warn() {}, error() {} },
          closeInfrastructure: () => queue.close(),
          config: { publicUrl, database: { url, platformUrl: url }, storage: { default: 'local', localRoot: join(directory, 'files') },
            masterKey: masterKey.toString('base64'), plugins, mode: 'all', antivirus: { host: endpoint.address, port: endpoint.port } },
          http: {
            hostname: '127.0.0.1', port: 0, adminDirectory: directory,
            browserDirectory: fileURLToPath(new URL('../../../apps/server/dist/browser-assets/', import.meta.url)),
          },
        })
        try {
          const origin = `http://127.0.0.1:${server.address?.port ?? expect.unreachable('Missing scan fixture listener')}`
          const request = (path: string, init?: RequestInit) => fetch(origin + path, init)
          const response = await request('/api/public/v1/sessions', {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ link: { tenantSlug: 'realtime-test', slug: 'realtime-form' } }),
          })
          expect(response.status).toBe(201)
          const { sessionToken, bootstrap: { session } } = sessionResponse.parse(await response.json())
          const authorization = { Authorization: 'Bearer ' + sessionToken }
          const metadata = Object.entries({ fieldKey: 'receipt', name: 'receipt.bin', mime: 'application/octet-stream' })
            .map(([name, value]) => `${name} ${Buffer.from(value).toString('base64')}`).join(',')
          async function upload(text: string) {
            const size = String(Buffer.byteLength(text))
            const result = await request('/api/public/v1/uploads', { method: 'POST', headers: {
              ...authorization, 'Tus-Resumable': '1.0.0', 'Upload-Length': size, 'Upload-Metadata': metadata,
              'Content-Length': size, 'Content-Type': 'application/offset+octet-stream',
            }, body: text })
            expect(result.status).toBe(201)
            expect(result.headers.get('X-WF-File-Status')).toBe('quarantined')
            expect(result.headers.get('X-WF-File-Scan')).toBe('pending')
            return result.headers.get('X-WF-File-Id') ?? expect.unreachable('Missing scanned upload ID')
          }
          const issue = (fileId: string) => request(`/api/public/v1/sessions/${session.id}/attachments/${fileId}/url`, { headers: authorization })
          const state = async (id: string) => (await pool.query(
            'SELECT status, scan FROM core.files WHERE tenant_id = $1 AND id = $2', [tenantId, id]))[0]
          const clean = await upload('ordinary private upload')
          await expect.poll(async () => (await pool.query(`
            SELECT status FROM core.event_deliveries WHERE tenant_id = $1 AND consumer = 'core.scan-file' AND event->'subject'->>'id' = $2
          `, [tenantId, clean]))[0]?.status, { timeout: 12_000 }).toBe('retry_wait')
          expect(await state(clean)).toMatchObject({ status: 'quarantined' })
          expect((await issue(clean)).status).toBe(404)
          connected = true
          await expect.poll(() => state(clean), { timeout: 25_000 }).toMatchObject({ status: 'clean', scan: { state: 'clean' } })
          expect((await issue(clean)).status).toBe(200)
          const eicar = String.raw`X5O!P%@AP[4\PZX54(P^)7CC)7}$EICAR-STANDARD-ANTIVIRUS-TEST-FILE!$H+H*`
          const refused = await upload(eicar)
          await expect.poll(() => state(refused), { timeout: 20_000 }).toMatchObject({
            status: 'rejected', scan: { state: 'rejected', signature: expect.stringMatching(/eicar/iu) },
          })
          expect((await issue(refused)).status).toBe(404)
        } finally { await server.stop() }
      })
    } finally { await rm(directory, { recursive: true, force: true }) }
  })

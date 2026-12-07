import { createHash } from 'node:crypto'
import { crc32 } from 'node:zlib'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { v } from '@oxog/vld'
import { createIdentitySessions, createRateLimiter, createWrongformKernel, newId, runCoreMigrations } from '@wrongform/kernel'
import { createDigitizeImageRoutes, createDigitizeSourceRoutes, createHttpApp, createLocalStorage, createTenantAuthenticator, readDigitizeSourceBytes } from '@wrongform/server'
import { createWrongformClient } from '@wrongform/sdk'
import { expect, test } from 'vitest'
import { seedRealtimeForm } from './draft-realtime-test-fixture.js'
import { withTestDatabase } from './test-database.js'

const origin = 'https://digitize.example.test'
const pdf = '%PDF-1.7\nSynthetic form source\n%%EOF\n'
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAMAAAACCAIAAAASFvFNAAAAFUlEQVR4nGOUDJrMwMDAwMDAxAADABGeAQJHeJcBAAAAAElFTkSuQmCC', 'base64')
const referenceMetadata = Buffer.from('label\0wrongform-synthetic-metadata')
const chunk = Buffer.alloc(referenceMetadata.length + 12)
chunk.writeUInt32BE(referenceMetadata.length)
chunk.write('tEXt', 4)
referenceMetadata.copy(chunk, 8)
chunk.writeUInt32BE(crc32(chunk.subarray(4, -4)), chunk.length - 4)
const capturedPng = Buffer.concat([png.subarray(0, 33), chunk, png.subarray(33)])
const sourceRecord = v.strictObject({
  fileId: v.string(), name: v.string(), mime: v.literal('application/pdf'), size: v.number(), adapter: v.string(),
  storageKey: v.string(), sha256: v.string(), status: v.enum(['clean', 'quarantined', 'rejected']),
})

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')('keeps uploaded digitization sources private to their active tenant and workspace', async () => {
  await withTestDatabase(async ({ pool }) => {
    await runCoreMigrations(pool)
    const masterKey = Buffer.alloc(32, 170)
    const { database, tenantId, roleId, formId, cookie, csrfToken } = await seedRealtimeForm(pool, masterKey)
    const [existing] = await pool.query('SELECT workspace_id FROM core.forms WHERE tenant_id = $1 AND id = $2', [tenantId, formId])
    const workspaceId = v.string().parse(existing?.workspace_id)
    const otherWorkspace = newId('ws')
    await pool.query("INSERT INTO core.workspaces (id, tenant_id, name) VALUES ($1,$2,'Independent workspace')", [otherWorkspace, tenantId])
    const grant = (permissions: string[]) => pool.query('UPDATE core.roles SET permissions = $3 WHERE tenant_id = $1 AND id = $2',
      [tenantId, roleId, permissions])
    const directory = await mkdtemp(join(tmpdir(), 'wrongform-digitize-sources-'))
    const storage = { name: 'local', driver: createLocalStorage(directory) }
    const kernel = await createWrongformKernel({ directory, database, plugins: [], hookLogger: { warn() {}, error() {} } })
    try {
      const sessions = createIdentitySessions(database, { masterKey })
      const resolvePermissions = kernel.authorization?.resolvePermissions ?? expect.unreachable()
      const app = createHttpApp({
        version: '1.0.0', readiness: { postgres: () => true, migrations: () => true, criticalPlugins: () => true },
        security: { requests: kernel.requests, publicUrl: origin, authenticate: createTenantAuthenticator({ database, sessions, resolvePermissions }) },
        rateLimiter: createRateLimiter(database, { secret: masterKey }),
        routes: [...createDigitizeSourceRoutes({ kernel, storage, scanFiles: true }), ...createDigitizeImageRoutes({ kernel, storage, scanFiles: true })],
      })
      const path = (workspace = workspaceId) => `/api/v1/workspaces/${workspace}/ai/digitize/sources`
      const upload = (key = 'first-pdf-upload', body = pdf, workspace = workspaceId) => app.fetch(new Request(origin + path(workspace), {
        method: 'POST', headers: { Cookie: cookie, Origin: origin, 'X-WF-CSRF': csrfToken,
          'Content-Type': 'application/pdf', 'X-WF-Filename': 'sample.pdf', 'Idempotency-Key': key },
        body,
      }))
      const get = (fileId: string, workspace = workspaceId) => app.fetch(new Request(origin + path(workspace) + '/' + fileId, {
        headers: { Cookie: cookie },
      }))
      await grant(['forms:create'])
      const noAi = await upload()
      expect(noAi.status, await noAi.text()).toBe(403)
      await grant(['ai:use'])
      expect((await upload()).status).toBe(403)
      await grant(['ai:use', 'forms:create'])
      expect((await upload('bad-format', 'Regular text')).status).toBe(422)

      const uploaded = await upload()
      expect(uploaded.status).toBe(201)
      expect(uploaded.headers.get('Cache-Control')).toContain('no-store')
      const data: unknown = await uploaded.json()
      const { fileId } = v.object({ fileId: v.string() }).parse(data)
      expect(data).toEqual({ fileId, name: 'sample.pdf', mime: 'application/pdf', size: Buffer.byteLength(pdf), status: 'quarantined' })
      expect(await (await upload()).json()).toEqual(data)
      expect((await upload('first-pdf-upload', pdf + 'Extra')).status).toBe(409)
      expect((await get(fileId, otherWorkspace)).status).toBe(404)
      expect(await (await get(fileId)).json()).toEqual(data)
      const stored = async () => {
        const [file] = await pool.query(`
          SELECT id AS "fileId", adapter, storage_key AS "storageKey", name, mime, size::float8 AS size, sha256, status
          FROM core.files WHERE tenant_id = $1 AND id = $2 AND owner_type = 'ai' AND owner_id = $3
        `, [tenantId, fileId, workspaceId])
        return sourceRecord.parse(file)
      }
      await expect(readDigitizeSourceBytes(storage, await stored(), new AbortController().signal))
        .rejects.toMatchObject({ code: 'documents.not_found' })
      await pool.query("UPDATE core.files SET status = 'clean' WHERE tenant_id = $1 AND id = $2", [tenantId, fileId])
      expect(await (await get(fileId)).json()).toMatchObject({ fileId, status: 'clean' })
      expect(Buffer.from(await readDigitizeSourceBytes(storage, await stored(), new AbortController().signal)).toString()).toBe(pdf)
      const fetch: typeof globalThis.fetch = async (input, init) => {
        const headers = new Headers(init?.headers)
        headers.set('Cookie', cookie)
        headers.set('Origin', origin)
        return app.fetch(new Request(new URL(String(input), origin), { ...init, headers }))
      }
      const client = createWrongformClient({ fetch, tenantId, csrfToken: () => csrfToken })
      const image = new File([capturedPng], 'page.png', { type: 'image/png' })
      await expect(client.uploadDigitizeImageSource(workspaceId,
        new File(['plain text'], 'page.png', { type: 'image/png' }), 'bad-image')).rejects.toMatchObject({ status: 422 })
      const scan = await client.uploadDigitizeImageSource(workspaceId, image, 'capture-image')
      expect(scan).toEqual({ fileId: expect.any(String), name: 'page.png', mime: 'image/png', size: png.length, status: 'quarantined' })
      expect(await client.uploadDigitizeImageSource(workspaceId, image, 'capture-image')).toEqual(scan)
      expect(await client.digitizeImageSource(workspaceId, scan.fileId)).toEqual(scan)
      await expect(client.digitizeImageSource(otherWorkspace, scan.fileId)).rejects.toMatchObject({ status: 404 })
      await expect(client.digitizeImageSource(workspaceId, fileId)).rejects.toMatchObject({ status: 404 })
      expect(await pool.query('SELECT sha256 FROM core.files WHERE tenant_id = $1 AND id = $2', [tenantId, scan.fileId]))
        .toEqual([{ sha256: createHash('sha256').update(png).digest('hex') }])
      await grant(['forms:create'])
      expect((await get(fileId)).status).toBe(403)
      expect(await pool.query("SELECT COUNT(*)::int AS count FROM core.files WHERE tenant_id = $1 AND owner_type = 'ai'", [tenantId]))
        .toEqual([{ count: 2 }])
    } finally { await kernel.stop(); await rm(directory, { force: true, recursive: true }) }
  })
}, 30_000)

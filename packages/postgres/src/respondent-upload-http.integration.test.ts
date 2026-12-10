import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createWrongformKernel, emptySchema, newId, runCoreMigrations } from '@wrongform/kernel'
import { createHttpApp, createLocalStorage, createRespondentUploadRoutes, identifyAccessLink, startRespondentSession } from '@wrongform/server'
import { expect, test } from 'vitest'
import { seedRealtimeForm } from './draft-realtime-test-fixture.js'
import { withTestDatabase } from './test-database.js'

const uploadPath = '/api/public/v1/uploads'
const baseUrl = 'https://forms.example.test'
const chunkType = 'application/offset+octet-stream'

const uploadMetadata = (fieldKey: string, name: string, mime: string) => Object.entries({ fieldKey, name, mime })
  .map(([key, value]) => `${key} ${Buffer.from(value).toString('base64')}`).join(',')

const http = (path: string, method: string, token?: string, headers?: Record<string, string>, body?: string) => {
  const combined = new Headers(headers)
  if (method !== 'OPTIONS' && !combined.has('Tus-Resumable')) combined.set('Tus-Resumable', '1.0.0')
  if (token) combined.set('Authorization', 'Bearer ' + token)
  return new Request(baseUrl + path, { method, headers: combined, ...(body !== undefined && { body }) })
}

const create = (token: string, length: number, field = 'receipt', name = 'info.txt', mime = 'text/plain', body?: string) =>
  http(uploadPath, 'POST', token, {
    'Upload-Length': String(length), 'Upload-Metadata': uploadMetadata(field, name, mime),
    ...(body !== undefined && { 'Content-Type': chunkType, 'Content-Length': String(Buffer.byteLength(body)) }),
  }, body)

const patch = (path: string, token: string, offset: number, body: string, contentLength = Buffer.byteLength(body)) =>
  http(path, 'PATCH', token, { 'Upload-Offset': String(offset), 'Content-Type': chunkType, 'Content-Length': String(contentLength) }, body)

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')('acknowledges resumable private bytes once and scopes records, quotas and cancellation to their session', async () => {
  const root = await mkdtemp(join(tmpdir(), 'wrongform-respondent-upload-'))
  try { await withTestDatabase(async ({ pool }) => {
    await runCoreMigrations(pool)
    const { database, tenantId, formId } = await seedRealtimeForm(pool, Buffer.alloc(32, 113))
    const versionId = newId('fv')
    const base = emptySchema('en')
    const fields = [
      { key: 'receipt', type: 'core-fields/file', props: { maxSizeMb: 1, maxFiles: 1, accept: ['.txt'] } },
      { key: 'picture', type: 'core-fields/image', props: {} },
      { key: 'archive', type: 'core-fields/file', props: { maxSizeMb: 2048, maxFiles: 4 } },
      { key: 'locked', type: 'core-fields/file', props: {} },
      { key: 'calculated', type: 'core-fields/file', props: {}, logic: { value: 'null' } },
      { key: 'description', type: 'core-fields/text', props: {} },
    ].map(field => ({ id: newId('nd'), kind: 'field', typeVersion: 1, layout: { span: 12 }, ...field }))
    const schema = { ...base, nodes: Object.fromEntries(fields.map(node => [node.id, node])),
      pages: base.pages.map(page => ({ ...page, children: fields.map(node => node.id) })) }
    await pool.query(`INSERT INTO core.form_versions (id, tenant_id, form_id, version, schema, schema_hash, plugin_lock, draft_rev, published_by)
      VALUES ($1,$2,$3,1,$4::jsonb,'fixture','{}',0,'test')`, [versionId, tenantId, formId, schema])
    await pool.query("UPDATE core.forms SET current_version_id = $3, status = 'published' WHERE tenant_id = $1 AND id = $2", [tenantId, formId, versionId])
    const location = await identifyAccessLink(database, { tenantSlug: 'realtime-test', slug: 'realtime-form' }) ?? expect.unreachable('Missing public link')
    await pool.query("UPDATE core.access_links SET prefill = '{\"locked\":[]}', locked_keys = ARRAY['locked'] WHERE tenant_id = $1 AND id = $2", [tenantId, location.linkId])
    async function issue() {
      const result = await startRespondentSession({ database, location, expectedVersionId: versionId, now: new Date(), requestedLocale: null, acceptLanguage: null })
      return result.kind === 'started' ? result : expect.unreachable('Expected respondent session')
    }
    const [respondent, stranger] = await Promise.all([issue(), issue()])
    const kernel = await createWrongformKernel({ directory: process.cwd(), database, plugins: [], hookLogger: { warn() {}, error() {} } })
    try {
      const driver = createLocalStorage(root)
      const app = createHttpApp({
        version: '1.0.0', readiness: { postgres: () => true, migrations: () => true, criticalPlugins: () => true },
        security: { requests: kernel.requests }, rateLimiter: { consume: async () => ({ allowed: true, limit: 600, remaining: 600, resetAfterMs: 60_000 }) },
        routes: createRespondentUploadRoutes({ database, requests: kernel.requests, storage: { name: 'local', driver } }),
      })
      const { token } = respondent
      const options = await app.fetch(http(uploadPath, 'OPTIONS'))
      expect(options.status).toBe(204)
      expect(options.headers.get('Tus-Max-Size')).toBe('2147483648')
      const wrongVersion = await app.fetch(http(uploadPath, 'POST', token, { 'Tus-Resumable': '9.0.0' }))
      expect(wrongVersion.status).toBe(412)
      expect(wrongVersion.headers.get('Tus-Version')).toBe('1.0.0')
      expect((await app.fetch(create('bad-token', 7))).status).toBe(401)
      for (const field of ['absent', 'locked', 'calculated', 'description']) {
        expect((await app.fetch(create(token, 7, field))).status).toBe(422)
      }
      expect((await app.fetch(create(token, 7, 'picture'))).status).toBe(422)
      expect((await app.fetch(create(token, 7, 'receipt', 'image.png', 'image/png'))).status).toBe(422)
      expect((await app.fetch(create(token, 2 * 1024 ** 2))).status).toBe(413)

      const created = await app.fetch(create(token, 7, 'receipt', 'info.txt', 'text/plain', 'ab'))
      expect(created.status).toBe(201)
      expect(created.headers.get('Upload-Offset')).toBe('2')
      const path = created.headers.get('Location') ?? expect.unreachable('Upload location is missing')
      expect(path).toMatch(/^\/api\/public\/v1\/uploads\/upl_[0-9A-HJKMNP-TV-Z]{26}$/u)
      const id = path.split('/').at(-1) ?? expect.unreachable('Upload identifier is missing')
      const metadata = await app.fetch(http(path, 'OPTIONS'))
      expect(metadata.status).toBe(204)
      for (const header of ['Tus-Version', 'Tus-Extension', 'Tus-Max-Size', 'Cache-Control']) {
        expect(metadata.headers.get(header)).toBe(options.headers.get(header))
        expect(metadata.headers.has(header)).toBe(true)
      }
      for (const header of ['Upload-Length', 'Upload-Offset', 'Upload-Expires', 'Upload-Metadata']) {
        expect(metadata.headers.has(header)).toBe(false)
      }
      expect(await metadata.text()).toBe('')
      const readState = () => pool.query(`
        SELECT u.offset_bytes::text AS offset, f.status, f.storage_key FROM core.uploads u
        JOIN core.files f ON f.tenant_id = u.tenant_id AND f.id = u.file_id WHERE u.tenant_id = $1 AND u.id = $2
      `, [tenantId, id])
      expect((await app.fetch(http(path, 'HEAD', stranger.token))).status).toBe(404)
      expect((await app.fetch(http(path, 'GET', token))).status).toBe(404)
      const head = await app.fetch(http(path, 'HEAD', token))
      expect(head.status).toBe(200)
      expect(head.headers.get('Upload-Length')).toBe('7')
      expect(head.headers.get('Upload-Offset')).toBe('2')
      expect(head.headers.get('Cache-Control')).toBe('no-store')
      expect(head.headers.get('Upload-Expires')).not.toBeNull()
      expect((await app.fetch(create(token, 6))).status).toBe(413)
      expect((await app.fetch(create(token, 2 ** 31, 'archive'))).status).toBe(413)
      expect((await app.fetch(patch(path, token, 2, 'x', 2))).status).toBe(400)
      expect((await readState())[0]).toMatchObject({ offset: '2', status: 'uploading' })

      const results = await Promise.all([app.fetch(patch(path, token, 2, 'cd')), app.fetch(patch(path, token, 2, 'cd'))])
      expect(results.map(response => response.status).sort()).toEqual([204, 409])
      expect(results.find(response => response.status === 204)?.headers.get('Upload-Offset')).toBe('4')
      const state = (await readState())[0] ?? expect.unreachable('Upload state is missing')
      const storageKey = typeof state.storage_key === 'string' ? state.storage_key : expect.unreachable('Storage key is missing')
      const stagingKey = storageKey.slice(0, storageKey.lastIndexOf('/') + 1) + id
      expect(state).toMatchObject({ offset: '4', status: 'uploading' })
      expect(await new Response(await driver.get(stagingKey)).text()).toBe('abcd')
      expect(await driver.head(storageKey)).toBeNull()
      await driver.append(stagingKey, new Response('unconfirmed').body ?? expect.unreachable(), 4)
      expect((await app.fetch(patch(path, token, 4, 'efg'))).status).toBe(204)
      expect(await new Response(await driver.get(stagingKey)).text()).toBe('abcdefg')
      expect((await app.fetch(patch(path, token, 7, 'overflow'))).status).toBe(413)
      expect((await app.fetch(http(path, 'DELETE', stranger.token))).status).toBe(404)
      expect((await app.fetch(http(path, 'DELETE', token))).status).toBe(204)
      expect((await app.fetch(http(path, 'HEAD', token))).status).toBe(410)
      expect((await readState())[0]).toMatchObject({ offset: '7', status: 'deleted' })
      expect(await driver.head(stagingKey)).toEqual({ size: 7 })
      const replacement = await app.fetch(create(token, 8))
      expect(replacement.status).toBe(201)
      const replacementPath = replacement.headers.get('Location') ?? expect.unreachable('Replacement upload missing')
      await pool.query('UPDATE core.uploads SET expires_at = now() - interval \'1 minute\' WHERE tenant_id = $1 AND id = $2', [tenantId, replacementPath.split('/').at(-1) ?? expect.unreachable('Replacement identifier is missing')])
      expect((await app.fetch(http(replacementPath, 'HEAD', token))).status).toBe(410)
      expect((await app.fetch(create(token, 8))).status).toBe(201)
    } finally { await kernel.stop() }
  }) } finally { await rm(root, { recursive: true, force: true }) }
})

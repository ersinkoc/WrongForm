import { createHash } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { request as nodeRequest } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { crc32 } from 'node:zlib'
import { v } from '@oxog/vld'
import type { StorageDriver } from '@wrongform/kernel'
import { createIdentitySessions, createWrongformKernel, emptySchema, EventProcessor, newId, Outbox, ResponseKeyRing, runCoreMigrations, TenantResponseKeyStore, type DatabasePool, type DatabasePools, type WrongformKernel } from '@wrongform/kernel'
import { createFileAccessRoutes, createFormMediaRoutes, createHttpApp, createLocalStorage, createProtectedFileContent, createRespondentMediaRoute, createRespondentUploadRoutes, createSessionAuthenticator, createUploadStagingCleanup, identifyAccessLink, registerFileScan, startRespondentSession, startServer, startOrphanUploadCleanupWorker, startUploadStagingCleanupWorker, type HttpApp } from '@wrongform/server'
import { expect, test, vi } from 'vitest'
import { seedRealtimeForm } from './draft-realtime-test-fixture.js'
import { identityDatabase } from './identity-test-fixture.js'
import { PostgresJobQueue } from './pg-boss.js'
import { withTestDatabase } from './test-database.js'

const original = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAMAAAACCAIAAAASFvFNAAAAFUlEQVR4nGOUDJrMwMDAwMDAxAADABGeAQJHeJcBAAAAAElFTkSuQmCC', 'base64')
const hidden = Buffer.from('eXIfsynthetic location metadata')
const png = Buffer.concat([original.subarray(0, 33), Buffer.alloc(4), hidden, Buffer.alloc(4), original.subarray(33)])
png.writeUInt32BE(hidden.length - 4, 33)
png.writeUInt32BE(crc32(hidden), 37 + hidden.length)
const origin = 'https://forms.example.test'
const collection = '/api/public/v1/uploads'
const linkResponse = v.object({ url: v.string() })

function uploadMetadata(fieldKey: string, name: string, mime: string, replaceFileId?: string) {
  return Object.entries({ fieldKey, name, mime, ...(replaceFileId && { replaceFileId }) }).map(([key, value]) => `${key} ${Buffer.from(value).toString('base64')}`).join(',')
}

function createRequest(token: string, fieldKey: string, name: string, mime: string, bytes: Uint8Array, replaceFileId?: string) {
  return new Request(origin + collection, { method: 'POST', headers: {
    Authorization: 'Bearer ' + token, 'Tus-Resumable': '1.0.0', 'Upload-Length': String(bytes.length),
    'Upload-Metadata': uploadMetadata(fieldKey, name, mime, replaceFileId), 'Content-Length': String(bytes.length), 'Content-Type': 'application/offset+octet-stream',
  }, body: new Uint8Array(bytes) })
}

interface FixtureStorage {
  readonly name: string
  readonly driver: ReturnType<typeof createLocalStorage> & Pick<StorageDriver, 'presignGet'>
  readonly additional?: ReadonlyMap<string, FixtureStorage>
}

interface UploadFixture {
  readonly app: HttpApp
  readonly kernel: WrongformKernel
  readonly pool: DatabasePool
  readonly database: DatabasePools
  readonly databaseUrl: string
  readonly tenantId: string
  readonly storage: FixtureStorage
  readonly storageRoot: string
  readonly protection: ReturnType<typeof createProtectedFileContent>
  readonly createApp: (storage: FixtureStorage) => HttpApp
  readonly token: string
  readonly sessionId: string
  readonly otherToken: string
  readonly otherSessionId: string
  readonly issue: () => Promise<{ token: string; sessionId: string }>
  readonly cookie: string
  readonly csrfToken: string
  readonly roleId: string
  readonly formId: string
}

async function withUploadFixture(reviewImages: boolean, use: (fixture: UploadFixture) => Promise<void>,
  { cleanupStaging = false, scanFiles = false, sensitivePhoto = false } = {}) {
  const root = await mkdtemp(join(tmpdir(), 'wrongform-completed-upload-'))
  try { await withTestDatabase(async ({ pool, url: databaseUrl }) => {
    await runCoreMigrations(pool)
    const masterKey = Buffer.alloc(32, 143)
    const protection = createProtectedFileContent(new TenantResponseKeyStore(new ResponseKeyRing(1, [{ version: 1, key: masterKey }])))
    const { database, tenantId, formId, cookie, csrfToken, roleId } = await seedRealtimeForm(pool, masterKey)
    const versionId = newId('fv')
    const base = emptySchema('en')
    const fields = [
      { id: newId('nd'), key: 'photo', kind: 'field', type: 'core-fields/image', typeVersion: 1,
        props: { maxFiles: 4 }, layout: { span: 12 }, ...(sensitivePhoto && { sensitive: true }) },
      { id: newId('nd'), key: 'attachment', kind: 'field', type: 'core-fields/file', typeVersion: 1, props: { maxFiles: 4, maxSizeMb: 2048 }, layout: { span: 12 } },
      { id: newId('nd'), key: 'sign', kind: 'field', type: 'core-fields/signature', typeVersion: 1, props: {}, layout: { span: 12 } },
      { id: newId('nd'), key: 'sketch', kind: 'field', type: 'core-fields/drawing', typeVersion: 1, props: {}, layout: { span: 12 } },
    ]
    const schema = { ...base, nodes: Object.fromEntries(fields.map(node => [node.id, node])),
      pages: base.pages.map(page => ({ ...page, children: fields.map(node => node.id) })) }
    await pool.query(`INSERT INTO core.form_versions (id, tenant_id, form_id, version, schema, schema_hash, plugin_lock, draft_rev, published_by)
      VALUES ($1,$2,$3,1,$4::jsonb,'fixture','{}',0,'test')`, [versionId, tenantId, formId, schema])
    await pool.query("UPDATE core.forms SET current_version_id = $3, status = 'published' WHERE tenant_id = $1 AND id = $2", [tenantId, formId, versionId])
    const location = await identifyAccessLink(database, { tenantSlug: 'realtime-test', slug: 'realtime-form' }) ?? expect.unreachable('Missing public link')
    async function issue() {
      const result = await startRespondentSession({ database, location, expectedVersionId: versionId, now: new Date(), requestedLocale: null, acceptLanguage: null })
      if (result.kind !== 'started') return expect.unreachable('Missing respondent session')
      return { token: result.token, sessionId: result.session.id }
    }
    const [respondent, stranger] = await Promise.all([issue(), issue()])
    const kernel = await createWrongformKernel({ directory: process.cwd(), database, plugins: [], hookLogger: { warn() {}, error() {} },
      enabledPluginIds: () => new Set(['upload-fixture']) })
    try {
      if (reviewImages) kernel.hooks.on({ id: 'upload-fixture', trust: 'core' }, 'file.beforeAccept', input => {
        if (input.sniffedMime === 'application/octet-stream') return { action: 'accept' }
        expect(input.sniffedMime).toBe('image/png')
        expect(input.file.size).toBe(original.length)
        if (input.file.name === 'pending.png') return { action: 'quarantine' }
        if (input.file.name === 'denied.png') return { action: 'reject', reason: 'policy fixture' }
        return { action: 'accept' }
      })
      const storage = { name: 'local', driver: createLocalStorage(root) }
      const authorization = kernel.authorization ?? expect.unreachable('Missing tenant authorization')
      const authenticate = createSessionAuthenticator({ sessions: createIdentitySessions(database, { masterKey }),
        resolvePermissions: authorization.resolvePermissions })
      const createApp = (storage: FixtureStorage) => createHttpApp({
        version: '1.0.0', readiness: { postgres: () => true, migrations: () => true, criticalPlugins: () => true },
        security: { requests: kernel.requests, authenticate }, rateLimiter: { consume: async () => ({ allowed: true, limit: 600, remaining: 600, resetAfterMs: 60_000 }) },
        routes: [
          ...createRespondentUploadRoutes({ database, requests: kernel.requests, storage, completion: kernel, scanFiles, protection,
            ...(cleanupStaging && { stagingCleanup: createUploadStagingCleanup(database, storage) }),
          }),
          ...createFileAccessRoutes({ database, kernel, storage, masterKey, publicUrl: origin, protection }),
          ...createFormMediaRoutes({ kernel, storage, masterKey, publicUrl: origin, scanFiles }),
          createRespondentMediaRoute({ database, kernel, storage, masterKey, publicUrl: origin }),
        ],
      })
      await use({ app: createApp(storage), kernel, createApp, pool, database, databaseUrl, storage, storageRoot: root, protection, tenantId, token: respondent.token, sessionId: respondent.sessionId,
        otherToken: stranger.token, otherSessionId: stranger.sessionId, issue, cookie, csrfToken, roleId, formId })
    } finally { await kernel.stop() }
  }) } finally { await rm(root, { recursive: true, force: true }) }
}

const databaseEnabled = process.env.WRONGFORM_DATABASE_TESTS === '1'
test.runIf(databaseEnabled)('shares storage capacity across separate respondents and management uploads', { timeout: 20_000 }, () =>
  withUploadFixture(false, async ({ app, pool, tenantId, token, otherToken, cookie, csrfToken, formId }) => {
    const setLimit = (limit: number) => pool.query(`UPDATE core.plans p SET limits = p.limits || jsonb_build_object('storageBytes', $2::int)
      FROM core.tenants t WHERE t.plan_id = p.id AND t.id = $1`, [tenantId, limit])
    const reserve = (sessionToken: string) => app.fetch(new Request(origin + collection, { method: 'POST', headers: {
      Authorization: 'Bearer ' + sessionToken, 'Tus-Resumable': '1.0.0', 'Upload-Length': String(png.length),
      'Upload-Metadata': uploadMetadata('photo', 'ready.png', 'image/png'),
    } }))
    const uploadMedia = (key: string) => app.fetch(new Request(`${origin}/api/v1/forms/${formId}/media`, { method: 'POST', headers: {
      Cookie: cookie, 'X-WF-CSRF': csrfToken, 'Content-Type': 'image/png', 'Content-Length': String(original.length),
      'X-WF-Filename': 'fixture.png', 'Idempotency-Key': key,
    }, body: new Uint8Array(original) }))
    const location = (response: Response) => response.headers.get('Location') ?? expect.unreachable('Expected an upload location')
    const usage = () => pool.query('SELECT retained_bytes::int AS bytes FROM core.file_storage_usage WHERE tenant_id = $1', [tenantId])

    await setLimit(png.length)
    const [first, second] = await Promise.all([reserve(token), reserve(otherToken)])
    expect([first.status, second.status].sort()).toEqual([201, 402])
    const selected = first.ok ? first : second
    expect(await (first.ok ? second : first).json()).toMatchObject({ code: 'quota.storage' })
    const blockedMedia = await uploadMedia('editor-upload')
    expect(blockedMedia.status).toBe(402)
    expect(await blockedMedia.json()).toMatchObject({ code: 'quota.storage' })
    expect(await usage()).toEqual([])

    await setLimit(1)
    const completed = await app.fetch(new Request(origin + location(selected), { method: 'PATCH', headers: {
      Authorization: 'Bearer ' + (first.ok ? token : otherToken), 'Tus-Resumable': '1.0.0',
      'Content-Length': String(png.length), 'Content-Type': 'application/offset+octet-stream', 'Upload-Offset': '0',
    }, body: new Uint8Array(png) }))
    expect(completed.status).toBe(204)
    expect(await usage()).toEqual([{ bytes: original.length }])

    await setLimit(original.length + png.length)
    const abandoned = await reserve(first.ok ? otherToken : token)
    expect(abandoned.status).toBe(201)
    expect((await uploadMedia('editor-upload')).status).toBe(402)
    const abandonedId = location(abandoned).split('/').at(-1) ?? expect.unreachable('Expected an upload identifier')
    await pool.query('UPDATE core.uploads SET expires_at = statement_timestamp() WHERE tenant_id = $1 AND id = $2', [tenantId, abandonedId])
    await setLimit(original.length * 2)
    const uploaded = await uploadMedia('editor-upload')
    expect(uploaded.status).toBe(201)
    expect(await (await uploadMedia('editor-upload')).json()).toEqual(await uploaded.json())
    expect((await uploadMedia('another-editor-upload')).status).toBe(402)
    expect(await usage()).toEqual([{ bytes: original.length * 2 }])
    expect(await pool.query('SELECT id FROM core.uploads WHERE tenant_id = $1 AND id = $2', [tenantId, abandonedId])).toEqual([{ id: abandonedId }])
  }))

test.runIf(databaseEnabled)('pins the sanitized private bytes and outbox to the terminal upload state', { timeout: 20_000 }, () =>
  withUploadFixture(true, async ({ app, pool, storage, tenantId, token }) => {
    const clean = await app.fetch(createRequest(token, 'photo', 'ready.png', 'image/png', png))
    expect(clean.status).toBe(201)
    expect(clean.headers.get('Upload-Offset')).toBe(String(png.length))
    expect(clean.headers.get('X-WF-File-Type')).toBe('image/png')
    expect(clean.headers.get('X-WF-File-Size')).toBe(String(original.length))
    expect(clean.headers.get('X-WF-File-Status')).toBe('clean')
    const id = clean.headers.get('X-WF-File-Id') ?? expect.unreachable('Missing terminal file id')
    const headUrl = origin + (clean.headers.get('Location') ?? expect.unreachable('Missing upload location'))
    const head = await app.fetch(new Request(headUrl, { method: 'HEAD', headers: { Authorization: 'Bearer ' + token, 'Tus-Resumable': '1.0.0' } }))
    expect(head.headers.get('Upload-Length')).toBe(String(png.length))
    expect(head.headers.get('X-WF-File-Id')).toBe(id)
    const [row] = await pool.query('SELECT storage_key, sha256, size::int AS size FROM core.files WHERE tenant_id = $1 AND id = $2', [tenantId, id])
    expect(row).toMatchObject({ sha256: createHash('sha256').update(original).digest('hex'), size: original.length })
    const key = typeof row?.storage_key === 'string' ? row.storage_key : expect.unreachable('Missing private object key')
    expect(Buffer.from(await new Response(await storage.driver.get(key)).arrayBuffer())).toEqual(original)

    const quarantined = await app.fetch(createRequest(token, 'photo', 'pending.png', 'image/png', png))
    expect(quarantined.status).toBe(201)
    expect(quarantined.headers.get('X-WF-File-Status')).toBe('quarantined')
    expect(quarantined.headers.get('X-WF-File-Id')).toMatch(/^fil_/u)
    const denied = await app.fetch(createRequest(token, 'photo', 'denied.png', 'image/png', png))
    expect(denied.status).toBe(422)
    expect(denied.headers.get('X-WF-File-Id')).toBeNull()
    const disguised = await app.fetch(createRequest(token, 'attachment', 'fraud.jpg', 'application/pdf', Buffer.from('%PDF-1.6')))
    expect(disguised.status).toBe(422)
    expect(await disguised.json()).toMatchObject({ code: 'validation.upload_type' })
    const audit = await pool.query(`SELECT type, COUNT(*)::int AS count FROM core.outbox
      WHERE tenant_id = $1 AND type LIKE 'file.%' GROUP BY type ORDER BY type`, [tenantId])
    expect(audit).toEqual([{ type: 'file.accepted', count: 1 }, { type: 'file.rejected', count: 2 }, { type: 'file.uploaded', count: 4 }])
  }))

test.runIf(databaseEnabled)('keeps scan failures private and commits terminal file results exactly once', { timeout: 20_000 }, () =>
  withUploadFixture(true, async ({ app, kernel, pool, storage, tenantId, token, sessionId, formId, cookie, csrfToken }) => {
    let unavailable = true
    registerFileScan({ consumers: kernel.events.consumers, storage, async scan(stream) {
      const bytes = Buffer.from(await new Response(stream).arrayBuffer())
      if (unavailable) throw new Error('fixture scanner unavailable')
      return bytes.toString('utf8') === 'detect' ? { clean: false, signature: 'Fixture-Detected' } : { clean: true }
    } })
    const processor = new EventProcessor(kernel.events.outbox ?? expect.unreachable('Missing outbox'), kernel.events.consumers)
    async function upload(name: string, text: string) {
      const response = await app.fetch(createRequest(token, 'attachment', name, 'application/octet-stream', Buffer.from(text)))
      expect(response.status).toBe(201)
      expect(response.headers.get('X-WF-File-Status')).toBe('quarantined')
      return response.headers.get('X-WF-File-Id') ?? expect.unreachable('Missing upload ID')
    }
    const result = async (id: string) => (await pool.query(
      'SELECT status, scan, storage_key FROM core.files WHERE tenant_id = $1 AND id = $2', [tenantId, id]))[0]
    const events = (id: string, type: string) => pool.query(`
      SELECT payload FROM core.outbox WHERE tenant_id = $1 AND type = $2 AND payload->'subject'->>'id' = $3
    `, [tenantId, type, id])
    async function processScan(id: string) {
      const [event] = await events(id, 'file.scan_requested')
      return processor.consume('core.scan-file', event?.payload ?? expect.unreachable('Missing scan request'))
    }
    const issue = (fileId: string) => app.fetch(new Request(
      `${origin}/api/public/v1/sessions/${sessionId}/attachments/${fileId}/url`, { headers: { Authorization: 'Bearer ' + token } }))

    const rejected = await upload('fixture.bin', 'detect')
    expect((await issue(rejected)).status).toBe(404)
    await expect(processScan(rejected)).rejects.toThrow('fixture scanner unavailable')
    expect(await result(rejected)).toMatchObject({ status: 'quarantined', scan: { state: 'pending' } })
    unavailable = false
    await expect(processScan(rejected)).resolves.toBe('consumed')
    await expect(processScan(rejected)).resolves.toBe('duplicate')
    expect(await result(rejected)).toMatchObject({ status: 'rejected', scan: { state: 'rejected', signature: 'Fixture-Detected' } })
    expect(await events(rejected, 'file.rejected')).toHaveLength(1)
    expect((await issue(rejected)).status).toBe(404)

    const accepted = await upload('clean.bin', 'clean!')
    const file = await result(accepted)
    const key = typeof file?.storage_key === 'string' ? file.storage_key : expect.unreachable('Missing canonical key')
    const write = (value: string) => storage.driver.put(key, new Response(value).body ?? expect.unreachable(), {
      size: value.length, mime: 'application/octet-stream',
    })
    await write('wrong!')
    await expect(processScan(accepted)).rejects.toThrow('Stored file did not match its verified content')
    expect(await result(accepted)).toMatchObject({ status: 'quarantined', scan: { state: 'pending' } })
    await write('clean!')
    await expect(processScan(accepted)).resolves.toBe('consumed')
    expect(await result(accepted)).toMatchObject({ status: 'clean', scan: { state: 'clean' } })
    expect(await events(accepted, 'file.accepted')).toHaveLength(1)
    expect((await issue(accepted)).status).toBe(200)

    const byPolicy = await app.fetch(createRequest(token, 'photo', 'pending.png', 'image/png', png))
    expect(byPolicy.status).toBe(201)
    const held = byPolicy.headers.get('X-WF-File-Id') ?? expect.unreachable('Missing quarantined file')
    expect(await result(held)).toMatchObject({ status: 'quarantined', scan: null })
    expect(await events(held, 'file.scan_requested')).toHaveLength(0)
    expect((await issue(held)).status).toBe(404)

    const media = await app.fetch(new Request(`${origin}/api/v1/forms/${formId}/media`, {
      method: 'POST', headers: { Cookie: cookie, 'X-WF-CSRF': csrfToken, 'Content-Type': 'image/png',
        'Content-Length': String(original.length), 'X-WF-Filename': 'fixture.png' }, body: new Uint8Array(original),
    }))
    expect(media.status).toBe(201)
    const mediaState = v.object({ status: v.string(), file: v.object({ fileId: v.string() }) }).parse(await media.json())
    expect(mediaState.status).toBe('quarantined')
    await expect(processScan(mediaState.file.fileId)).resolves.toBe('consumed')
    expect(await result(mediaState.file.fileId)).toMatchObject({ status: 'clean', scan: { state: 'clean' } })
  }, { scanFiles: true }))

test.runIf(databaseEnabled)('records rejection on the response that acquired the attachment during scanning', { timeout: 20_000 }, () =>
  withUploadFixture(false, async ({ app, kernel, pool, storage, database, tenantId, token, sessionId, formId }) => {
    let scanning = () => {}
    let release = () => {}
    const started = new Promise<void>(resolve => { scanning = resolve })
    const proceed = new Promise<void>(resolve => { release = resolve })
    registerFileScan({ consumers: kernel.events.consumers, storage, async scan(stream) {
      await new Response(stream).arrayBuffer()
      scanning()
      await proceed
      return { clean: false, signature: 'Fixture-Detected' }
    } })
    const uploaded = await app.fetch(createRequest(token, 'attachment', 'fixture.txt', 'text/plain', Buffer.from('scan workflow fixture')))
    expect(uploaded.status).toBe(201)
    const fileId = uploaded.headers.get('X-WF-File-Id') ?? expect.unreachable('Missing uploaded file')
    const [queued] = await pool.query(`
      SELECT payload FROM core.outbox WHERE tenant_id = $1 AND type = 'file.scan_requested' AND payload->'subject'->>'id' = $2
    `, [tenantId, fileId])
    const processor = new EventProcessor(kernel.events.outbox ?? expect.unreachable('Missing outbox'), kernel.events.consumers)
    const payload = queued?.payload ?? expect.unreachable('Missing scan request')
    const processing = processor.consume('core.scan-file', payload)
    try {
      await Promise.race([started, processing.then(() => { throw new Error('Expected scanning to wait') })])
      const submissionId = newId('sub')
      await database.withTenant(tenantId, async tx => {
        await tx.query(`
          INSERT INTO core.submissions (id, tenant_id, form_id, form_version_id, number, link_id, session_id, values, meta)
          SELECT $4, tenant_id, form_id, form_version_id, 1, link_id, id, '{}', '{}' FROM core.respondent_sessions
          WHERE tenant_id = $1 AND form_id = $2 AND id = $3
        `, [tenantId, formId, sessionId, submissionId])
        expect(await tx.query('SELECT file_id FROM core.attach_submitted_files($1,$2,$3,$4::text[])',
          [tenantId, submissionId, sessionId, [fileId]])).toEqual([{ file_id: fileId }])
      })
      release()
      await expect(processing).resolves.toBe('consumed')
      await expect(processor.consume('core.scan-file', payload)).resolves.toBe('duplicate')
      expect(await pool.query('SELECT status, owner_id FROM core.files WHERE tenant_id = $1 AND id = $2', [tenantId, fileId]))
        .toEqual([{ status: 'rejected', owner_id: submissionId }])
      expect(await pool.query('SELECT type, actor, data FROM core.submission_events WHERE tenant_id = $1 AND submission_id = $2',
        [tenantId, submissionId])).toEqual([{ type: 'file_rejected', actor: { type: 'system', id: null }, data: { fileId } }])
      expect(await pool.query("SELECT id FROM core.outbox WHERE tenant_id = $1 AND type = 'file.rejected' AND payload->'subject'->>'id' = $2",
        [tenantId, fileId])).toHaveLength(1)
    } finally {
      release()
      await processing.catch(() => undefined)
    }
  }, { scanFiles: true }))

test.runIf(databaseEnabled)('preserves the previous capture until the replacement passes scanning', { timeout: 20_000 }, () =>
  withUploadFixture(false, async ({ app, kernel, pool, storage, tenantId, token }) => {
    let clean = true
    registerFileScan({ consumers: kernel.events.consumers, storage, async scan(stream) {
      await new Response(stream).arrayBuffer()
      return { clean }
    } })
    const processor = new EventProcessor(kernel.events.outbox ?? expect.unreachable('Missing outbox'), kernel.events.consumers)
    async function capture(name: string, previous?: string) {
      const response = await app.fetch(createRequest(token, 'sign', name, 'image/png', png, previous))
      expect(response.status).toBe(201)
      expect(response.headers.get('X-WF-File-Status')).toBe('quarantined')
      expect(response.headers.get('X-WF-File-Scan')).toBe('pending')
      const id = response.headers.get('X-WF-File-Id') ?? expect.unreachable('Missing capture')
      const [queued] = await pool.query(`
        SELECT payload FROM core.outbox WHERE tenant_id = $1 AND type = 'file.scan_requested' AND payload->'subject'->>'id' = $2
      `, [tenantId, id])
      return { id, scan: () => processor.consume('core.scan-file', queued?.payload ?? expect.unreachable('Missing scan request')) }
    }
    const status = async (id: string) => (await pool.query('SELECT status FROM core.files WHERE tenant_id = $1 AND id = $2', [tenantId, id]))[0]?.status
    const original = await capture('saved.png')
    await original.scan()
    expect(await status(original.id)).toBe('clean')
    const rejected = await capture('rejected.png', original.id)
    expect(await status(original.id)).toBe('clean')
    clean = false
    await rejected.scan()
    expect(await status(rejected.id)).toBe('rejected')
    expect(await status(original.id)).toBe('clean')
    const replacement = await capture('replacement.png', original.id)
    clean = true
    await replacement.scan()
    expect(await status(replacement.id)).toBe('clean')
    expect(await status(original.id)).toBe('deleted')
  }, { scanFiles: true }))

test.runIf(databaseEnabled)('finishes and reads files on their original driver after changing the default', { timeout: 20_000 }, () =>
  withUploadFixture(false, async ({ app, createApp, pool, storage, storageRoot, tenantId, token, sessionId }) => {
    const initial = createRequest(token, 'attachment', 'original.bin', 'application/octet-stream', Buffer.from('old'))
    initial.headers.set('Upload-Length', '7')
    const started = await app.fetch(initial)
    expect(started.status).toBe(201)
    const location = started.headers.get('Location') ?? expect.unreachable('Missing partial upload')
    const other = { name: 's3', driver: createLocalStorage(join(storageRoot, 'secondary')) }
    const switched = createApp({ ...other, additional: new Map([[storage.name, storage]]) })
    const resumed = await switched.fetch(new Request(origin + location, { method: 'PATCH', headers: {
      Authorization: 'Bearer ' + token, 'Tus-Resumable': '1.0.0', 'Upload-Offset': '3',
      'Content-Length': '4', 'Content-Type': 'application/offset+octet-stream',
    }, body: 'byte' }))
    expect(resumed.status).toBe(204)
    expect(resumed.headers.get('Upload-Offset')).toBe('7')
    const firstId = resumed.headers.get('X-WF-File-Id') ?? expect.unreachable('Missing file ID')
    const issue = (api: HttpApp, fileId: string) => api.fetch(new Request(
      `${origin}/api/public/v1/sessions/${sessionId}/attachments/${fileId}/url`, { headers: { Authorization: 'Bearer ' + token } }))
    const link = await issue(switched, firstId)
    expect(link.status).toBe(200)
    const { url } = linkResponse.parse(await link.json())
    const download = await switched.fetch(new Request(url, { headers: { Range: 'bytes=2-5' } }))
    expect(download.status).toBe(206)
    expect(await download.text()).toBe('dbyt')
    expect((await issue(createApp(other), firstId)).status).toBe(404)
    expect((await createApp(other).fetch(new Request(url))).status).toBe(404)

    const created = await switched.fetch(createRequest(token, 'attachment', 'new.bin', 'application/octet-stream', Buffer.from('new')))
    expect(created.status).toBe(201)
    const secondId = created.headers.get('X-WF-File-Id')
    const objects = await pool.query(`
      SELECT f.id, f.adapter, f.storage_key, u.staged_deleted_at IS NOT NULL AS cleared FROM core.files f
      JOIN core.uploads u ON u.tenant_id = f.tenant_id AND u.file_id = f.id
      WHERE f.tenant_id = $1 AND f.id IN ($2, $3) ORDER BY f.id
    `, [tenantId, firstId, secondId])
    const older = objects.find(row => row.id === firstId)
    const newer = objects.find(row => row.id === secondId)
    expect(older).toMatchObject({ adapter: 'local', cleared: true })
    expect(newer).toMatchObject({ adapter: 's3', cleared: true })
    if (typeof older?.storage_key !== 'string' || typeof newer?.storage_key !== 'string') expect.unreachable('Missing stored object')
    else {
      expect(await storage.driver.head(older.storage_key)).toEqual({ size: 7 })
      expect(await other.driver.head(older.storage_key)).toBeNull()
      expect(await other.driver.head(newer.storage_key)).toEqual({ size: 3 })
    }
  }, { cleanupStaging: true }))

test.runIf(databaseEnabled)('retains the editor and published media on their original driver', { timeout: 20_000 }, () =>
  withUploadFixture(false, async ({ app, createApp, pool, storage, storageRoot, tenantId, cookie, csrfToken, formId, token, sessionId }) => {
    const media = `${origin}/api/v1/forms/${formId}/media`
    const createImage = (api: HttpApp, name: string) => api.fetch(new Request(media, {
      method: 'POST', headers: { Cookie: cookie, 'X-WF-CSRF': csrfToken, 'Content-Type': 'image/png', 'Content-Length': String(original.length), 'X-WF-Filename': name },
      body: new Uint8Array(original),
    }))
    const uploaded = await createImage(app, 'old.png')
    expect(uploaded.status).toBe(201)
    const { file: { fileId } } = v.object({ file: v.object({ fileId: v.string() }) }).parse(await uploaded.json())
    await pool.query(`
      INSERT INTO core.form_version_media (tenant_id, form_id, version_id, file_id)
      SELECT tenant_id, id, current_version_id, $3 FROM core.forms WHERE tenant_id = $1 AND id = $2
    `, [tenantId, formId, fileId])
    const switched = createApp({
      name: 's3', driver: createLocalStorage(join(storageRoot, 'secondary')), additional: new Map([[storage.name, storage]]),
    })
    expect((await createImage(switched, 'new.png')).status).toBe(201)
    const list = await switched.fetch(new Request(media, { headers: { Cookie: cookie } }))
    expect(list.status).toBe(200)
    const { items } = v.object({ items: v.array(v.object({ name: v.string() })) }).parse(await list.json())
    expect(items).toHaveLength(2)
    expect(items).toEqual(expect.arrayContaining([expect.objectContaining({ name: 'old.png' }), expect.objectContaining({ name: 'new.png' })]))
    const preview = await switched.fetch(new Request(`${media}/${fileId}/url`, { headers: { Cookie: cookie } }))
    expect(preview.status).toBe(200)
    const published = await switched.fetch(new Request(`${origin}/api/public/v1/sessions/${sessionId}/media/${fileId}/url`, {
      headers: { Authorization: 'Bearer ' + token },
    }))
    expect(published.status).toBe(200)
    const { url } = linkResponse.parse(await published.json())
    expect(Buffer.from(await (await switched.fetch(new Request(url))).arrayBuffer())).toEqual(original)
    const streamed = `${origin}/api/public/v1/sessions/${sessionId}/media/${fileId}/url`
    const headers = { Authorization: 'Bearer ' + token, 'X-WF-Media-Transport': 'stream' }
    const image = await switched.fetch(new Request(streamed, { headers }))
    expect(image.status).toBe(200)
    expect(image.headers.get('content-type')).toBe('image/png')
    expect(Buffer.from(await image.arrayBuffer())).toEqual(original)
    await pool.query("UPDATE core.files SET status = 'quarantined' WHERE id = $1 AND tenant_id = $2", [fileId, tenantId])
    expect((await switched.fetch(new Request(streamed, { headers }))).status).toBe(404)
  }))

test.runIf(databaseEnabled)('issues scoped links to clean attachments and serves their verified bytes', { timeout: 20_000 }, () =>
  withUploadFixture(true, async ({ app, pool, storage, token, sessionId, otherToken, otherSessionId, tenantId, cookie, roleId, formId }) => {
    const savedOrigin = 'https://survey.example.test'
    await pool.query('INSERT INTO core.installation_settings (public_url) VALUES ($1)', [savedOrigin])
    const created = await app.fetch(createRequest(token, 'photo', 'ekip çizimi.png', 'image/png', png))
    expect(created.status).toBe(201)
    const fileId = created.headers.get('X-WF-File-Id') ?? expect.unreachable('Missing file ID')
    const issue = (bearer: string, respondent: string, id = fileId) => app.fetch(new Request(
      `${origin}/api/public/v1/sessions/${respondent}/attachments/${id}/url?disposition=inline`, { headers: { Authorization: `Bearer ${bearer}` } }))
    const read = (url: string, init?: RequestInit) => app.fetch(new Request(url, init))
    const asAdmin = () => read(`${origin}/api/v1/files/${fileId}/url`, { headers: { Cookie: cookie } })
    expect((await issue(otherToken, otherSessionId)).status).toBe(404)
    expect((await issue(otherToken, sessionId)).status).toBe(401)
    const pending = await app.fetch(createRequest(token, 'photo', 'pending.png', 'image/png', png))
    const pendingId = pending.headers.get('X-WF-File-Id') ?? expect.unreachable('Missing quarantined file ID')
    expect((await issue(token, sessionId, pendingId)).status).toBe(404)
    const unknown = await app.fetch(createRequest(token, 'attachment', 'notes.txt', 'text/plain', Buffer.from('safe text fixture')))
    const unknownId = unknown.headers.get('X-WF-File-Id') ?? expect.unreachable('Missing generic file ID')
    const genericGrant = await issue(token, sessionId, unknownId)
    expect(genericGrant.status).toBe(200)
    const generic = await read((await genericGrant.json() as { url: string }).url)
    expect(generic.headers.get('Content-Type')).toBe('application/octet-stream')
    expect(generic.headers.get('Content-Disposition')).toMatch(/^attachment;/u)
    expect(await generic.text()).toBe('safe text fixture')
    const granted = await issue(token, sessionId)
    expect(granted.status).toBe(200)
    expect(granted.headers.get('Cache-Control')).toBe('private, no-store')
    const proof = await granted.json() as { url: string; expiresAt: string }
    expect(new URL(proof.url).origin).toBe(savedOrigin)
    expect(Date.parse(proof.expiresAt) - Date.now()).toBeGreaterThan(290_000)
    expect((await read(`${savedOrigin}/files/${fileId}`)).status).toBe(404)
    expect((await read(`${proof.url}&exp=1`)).status).toBe(404)
    expect((await read(proof.url.replace(fileId, pendingId))).status).toBe(404)
    const full = await read(proof.url)
    expect(full.status).toBe(200)
    expect(full.headers.get('Content-Type')).toBe('image/png')
    expect(full.headers.get('Content-Security-Policy')).toContain('sandbox')
    expect(full.headers.get('Content-Security-Policy')).toContain("frame-ancestors 'none'")
    expect(full.headers.get('X-Content-Type-Options')).toBe('nosniff')
    expect(full.headers.get('Content-Disposition')).toBe(`inline; filename="ekip _izimi.png"; filename*=UTF-8''ekip%20%C3%A7izimi.png`)
    expect(full.headers.get('Cache-Control')).toBe('private, no-store')
    expect(full.headers.get('Content-Length')).toBe(String(original.length))
    expect(Buffer.from(await full.arrayBuffer())).toEqual(original)
    const partial = await read(proof.url, { headers: { Range: 'bytes=2-8' } })
    expect(partial.status).toBe(206)
    expect(partial.headers.get('Content-Range')).toBe(`bytes 2-8/${original.length}`)
    expect(partial.headers.get('Content-Length')).toBe('7')
    expect(Buffer.from(await partial.arrayBuffer())).toEqual(original.subarray(2, 9))
    const suffix = await read(proof.url, { headers: { Range: 'bytes=-5' } })
    expect(Buffer.from(await suffix.arrayBuffer())).toEqual(original.subarray(-5))
    const unsupported = await read(proof.url, { headers: { Range: 'bytes=0-1,4-5' } })
    expect(unsupported.status).toBe(416)
    expect(unsupported.headers.get('Content-Range')).toBe(`bytes */${original.length}`)
    const changed = await read(proof.url, { headers: { Range: 'bytes=0-1', 'If-Range': '"old"' } })
    expect(changed.status).toBe(200)
    await changed.arrayBuffer()
    const head = await read(proof.url, { method: 'HEAD', headers: { Range: 'bytes=0-1' } })
    expect(head.status).toBe(200)
    expect(head.headers.get('Content-Length')).toBe(String(original.length))
    expect(await head.text()).toBe('')

    expect((await asAdmin()).status).toBe(403)
    const unrelatedWorkspace = newId('ws')
    const grantId = newId('wg')
    await pool.query(`INSERT INTO core.workspaces (id, tenant_id, name) VALUES ($1,$2,'Elsewhere')`, [unrelatedWorkspace, tenantId])
    await pool.query(`INSERT INTO core.workspace_grants (id, tenant_id, workspace_id, principal_type, principal_id, permissions)
      VALUES ($1,$2,$3,'role',$4,ARRAY['submissions:read'])`, [grantId, tenantId, unrelatedWorkspace, roleId])
    expect((await asAdmin()).status).toBe(404)
    const submissionId = newId('sub')
    await pool.query(`
      INSERT INTO core.submissions (id, tenant_id, form_id, form_version_id, session_id, number, "values", meta)
      SELECT $3, tenant_id, id, current_version_id, $4, 1, '{}', '{}' FROM core.forms WHERE tenant_id = $1 AND id = $2
    `, [tenantId, formId, submissionId, sessionId])
    await pool.query(`UPDATE core.files SET owner_type = 'submission', owner_id = $3 WHERE tenant_id = $1 AND id = $2`,
      [tenantId, fileId, submissionId])
    expect((await asAdmin()).status).toBe(404)
    await pool.query(`UPDATE core.workspace_grants SET workspace_id = (SELECT workspace_id FROM core.forms WHERE tenant_id = $1 AND id = $3)
      WHERE tenant_id = $1 AND id = $2`, [tenantId, grantId, formId])
    const adminLink = await asAdmin()
    expect(adminLink.status).toBe(200)
    const adminProof = await adminLink.json() as { url: string }
    const download = await read(adminProof.url)
    expect(download.headers.get('Content-Disposition')).toMatch(/^attachment;/u)
    await download.arrayBuffer()
    await pool.query('UPDATE core.submissions SET deleted_at = clock_timestamp() WHERE tenant_id = $1 AND id = $2', [tenantId, submissionId])
    expect((await asAdmin()).status).toBe(404)
    const issuedBeforeRemoval = await read(adminProof.url)
    expect(issuedBeforeRemoval.status).toBe(200)
    expect(Buffer.from(await issuedBeforeRemoval.arrayBuffer())).toEqual(original)
    expect((await issue(token, sessionId)).status).toBe(404)
    await pool.query("UPDATE core.files SET status = 'quarantined' WHERE tenant_id = $1 AND id = $2", [tenantId, fileId])
    expect((await read(proof.url)).status).toBe(404)
    await pool.query("UPDATE core.files SET status = 'clean' WHERE tenant_id = $1 AND id = $2", [tenantId, fileId])
    const [row] = await pool.query('SELECT storage_key FROM core.files WHERE tenant_id = $1 AND id = $2', [tenantId, fileId])
    const key = typeof row?.storage_key === 'string' ? row.storage_key : expect.unreachable('Missing storage key')
    await storage.driver.delete(key)
    expect((await read(proof.url)).status).toBe(404)
  }))

test.runIf(databaseEnabled)('keeps SVG attachment links on the application with an opaque download response', { timeout: 20_000 }, () =>
  withUploadFixture(false, async ({ createApp, storage, token, sessionId, pool, tenantId, formId, roleId, cookie }) => {
    const presignGet = vi.fn(async () => 'https://storage.example.test/signed-file')
    const app = createApp({ ...storage, driver: { ...storage.driver, presignGet } })
    const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><title>Quarterly chart</title></svg>')
    const issue = async (field: string, name: string, mime: string, bytes: Uint8Array) => {
      const upload = await app.fetch(createRequest(token, field, name, mime, bytes))
      expect(upload.status).toBe(201)
      const fileId = upload.headers.get('X-WF-File-Id') ?? expect.unreachable('Missing file ID')
      const link = await app.fetch(new Request(`${origin}/api/public/v1/sessions/${sessionId}/attachments/${fileId}/url?disposition=inline`, {
        headers: { Authorization: `Bearer ${token}` },
      }))
      expect(link.status).toBe(200)
      return { fileId, ...linkResponse.parse(await link.json()) }
    }

    const attachment = await issue('attachment', 'chart.svg', 'image/svg+xml', svg)
    expect(new URL(attachment.url).pathname).toBe('/files/' + attachment.fileId)
    expect(presignGet).not.toHaveBeenCalled()
    const response = await app.fetch(new Request(attachment.url))
    expect(response.status).toBe(200)
    expect(response.headers.get('content-type')).toBe('application/octet-stream')
    expect(response.headers.get('content-disposition')).toMatch(/^attachment;/u)
    expect(Buffer.from(await response.arrayBuffer())).toEqual(svg)

    const image = await issue('photo', 'chart.png', 'image/png', png)
    expect(image.url).toBe('https://storage.example.test/signed-file')
    expect(presignGet).toHaveBeenCalledExactlyOnceWith(expect.any(String),
      expect.objectContaining({ filename: 'chart.png', disposition: 'inline' }))

    const submissionId = newId('sub')
    await pool.query(`INSERT INTO core.submissions (id, tenant_id, form_id, form_version_id, session_id, number, "values", meta)
      SELECT $3, tenant_id, id, current_version_id, $4, 1, '{}', '{}' FROM core.forms WHERE tenant_id = $1 AND id = $2`,
    [tenantId, formId, submissionId, sessionId])
    await pool.query("UPDATE core.files SET owner_type = 'submission', owner_id = $3 WHERE tenant_id = $1 AND id = $2",
      [tenantId, attachment.fileId, submissionId])
    await pool.query(`INSERT INTO core.workspace_grants (id, tenant_id, workspace_id, principal_type, principal_id, permissions)
      SELECT $3, tenant_id, workspace_id, 'role', $4, ARRAY['submissions:read'] FROM core.forms WHERE tenant_id = $1 AND id = $2`,
    [tenantId, formId, newId('wg'), roleId])
    const managementUrl = `${origin}/api/v1/files/${attachment.fileId}`
    const adminLink = await app.fetch(new Request(managementUrl + '/url?disposition=inline', { headers: { Cookie: cookie } }))
    expect(adminLink.status).toBe(200)
    expect(new URL(linkResponse.parse(await adminLink.json()).url).pathname).toBe('/files/' + attachment.fileId)
    expect(presignGet).toHaveBeenCalledTimes(1)
    const adminDownload = await app.fetch(new Request(managementUrl + '/download?disposition=inline', { headers: { Cookie: cookie } }))
    expect(adminDownload.status).toBe(200)
    expect(adminDownload.headers.get('content-type')).toBe('application/octet-stream')
    expect(adminDownload.headers.get('content-disposition')).toMatch(/^attachment;/u)
    expect(Buffer.from(await adminDownload.arrayBuffer())).toEqual(svg)
  }))

test.runIf(databaseEnabled)('requires the current workspace’s sensitive permission only for restricted attachments', { timeout: 20_000 }, () =>
  withUploadFixture(false, async ({ createApp, kernel, pool, protection, storage, tenantId, cookie, token, sessionId, otherToken, otherSessionId, roleId, formId }) => {
    const presignGet = vi.fn(async () => 'https://storage.example.test/signed-file')
    const app = createApp({ ...storage, driver: { ...storage.driver, presignGet } })
    const photograph = await app.fetch(createRequest(token, 'photo', 'private.png', 'image/png', png))
    const attachment = await app.fetch(createRequest(token, 'attachment', 'public.txt', 'text/plain', Buffer.from('public file')))
    expect(photograph.status).toBe(201)
    expect(attachment.status).toBe(201)
    const privateId = photograph.headers.get('X-WF-File-Id') ?? expect.unreachable('Missing sensitive attachment')
    const publicId = attachment.headers.get('X-WF-File-Id') ?? expect.unreachable('Missing public attachment')
    const [stored] = await pool.query(`
      SELECT f.storage_key, f.content_key_version, u.staged_deleted_at IS NOT NULL AS cleared
      FROM core.files f JOIN core.uploads u ON u.tenant_id = f.tenant_id AND u.file_id = f.id
      WHERE f.tenant_id = $1 AND f.id = $2
    `, [tenantId, privateId])
    expect(stored).toMatchObject({ content_key_version: 1, cleared: true })
    const key = typeof stored?.storage_key === 'string' ? stored.storage_key : expect.unreachable('Missing encrypted object')
    const encrypted = Buffer.from(await new Response(await storage.driver.get(key)).arrayBuffer())
    expect(encrypted).toHaveLength(original.length + 33)
    expect(encrypted.includes(original)).toBe(false)
    const issue = (bearer: string, respondent = sessionId) => app.fetch(new Request(`${origin}/api/public/v1/sessions/${respondent}/attachments/${privateId}/url`,
      { headers: { Authorization: `Bearer ${bearer}` } }))
    expect((await issue(otherToken, otherSessionId)).status).toBe(404)
    expect((await issue(token)).status).toBe(404)
    registerFileScan({ consumers: kernel.events.consumers, storage, protection, async scan(stream) {
      const bytes = Buffer.from(await new Response(stream).arrayBuffer())
      if (bytes.length === original.length) expect(bytes).toEqual(original)
      return { clean: true }
    } })
    const processor = new EventProcessor(kernel.events.outbox ?? expect.unreachable('Missing outbox'), kernel.events.consumers)
    const pending = await pool.query(`SELECT payload FROM core.outbox WHERE tenant_id = $1 AND type = 'file.scan_requested'`, [tenantId])
    expect(pending).toHaveLength(2)
    for (const event of pending) await expect(processor.consume('core.scan-file', event.payload)).resolves.toBe('consumed')
    const own = linkResponse.parse(await (await issue(token)).json())
    expect(new URL(own.url).origin).toBe(origin)
    expect(presignGet).not.toHaveBeenCalled()
    const download = await app.fetch(new Request(own.url, { headers: { Range: 'bytes=0-5' } }))
    expect(download.headers.get('accept-ranges')).toBe('none')
    expect(download.status).toBe(200)
    expect(Buffer.from(await download.arrayBuffer())).toEqual(original)
    const submissionId = newId('sub')
    const grantId = newId('wg')
    await pool.query(`
      INSERT INTO core.submissions (id, tenant_id, form_id, form_version_id, session_id, number, "values", meta)
      SELECT $3, tenant_id, id, current_version_id, $4, 1, $5::jsonb, '{}' FROM core.forms WHERE tenant_id = $1 AND id = $2
    `, [tenantId, formId, submissionId, sessionId, {
      photo: [{ fileId: privateId, name: 'private.png', mime: 'image/png', size: png.length }],
      attachment: [{ fileId: publicId, name: 'public.txt', mime: 'text/plain', size: 11 }],
    }])
    await pool.query(`
      UPDATE core.files SET owner_type = 'submission', owner_id = $3 WHERE tenant_id = $1 AND id = ANY($2::text[])
    `, [tenantId, [privateId, publicId], submissionId])
    await pool.query(`
      INSERT INTO core.workspace_grants (id, tenant_id, workspace_id, principal_type, principal_id, permissions)
      SELECT $3, tenant_id, workspace_id, 'role', $4, ARRAY['submissions:read'] FROM core.forms WHERE tenant_id = $1 AND id = $2
    `, [tenantId, formId, grantId, roleId])
    const request = (id: string) => app.fetch(new Request(`${origin}/api/v1/files/${id}/url`, { headers: { Cookie: cookie } }))
    const stream = (id: string, method = 'GET', selected = tenantId) => app.fetch(new Request(
      `${origin}/api/v1/files/${id}/download?tenant=${selected}`, { method, headers: { Cookie: cookie, Range: 'bytes=0-5' } }))
    expect((await request(publicId)).status).toBe(200)
    expect((await request(privateId)).status).toBe(404)
    expect((await stream(privateId, 'HEAD')).status).toBe(404)
    expect((await stream(privateId)).status).toBe(404)
    await pool.query("UPDATE core.workspace_grants SET permissions = array_append(permissions, 'submissions:read_sensitive') WHERE tenant_id = $1 AND id = $2", [tenantId, grantId])
    const granted = await request(privateId)
    expect(granted.status).toBe(200)
    const { url } = linkResponse.parse(await granted.json())
    expect(new URL(url).pathname).toBe(`/files/${privateId}`)
    expect(presignGet).toHaveBeenCalledTimes(1)
    expect((await app.fetch(new Request(url, { method: 'HEAD' }))).headers.get('content-length')).toBe(String(original.length))
    expect(Buffer.from(await (await app.fetch(new Request(url))).arrayBuffer())).toEqual(original)
    const preflight = await stream(privateId, 'HEAD')
    expect(preflight.status).toBe(200)
    expect(preflight.headers.get('content-length')).toBe(String(original.length))
    expect(await preflight.text()).toBe('')
    expect((await stream(privateId, 'GET', newId('tnt'))).status).toBe(404)
    await expect(pool.query(`SELECT subject_id FROM core.audit_log WHERE tenant_id = $1 AND action = 'submission.sensitive_file_grant'`, [tenantId]))
      .resolves.toEqual([{ subject_id: submissionId }])
    const direct = await stream(privateId)
    expect(direct.status).toBe(200)
    expect(direct.headers.get('accept-ranges')).toBe('none')
    expect(direct.headers.get('content-disposition')).toContain('attachment;')
    expect(Buffer.from(await direct.arrayBuffer())).toEqual(original)
    await pool.query("UPDATE core.workspace_grants SET permissions = ARRAY['submissions:read'] WHERE tenant_id = $1 AND id = $2", [tenantId, grantId])
    expect((await stream(privateId)).status).toBe(404)
    await expect(pool.query(`
      SELECT subject_id, data FROM core.audit_log WHERE tenant_id = $1 AND action = 'submission.sensitive_file_grant'
    `, [tenantId])).resolves.toEqual([{ subject_id: submissionId, data: {} }, { subject_id: submissionId, data: {} }])
  }, { sensitivePhoto: true, cleanupStaging: true, scanFiles: true }))

test.runIf(databaseEnabled)('releases a restored draft attachment by file ID without removing its private bytes', { timeout: 20_000 }, () =>
  withUploadFixture(false, async ({ app, pool, storage, tenantId, token, sessionId, otherToken, otherSessionId }) => {
    const uploaded = await app.fetch(createRequest(token, 'attachment', 'notes.txt', 'text/plain', Buffer.from('file')))
    expect(uploaded.status).toBe(201)
    const fileId = uploaded.headers.get('X-WF-File-Id') ?? expect.unreachable('Missing attachment ID')
    const remove = (bearer: string, respondent: string) => app.fetch(new Request(`${origin}/api/public/v1/sessions/${respondent}/attachments/${fileId}`, {
      method: 'DELETE', headers: { Authorization: 'Bearer ' + bearer },
    }))
    expect((await remove(otherToken, otherSessionId)).status).toBe(404)
    expect((await remove(otherToken, sessionId)).status).toBe(401)
    expect((await remove(token, sessionId)).status).toBe(204)
    expect((await remove(token, sessionId)).status).toBe(204)
    const [stored] = await pool.query('SELECT storage_key, status FROM core.files WHERE tenant_id = $1 AND id = $2', [tenantId, fileId])
    expect(stored?.status).toBe('deleted')
    const key = typeof stored?.storage_key === 'string' ? stored.storage_key : expect.unreachable('Missing private storage key')
    expect(await storage.driver.head(key)).toEqual({ size: 4 })
  }))

test.runIf(databaseEnabled)('isolates respondent uploads and signed attachments across two organizations', { timeout: 20_000 }, () =>
  withUploadFixture(false, async ({ app, pool, database, tenantId, formId, token, sessionId, otherToken, cookie }) => {
    const foreignId = newId('tnt')
    const foreignWorkspace = newId('ws')
    const foreignForm = newId('frm')
    const versionId = newId('fv')
    await pool.query(`INSERT INTO core.tenants (id,slug,name,plan_id,status)
      SELECT $2,'foreign-upload','Foreign upload',plan_id,'active' FROM core.tenants WHERE id = $1`, [tenantId, foreignId])
    await pool.query("INSERT INTO core.workspaces (id,tenant_id,name) VALUES ($1,$2,'Foreign workspace')", [foreignWorkspace, foreignId])
    await pool.query(`INSERT INTO core.forms (id,tenant_id,workspace_id,slug,title,status,draft_schema,created_by)
      SELECT $3,$4,$5,'intake','Foreign intake','published',draft_schema,created_by FROM core.forms WHERE tenant_id = $1 AND id = $2`,
    [tenantId, formId, foreignForm, foreignId, foreignWorkspace])
    await pool.query(`INSERT INTO core.form_versions (id,tenant_id,form_id,version,schema,schema_hash,plugin_lock,draft_rev,published_by)
      SELECT $3,$4,$5,1,schema,schema_hash,plugin_lock,0,published_by FROM core.form_versions WHERE tenant_id = $1 AND form_id = $2`,
    [tenantId, formId, versionId, foreignId, foreignForm])
    await pool.query('UPDATE core.forms SET current_version_id = $3 WHERE tenant_id = $1 AND id = $2', [foreignId, foreignForm, versionId])
    const link = await identifyAccessLink(database, { tenantSlug: 'foreign-upload', slug: 'intake' }) ?? expect.unreachable('Expected the foreign fixture link')
    const foreign = await startRespondentSession({ database, location: link, expectedVersionId: versionId, now: new Date(),
      requestedLocale: null, acceptLanguage: null })
    if (foreign.kind !== 'started') expect.unreachable('Expected the foreign session')

    type Transfer = { path: string; method: string; token?: string; headers?: Record<string, string>; body?: string }
    const transfer = ({ path, method, token, headers, body }: Transfer) => app.fetch(new Request(origin + path, {
      method, headers: { 'Tus-Resumable': '1.0.0', ...(token && { Authorization: 'Bearer ' + token }), ...headers },
      ...(body !== undefined && { body }),
    }))
    const attachment = (respondent: string, fileId: string) => `/api/public/v1/sessions/${respondent}/attachments/${fileId}`
    const chunk = { 'Content-Type': 'application/offset+octet-stream', 'Content-Length': '3', 'Upload-Offset': '2' }
    const metadata = { 'Upload-Length': '5', 'Upload-Metadata': uploadMetadata('attachment', 'notes.txt', 'text/plain') }
    const uploadHeaders = { ...metadata, 'Content-Type': chunk['Content-Type'], 'Content-Length': '2' }
    async function begin(bearer: string, body: string) {
      const response = await transfer({ path: collection, method: 'POST', token: bearer, headers: uploadHeaders, body: body.slice(0, 2) })
      expect(response.status).toBe(201)
      expect(response.headers.get('Upload-Offset')).toBe('2')
      return response.headers.get('Location') ?? expect.unreachable('Expected an upload location')
    }
    const scopes = [
      { tenantId, token, sessionId, body: 'North' },
      { tenantId: foreignId, token: foreign.token, sessionId: foreign.session.id, body: 'South' },
    ] as const
    const uploads = await Promise.all(scopes.map(async scope => ({ ...scope, path: await begin(scope.token, scope.body) })))

    for (const path of [collection, ...uploads.map(upload => upload.path)]) {
      const options = await transfer({ path, method: 'OPTIONS' })
      expect(options.status).toBe(204)
      expect(options.headers.get('Tus-Version')).toBe('1.0.0')
      expect(options.headers.has('Upload-Offset')).toBe(false)
      expect(options.headers.has('Upload-Length')).toBe(false)
    }
    expect((await transfer({ path: collection, method: 'POST', headers: { ...metadata, Cookie: cookie } })).status).toBe(401)
    const completed = []
    for (const upload of uploads) {
      const foreignUpload = uploads.find(other => other.tenantId !== upload.tenantId) ?? expect.unreachable('Expected the other upload')
      for (const method of ['HEAD', 'PATCH', 'DELETE']) {
        const request = { path: upload.path, method, ...(method === 'PATCH' && { headers: chunk, body: upload.body.slice(2) }) }
        expect((await transfer(request)).status).toBe(401)
        for (const unrelatedProof of [otherToken, foreignUpload.token]) {
          expect((await transfer({ ...request, token: unrelatedProof })).status).toBe(404)
        }
      }
      const offset = await transfer({ path: upload.path, method: 'HEAD', token: upload.token })
      expect(offset.status).toBe(200)
      expect(offset.headers.get('Upload-Offset')).toBe('2')
      const wrote = await transfer({ path: upload.path, method: 'PATCH', token: upload.token, headers: chunk, body: upload.body.slice(2) })
      expect(wrote.status).toBe(204)
      expect(wrote.headers.get('Upload-Offset')).toBe('5')
      const fileId = wrote.headers.get('X-WF-File-Id') ?? expect.unreachable('Expected the completed file identifier')
      const filePath = attachment(upload.sessionId, fileId)
      const ownerProof = { Authorization: 'Bearer ' + upload.token }
      const grant = await app.fetch(new Request(origin + filePath + '/url', { headers: ownerProof }))
      expect(grant.status).toBe(200)
      const { url } = linkResponse.parse(await grant.json())
      expect(new URL(url).pathname).toBe('/files/' + fileId)
      const bare = new URL(url)
      bare.search = ''
      for (const method of ['GET', 'HEAD']) expect((await app.fetch(new Request(bare, { method }))).status).toBe(404)
      const head = await app.fetch(new Request(url, { method: 'HEAD' }))
      expect(head.status).toBe(200)
      expect(head.headers.get('Content-Length')).toBe('5')
      expect(await head.text()).toBe('')
      const file = await app.fetch(new Request(url))
      expect(file.status).toBe(200)
      expect(file.headers.get('Cache-Control')).toBe('private, no-store')
      expect(await file.text()).toBe(upload.body)
      completed.push({ ...upload, fileId, filePath, url, ownerProof })
    }
    for (const current of completed) {
      const other = completed.find(file => file.tenantId !== current.tenantId) ?? expect.unreachable('Expected the other file')
      for (const [method, suffix] of [['GET', '/url'], ['DELETE', '']] as const) {
        for (const headers of [{ Cookie: cookie }, { Authorization: 'Bearer ' + otherToken }, other.ownerProof]) {
          expect((await app.fetch(new Request(origin + current.filePath + suffix, { method, headers }))).status).toBe(401)
        }
        expect((await app.fetch(new Request(origin + attachment(other.sessionId, current.fileId) + suffix, {
          method, headers: other.ownerProof,
        }))).status).toBe(404)
      }
      const unrelatedGrant = new URL(current.url)
      unrelatedGrant.pathname = new URL(other.url).pathname
      for (const method of ['GET', 'HEAD']) expect((await app.fetch(new Request(unrelatedGrant, { method }))).status).toBe(404)
      const canceled = await begin(current.token, current.body)
      expect((await transfer({ path: canceled, method: 'DELETE', token: current.token })).status).toBe(204)
      expect((await transfer({ path: canceled, method: 'HEAD', token: current.token })).status).toBe(410)
    }
    for (const current of completed) {
      expect(await (await app.fetch(new Request(current.url))).text()).toBe(current.body)
      expect((await app.fetch(new Request(origin + current.filePath, { method: 'DELETE', headers: current.ownerProof }))).status).toBe(204)
      for (const method of ['GET', 'HEAD']) expect((await app.fetch(new Request(current.url, { method }))).status).toBe(404)
    }
  }))

test.runIf(databaseEnabled)('keeps the previous signature until a valid same-field replacement finishes', { timeout: 20_000 }, () =>
  withUploadFixture(false, async ({ app, pool, storage, tenantId, token, otherToken }) => {
    const capture = (name: string, bytes = png, replace?: string) => app.fetch(createRequest(token, 'sign', name, 'image/png', bytes, replace))
    const first = await capture('signature.png')
    expect(first.status).toBe(201)
    const originalId = first.headers.get('X-WF-File-Id') ?? expect.unreachable('Missing original signature')
    expect((await capture('duplicate.png')).status).toBe(413)
    expect((await app.fetch(createRequest(token, 'sketch', 'drawing.png', 'image/png', png, originalId))).status).toBe(404)
    expect((await app.fetch(createRequest(otherToken, 'sign', 'signature.png', 'image/png', png, originalId))).status).toBe(404)
    expect((await app.fetch(createRequest(token, 'attachment', 'file.png', 'image/png', png, originalId))).status).toBe(422)
    expect((await capture('rejected.png', Buffer.from('%PDF-1.6'), originalId)).status).toBe(422)
    const state = async () => (await pool.query('SELECT status, storage_key FROM core.files WHERE tenant_id = $1 AND id = $2', [tenantId, originalId]))[0]
    expect((await state())?.status).toBe('clean')
    const replacement = await capture('replacement.png', png, originalId)
    expect(replacement.status).toBe(201)
    expect(replacement.headers.get('X-WF-File-Id')).not.toBe(originalId)
    const previous = await state()
    expect(previous?.status).toBe('deleted')
    const key = typeof previous?.storage_key === 'string' ? previous.storage_key : expect.unreachable('Missing original path')
    expect(await storage.driver.head(key)).toEqual({ size: original.length })
    expect((await app.fetch(createRequest(token, 'sketch', 'drawing.png', 'image/png', png))).status).toBe(201)
  }))

async function storedUpload(pool: DatabasePool, tenantId: string, fileId: string) {
  const [record] = await pool.query(`
    SELECT u.id, f.storage_key, f.sha256, u.staged_deleted_at FROM core.files f
    JOIN core.uploads u ON u.tenant_id = f.tenant_id AND u.file_id = f.id WHERE f.tenant_id = $1 AND f.id = $2
  `, [tenantId, fileId])
  if (typeof record?.storage_key !== 'string' || typeof record.id !== 'string') return expect.unreachable('Missing stored fixture')
  return { id: record.id, sha256: record.sha256, staged_deleted_at: record.staged_deleted_at, canonical: record.storage_key, staged: record.storage_key.replace(/fil_[^/]+$/u, record.id) }
}

test.runIf(databaseEnabled)('removes the duplicate after the canonical upload transaction commits', { timeout: 20_000 }, () =>
  withUploadFixture(false, async ({ app, pool, database, storage, tenantId, token }) => {
    const response = await app.fetch(createRequest(token, 'photo', 'ready.png', 'image/png', png))
    expect(response.status).toBe(201)
    const id = response.headers.get('X-WF-File-Id') ?? expect.unreachable('Missing clean file')
    const record = await storedUpload(pool, tenantId, id)
    expect(record.staged_deleted_at).toBeInstanceOf(Date)
    expect(record.sha256).toBe(createHash('sha256').update(original).digest('hex'))
    expect(await storage.driver.head(record.staged)).toBeNull()
    expect(Buffer.from(await new Response(await storage.driver.get(record.canonical)).arrayBuffer())).toEqual(original)
    const cleanup = createUploadStagingCleanup(database, storage)
    await cleanup(tenantId, record.id)
    expect((await storedUpload(pool, tenantId, id)).staged_deleted_at).toEqual(record.staged_deleted_at)
  }, { cleanupStaging: true }))

test.runIf(databaseEnabled)('retains the original until the verified canonical object is present and the queue retries', { timeout: 30_000 }, () =>
  withUploadFixture(false, async ({ app, pool, database, databaseUrl, storage, tenantId, token }) => {
    const response = await app.fetch(createRequest(token, 'photo', 'ready.png', 'image/png', png))
    const id = response.headers.get('X-WF-File-Id') ?? expect.unreachable('Missing clean file')
    const record = await storedUpload(pool, tenantId, id)
    const cleanup = createUploadStagingCleanup(database, storage)
    await storage.driver.delete(record.canonical)
    await expect(cleanup(tenantId, record.id)).rejects.toThrow('The verified private file is unavailable')
    expect(await storage.driver.head(record.staged)).toEqual({ size: png.length })
    expect((await storedUpload(pool, tenantId, id)).staged_deleted_at).toBeNull()
    await storage.driver.put(record.canonical, new Response(original).body ?? expect.unreachable(), { size: original.length, mime: 'image/png' })
    const name = 'core.files.removeCompletedStaging'
    const queue = new PostgresJobQueue(databaseUrl, () => {})
    try {
      await queue.start()
      const stop = await startUploadStagingCleanupWorker(database, queue, storage, () => {})
      try {
        expect(await pool.query('SELECT cron, timezone FROM pgboss.schedule WHERE name = $1', [name]))
          .toEqual([{ cron: '*/15 * * * *', timezone: 'UTC' }])
        const job = await queue.send(name, { kind: 'cron' }, { singletonKey: 'staged-cleanup-fixture', retryLimit: 0 })
        expect(job).toBeTruthy()
        await expect.poll(async () => (await pool.query('SELECT state FROM pgboss.job WHERE name = $1 AND id = $2', [name, job]))[0]?.state,
          { timeout: 5000 }).toBe('completed')
        expect(await storage.driver.head(record.staged)).toBeNull()
        expect(await storage.driver.head(record.canonical)).toEqual({ size: original.length })
        expect((await storedUpload(pool, tenantId, id)).staged_deleted_at).toBeInstanceOf(Date)
      } finally { await stop() }
    } finally { await queue.close() }
  }))

test.runIf(databaseEnabled)('runs optional orphan cleanup only after both deadlines and protects locked and durable files', { timeout: 40_000 }, () =>
  withUploadFixture(false, async ({ app, pool, database, databaseUrl, storage, storageRoot, tenantId, issue }) => {
    const selected = {
      name: 's3', driver: createLocalStorage(join(storageRoot, 'secondary')), additional: new Map([[storage.name, storage]]),
    }
    async function storedFixture(uploadHours: number, sessionHours: number, durable = false) {
      const { token, sessionId } = await issue()
      const uploaded = await app.fetch(createRequest(token, 'attachment', 'notes.txt', 'text/plain', Buffer.from('file')))
      expect(uploaded.status).toBe(201)
      const fileId = uploaded.headers.get('X-WF-File-Id') ?? expect.unreachable('Missing file fixture')
      const record = await storedUpload(pool, tenantId, fileId)
      await pool.query(`UPDATE core.respondent_sessions SET started_at = now() - interval '5 days',
        now_anchor = now() - interval '5 days', last_seen_at = now() - interval '5 days', expires_at = now() - make_interval(hours => $3::int)
        WHERE tenant_id = $1 AND id = $2`, [tenantId, sessionId, sessionHours])
      await pool.query('UPDATE core.uploads SET expires_at = now() - make_interval(hours => $3::int) WHERE tenant_id = $1 AND id = $2',
        [tenantId, record.id, uploadHours])
      if (durable) await pool.query("UPDATE core.files SET owner_type = 'submission', owner_id = 'durable-record' WHERE tenant_id = $1 AND id = $2", [tenantId, fileId])
      return { ...record, fileId, sessionId }
    }
    const expired = await storedFixture(25, 25)
    const recentUpload = await storedFixture(23, 25)
    const recentSession = await storedFixture(25, 23)
    const durable = await storedFixture(25, 25, true)
    const referenced = await storedFixture(25, 25)
    await pool.query('CREATE TABLE core.fixture_file_reference (file_id text REFERENCES core.files(id) DEFERRABLE INITIALLY DEFERRED)')
    await pool.query('INSERT INTO core.fixture_file_reference (file_id) VALUES ($1)', [referenced.fileId])
    const name = 'core.files.removeOrphanUploads'
    const queue = new PostgresJobQueue(databaseUrl, () => {})
    const schedules = () => pool.query('SELECT cron, timezone FROM pgboss.schedule WHERE name = $1', [name])
    const rows = () => pool.query('SELECT id FROM core.files WHERE tenant_id = $1 ORDER BY id', [tenantId])
    async function tick(key: string) {
      const job = await queue.send(name, { kind: 'cron' }, { singletonKey: key, retryLimit: 0 })
      expect(job).toBeTruthy()
      await expect.poll(async () => (await pool.query('SELECT state FROM pgboss.job WHERE name = $1 AND id = $2', [name, job]))[0]?.state,
        { timeout: 6000 }).toBe('completed')
    }
    try {
      await queue.start()
      const inactive = await startOrphanUploadCleanupWorker(database, queue, selected, false, () => {})
      expect(await schedules()).toEqual([])
      expect(await rows()).toHaveLength(5)
      await inactive()
      const active = await startOrphanUploadCleanupWorker(database, queue, selected, true, () => {})
      try {
        expect(await schedules()).toEqual([{ cron: '30 4 * * *', timezone: 'UTC' }])
        await pool.query("UPDATE core.tenants SET db_target = 'dedicated:fixture' WHERE id = $1", [tenantId])
        await tick('moved-fixture')
        expect(await rows()).toHaveLength(5)
        expect(await storage.driver.head(expired.staged)).toEqual({ size: 4 })
        expect(await storage.driver.head(expired.canonical)).toEqual({ size: 4 })
        await pool.query("UPDATE core.tenants SET db_target = 'shared' WHERE id = $1", [tenantId])
        await pool.transaction(async tx => {
          await tx.query('SELECT id FROM core.respondent_sessions WHERE tenant_id = $1 AND id = $2 FOR UPDATE', [tenantId, expired.sessionId])
          await tick('locked-fixture')
          expect(await rows()).toHaveLength(5)
          expect(await storage.driver.head(expired.canonical)).toEqual({ size: 4 })
        })
        await tick('eligible-fixture')
        await tick('repeated-fixture')
        expect(await rows()).toEqual([recentUpload, recentSession, durable, referenced].map(record => ({ id: record.fileId })).sort((a, b) => a.id.localeCompare(b.id)))
        expect(await pool.query('SELECT id FROM core.uploads WHERE tenant_id = $1 AND id = $2', [tenantId, expired.id])).toEqual([])
        expect(await storage.driver.head(expired.staged)).toBeNull()
        expect(await storage.driver.head(expired.canonical)).toBeNull()
        for (const record of [recentUpload, recentSession, durable, referenced]) {
          expect(await storage.driver.head(record.staged)).toEqual({ size: 4 })
          expect(await storage.driver.head(record.canonical)).toEqual({ size: 4 })
        }
        expect(await pool.query('SELECT id FROM core.respondent_sessions WHERE tenant_id = $1 AND id = $2', [tenantId, expired.sessionId]))
          .toEqual([{ id: expired.sessionId }])
      } finally { await active() }
      const disabled = await startOrphanUploadCleanupWorker(database, queue, selected, false, () => {})
      expect(await schedules()).toEqual([])
      await disabled()
    } finally { await queue.close() }
  }))

function interruptPart(url: string, headers: Readonly<Record<string, string>>, chunkSize: number): Promise<void> {
  return new Promise((resolve, reject) => {
    const request = nodeRequest(url, { method: 'PATCH', headers: { ...headers, 'Content-Length': String(chunkSize) } })
    request.once('error', error => {
      if ('code' in error && error.code === 'ECONNRESET') resolve()
      else reject(error)
    })
    request.write(Buffer.alloc(128 * 1024, 0x7f), () => request.destroy())
  })
}

test.runIf(databaseEnabled && process.env.WRONGFORM_UPLOAD_1G_TEST === '1')('resumes 1 GiB after losing the HTTP connection mid-part', { timeout: 180_000 }, () =>
  withUploadFixture(false, async ({ app, pool, storage, tenantId, token }) => {
    const server = await startServer({
      mode: 'api', http: { app, hostname: '127.0.0.1', port: 0 },
      kernel: { jobs: { async startWorker() {} }, async stop() {} }, async closeInfrastructure() {},
    })
    try {
      const gb = 1024 ** 3
      const partSize = 8 * 1024 ** 2
      const authorization = { Authorization: 'Bearer ' + token, 'Tus-Resumable': '1.0.0' }
      const base = `http://127.0.0.1:${server.address?.port}`
      const start = await fetch(base + collection, { method: 'POST', headers: {
        ...authorization, 'Upload-Length': String(gb), 'Upload-Metadata': uploadMetadata('attachment', 'test.bin', 'application/octet-stream'),
      } })
      expect(start.status).toBe(201)
      const url = base + (start.headers.get('Location') ?? expect.unreachable('Missing transfer location'))
      const expected = createHash('sha256')
      let fileId: string | null = null
      for (let offset = 0; offset < gb; offset += partSize) {
        const headers = { ...authorization, 'Content-Type': 'application/offset+octet-stream', 'Upload-Offset': String(offset) }
        if (offset === gb / 2) {
          await interruptPart(url, headers, partSize)
          const head = await fetch(url, { method: 'HEAD', headers: authorization })
          expect(head.status).toBe(200)
          expect(head.headers.get('Upload-Offset')).toBe(String(offset))
        }
        const bytes = Buffer.alloc(partSize, offset / partSize)
        expected.update(bytes)
        const part = await fetch(url, { method: 'PATCH', headers, body: bytes })
        expect(part.status).toBe(204)
        expect(part.headers.get('Upload-Offset')).toBe(String(offset + partSize))
        fileId = part.headers.get('X-WF-File-Id')
      }
      if (fileId === null) return expect.unreachable('Missing sealed file')
      const [stored] = await pool.query('SELECT storage_key, sha256 FROM core.files WHERE tenant_id = $1 AND id = $2', [tenantId, fileId])
      expect(stored?.sha256).toBe(expected.digest('hex'))
      const storageKey = typeof stored?.storage_key === 'string' ? stored.storage_key : expect.unreachable('Missing sealed storage path')
      expect(await storage.driver.head(storageKey)).toEqual({ size: gb })
      const position = gb / 2 - 1
      const range = await storage.driver.get(storageKey, { start: position, end: position + 1 })
      expect(Buffer.from(await new Response(range).arrayBuffer())).toEqual(Buffer.from([63, 64]))
    } finally { await server.stop() }
  }))

test.runIf(databaseEnabled)('scans an assigned private attachment using its primary encryption key', { timeout: 25_000 }, async () => {
  await withTestDatabase(async ({ pool: source }) => {
    await withTestDatabase(async ({ pool: target }) => {
      await Promise.all([runCoreMigrations(source), runCoreMigrations(target)])
      const masterKey = Buffer.alloc(32, 63)
      const { database: primary, tenantId } = await seedRealtimeForm(source, masterKey)
      await source.query("UPDATE core.tenants SET db_target = 'dedicated:scan-fixture' WHERE id = $1", [tenantId])
      await target.query("INSERT INTO core.plans (id,name,limits) VALUES ('assigned','Assigned','{}')")
      await target.query("INSERT INTO core.tenants (id,slug,name,plan_id,status) VALUES ($1,'assigned','Assigned','assigned','active')", [tenantId])
      await target.query("INSERT INTO core.dedicated_database_owner (tenant_id, target_ref) VALUES ($1,'scan-fixture')", [tenantId])
      const database = identityDatabase(target)
      const directory = await mkdtemp(join(tmpdir(), 'wrongform-assigned-file-scan-'))
      const kernel = await createWrongformKernel({ directory, database: primary, plugins: [], hookLogger: { warn() {}, error() {} } })
      try {
        const storage = { name: 'local', driver: createLocalStorage(directory) }
        const keys = new TenantResponseKeyStore(new ResponseKeyRing(1, [{ version: 1, key: masterKey }]))
        const protection = createProtectedFileContent(keys)
        const owner = { ownerType: 'template', ownerId: newId('frm'), mime: 'image/png', size: original.length }
        const fileId = newId('fil')
        const storageKey = `t/${tenantId}/2026/03/${fileId}`
        const { sha256, contentKeyVersion } = await primary.withTenant(tenantId, tx => protection.save(tx, storage.driver, tenantId,
          { fileId, storageKey, size: owner.size, mime: owner.mime }, new Response(original).body ?? expect.unreachable()))
        await target.query('INSERT INTO core.file_key_references (tenant_id, version) VALUES ($1,$2)', [tenantId, contentKeyVersion])
        await database.withTenant(tenantId, tx => tx.query(`INSERT INTO core.files
          (id,tenant_id,adapter,storage_key,name,mime,size,sha256,status,owner_type,owner_id,content_key_version,scan)
          VALUES ($1,$2,'local',$3,'private.png',$4,$5,$6,'quarantined',$7,$8,$9,'{"state":"pending"}')`,
        [fileId, tenantId, storageKey, owner.mime, owner.size, sha256, owner.ownerType, owner.ownerId, contentKeyVersion]))
        const scan = vi.fn(async (body: ReadableStream<Uint8Array>) => {
          expect(Buffer.from(await new Response(body).arrayBuffer())).toEqual(original)
          return { clean: true }
        })
        registerFileScan({ consumers: kernel.events.consumers, storage, protection, scan })
        const outbox = new Outbox(database, kernel.events.catalog)
        const processor = new EventProcessor(outbox, kernel.events.consumers, undefined, primary)
        const emit = () => outbox.transaction({ tenantId, requestId: fileId, actor: { kind: 'system' }, now: new Date() },
          tx => tx.emit('file.scan_requested', owner, { subject: { type: 'file', id: fileId } }))
        const event = await emit()
        expect(await processor.consume('core.scan-file', event)).toBe('consumed')
        expect(await processor.consume('core.scan-file', event)).toBe('duplicate')
        expect(scan).toHaveBeenCalledOnce()
        const [file] = await target.query('SELECT status, scan FROM core.files WHERE tenant_id = $1 AND id = $2', [tenantId, fileId])
        expect(file).toMatchObject({ status: 'clean', scan: { state: 'clean' } })
        expect(await target.query('SELECT version FROM core.encryption_keys WHERE tenant_id = $1', [tenantId])).toEqual([])
        expect(await source.query('SELECT id FROM core.files WHERE tenant_id = $1', [tenantId])).toEqual([])
        expect(await target.query("SELECT id FROM core.outbox WHERE tenant_id = $1 AND type = 'file.accepted'", [tenantId])).toHaveLength(1)
      } finally { await kernel.stop(); await rm(directory, { recursive: true, force: true }) }
    })
  })
})

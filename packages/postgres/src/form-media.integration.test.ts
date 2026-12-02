import { createHash } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { crc32 } from 'node:zlib'
import { createIdentitySessions, createWrongformKernel, emptySchema, newId, runCoreMigrations } from '@wrongform/kernel'
import { createFileAccessRoutes, createFormMediaRoutes, createHttpApp, createLocalStorage, createSessionAuthenticator } from '@wrongform/server'
import { expect, test } from 'vitest'
import { seedRealtimeForm } from './draft-realtime-test-fixture.js'
import { withTestDatabase } from './test-database.js'

const origin = 'https://forms.example.test'
const fixedPng = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAMAAAACCAIAAAASFvFNAAAAFUlEQVR4nGOUDJrMwMDAwMDAxAADABGeAQJHeJcBAAAAAElFTkSuQmCC', 'base64')
const metadata = Buffer.from('eXIfsynthetic author metadata')
const taggedPng = Buffer.concat([fixedPng.subarray(0, 33), Buffer.alloc(4), metadata, Buffer.alloc(4), fixedPng.subarray(33)])
taggedPng.writeUInt32BE(metadata.length - 4, 33)
taggedPng.writeUInt32BE(crc32(metadata), 37 + metadata.length)

const databaseEnabled = process.env.WRONGFORM_DATABASE_TESTS === '1'
test.runIf(databaseEnabled)('sanitizes authored media and limits listing and preview to the form workspace', { timeout: 20_000 }, async () => {
  const root = await mkdtemp(join(tmpdir(), 'wrongform-form-media-'))
  try { await withTestDatabase(async ({ pool }) => {
    await runCoreMigrations(pool)
    const masterKey = Buffer.alloc(32, 127)
    const { database, tenantId, formId, cookie, csrfToken, roleId } = await seedRealtimeForm(pool, masterKey)
    const otherForm = newId('frm')
    const otherWorkspace = newId('ws')
    await pool.query(`INSERT INTO core.workspaces (id, tenant_id, name) VALUES ($1,$2,'Elsewhere')`, [otherWorkspace, tenantId])
    await pool.query(`INSERT INTO core.forms (id, tenant_id, workspace_id, title, slug, status, draft_schema, created_by)
      SELECT $3, tenant_id, $4, 'Other form', 'other-form', 'draft', $5::jsonb, created_by
      FROM core.forms WHERE tenant_id = $1 AND id = $2`, [tenantId, formId, otherForm, otherWorkspace, emptySchema('en')])
    const kernel = await createWrongformKernel({ directory: process.cwd(), database, plugins: [], hookLogger: { warn() {}, error() {} },
      enabledPluginIds: () => new Set(['media-fixture']) })
    try {
      kernel.hooks.on({ id: 'media-fixture', trust: 'core' }, 'file.beforeAccept', input => {
        expect(input.owner.type).toBe('form_media')
        expect(input.file.size).toBe(fixedPng.length)
        if (input.file.name === 'wait.png') return { action: 'quarantine' }
        if (input.file.name === 'reject.png') return { action: 'reject', reason: 'fixture' }
        return { action: 'accept' }
      })
      const storage = { name: 'local', driver: createLocalStorage(root) }
      const authorization = kernel.authorization ?? expect.unreachable('Missing tenant authorization')
      const authenticate = createSessionAuthenticator({ sessions: createIdentitySessions(database, { masterKey }),
        resolvePermissions: authorization.resolvePermissions })
      const context = { database, kernel, storage, masterKey, publicUrl: origin }
      const app = createHttpApp({ version: '1.0.0', readiness: { postgres: () => true, migrations: () => true, criticalPlugins: () => true },
        security: { requests: kernel.requests, authenticate }, routes: [...createFileAccessRoutes(context), ...createFormMediaRoutes(context)] })
      const base = `${origin}/api/v1/forms/${formId}/media`
      const get = (url: string) => app.fetch(new Request(url, { headers: { Cookie: cookie } }))
      const upload = (name: string, source: Uint8Array = taggedPng, key?: string) => app.fetch(new Request(base, {
        method: 'POST', headers: { Cookie: cookie, 'X-WF-CSRF': csrfToken, 'Content-Type': 'image/png',
          'X-WF-Filename': encodeURIComponent(name), ...(key && { 'Idempotency-Key': key }) }, body: new Uint8Array(source),
      }))
      expect((await app.fetch(new Request(base))).status).toBe(401)
      const uploaded = await upload('çizim.png', taggedPng, 'media-1')
      expect(uploaded.status).toBe(201)
      const { file, status } = await uploaded.json() as { file: { fileId: string; name: string; mime: string; size: number }; status: string }
      expect(status).toBe('clean')
      expect(file).toMatchObject({ name: 'çizim.png', mime: 'image/png', size: fixedPng.length })
      expect(await (await upload('çizim.png', taggedPng, 'media-1')).json()).toEqual({ file, status })
      expect((await upload('new.png', taggedPng, 'media-1')).status).toBe(409)
      const [saved] = await pool.query(`SELECT sha256, owner_type, respondent_session_id FROM core.files WHERE tenant_id = $1 AND id = $2`,
        [tenantId, file.fileId])
      expect(saved).toEqual({ sha256: createHash('sha256').update(fixedPng).digest('hex'), owner_type: 'form_media', respondent_session_id: null })
      const impostor = await upload('notes.png', Buffer.from('%PDF-1.6 harmless fixture'))
      expect(impostor.status).toBe(422)
      expect((await upload('large.png', new Uint8Array(8 * 1024 ** 2 + 1))).status).toBe(413)
      expect((await upload('reject.png')).status).toBe(422)
      expect(await (await upload('wait.png')).json()).toMatchObject({ status: 'quarantined' })
      expect(await (await get(base)).json()).toEqual({ items: [file], nextCursor: null })
      const preview = await get(`${base}/${file.fileId}/url`)
      expect(preview.status).toBe(200)
      const { url } = await preview.json() as { url: string }
      const response = await app.fetch(new Request(url))
      expect(response.status).toBe(200)
      expect(response.headers.get('Content-Disposition')).toMatch(/^inline;/u)
      expect(Buffer.from(await response.arrayBuffer())).toEqual(fixedPng)
      expect((await get(`${origin}/api/v1/forms/${otherForm}/media/${file.fileId}/url`)).status).toBe(404)
      await pool.query(`UPDATE core.roles SET permissions = ARRAY['forms:read'] WHERE tenant_id = $1 AND id = $2`, [tenantId, roleId])
      expect((await upload('forbidden.png')).status).toBe(403)
      expect(await (await get(base)).json()).toEqual({ items: [file], nextCursor: null })
      const events = await pool.query(`SELECT type, COUNT(*)::int AS count FROM core.outbox
        WHERE tenant_id = $1 AND type LIKE 'file.%' GROUP BY type ORDER BY type`, [tenantId])
      expect(events).toEqual([{ type: 'file.accepted', count: 1 }, { type: 'file.uploaded', count: 2 }])
    } finally { await kernel.stop() }
  }) } finally { await rm(root, { recursive: true, force: true }) }
})

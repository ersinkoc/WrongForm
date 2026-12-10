import { createHash } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { crc32 } from 'node:zlib'
import { v } from '@oxog/vld'
import { createIdentitySessions, createWrongformKernel, emptySchema, newId, runCoreMigrations } from '@wrongform/kernel'
import type { DatabasePool, TenantContentRouter } from '@wrongform/kernel'
import { createFileAccessRoutes, createFormMediaRoutes, createFormRoutes, createHttpApp, createLocalStorage, createRespondentMediaRoute, createSessionAuthenticator, createThemeMediaRoutes, createThemeRoutes, identifyAccessLink, startRespondentSession } from '@wrongform/server'
import { expect, test } from 'vitest'
import { seedRealtimeForm } from './draft-realtime-test-fixture.js'
import { identityDatabase } from './identity-test-fixture.js'
import { withTestDatabase } from './test-database.js'

const origin = 'https://forms.example.test'
const fixedPng = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAMAAAACCAIAAAASFvFNAAAAFUlEQVR4nGOUDJrMwMDAwMDAxAADABGeAQJHeJcBAAAAAElFTkSuQmCC', 'base64')
const metadata = Buffer.from('eXIfsynthetic author metadata')
const taggedPng = Buffer.concat([fixedPng.subarray(0, 33), Buffer.alloc(4), metadata, Buffer.alloc(4), fixedPng.subarray(33)])
taggedPng.writeUInt32BE(metadata.length - 4, 33)
taggedPng.writeUInt32BE(crc32(metadata), 37 + metadata.length)

const databaseEnabled = process.env.WRONGFORM_DATABASE_TESTS === '1'
const streamMedia = { 'X-WF-Media-Transport': 'stream' }
test.runIf(databaseEnabled).each(['shared', 'assigned'] as const)(
  'keeps uploaded theme images private and attaches only clean images owned by that theme (%s)', { timeout: 25_000 }, async mode => {
    await withTestDatabase(async ({ pool: authority }) => {
      if (mode === 'shared') await exerciseThemeMedia(authority, authority)
      else await withTestDatabase(async ({ pool }) => exerciseThemeMedia(pool, authority))
    })
  })

async function exerciseThemeMedia(pool: DatabasePool, authority: DatabasePool) {
  await runCoreMigrations(authority)
  const masterKey = Buffer.alloc(32, 132)
  const { database, tenantId, formId, cookie, csrfToken, roleId } = await seedRealtimeForm(authority, masterKey)
  let content: Pick<TenantContentRouter, 'read' | 'write'> | undefined
  if (pool !== authority) {
    await runCoreMigrations(pool)
    const [form] = await authority.query('SELECT workspace_id FROM core.forms WHERE tenant_id = $1 AND id = $2', [tenantId, formId])
    const workspaceId = v.string().parse(form?.workspace_id)
    await authority.query("UPDATE core.tenants SET db_target = 'dedicated:theme-fixture' WHERE id = $1", [tenantId])
    await pool.query("INSERT INTO core.plans (id,name,limits) VALUES ('realtime-test','Assigned','{}')")
    await pool.query("INSERT INTO core.tenants (id,slug,name,plan_id,status) VALUES ($1,'assigned','Assigned','realtime-test','active')", [tenantId])
    await pool.query("INSERT INTO core.workspaces (id,tenant_id,name) VALUES ($1,$2,'Assigned')", [workspaceId, tenantId])
    await pool.query(`INSERT INTO core.forms (id,tenant_id,workspace_id,slug,title,status,draft_schema,created_by)
      VALUES ($1,$2,$3,'assigned-form','Assigned form','draft',$4,'fixture')`, [formId, tenantId, workspaceId, emptySchema('en')])
    const target = identityDatabase(pool)
    content = { read: (id, _, run) => target.withTenant(id, run, { snapshot: true }),
      write: (id, _, run) => target.withTenant(id, run) }
  }
  const themes = origin + '/api/v1/themes'
  const root = await mkdtemp(join(tmpdir(), 'wrongform-theme-media-'))
  try {
    let theme: string
    const kernel = await createWrongformKernel({ directory: process.cwd(), database, plugins: [], hookLogger: { warn() {}, error() {} },
      enabledPluginIds: () => new Set(['media-fixture']) })
    try {
      kernel.hooks.on({ id: 'media-fixture', trust: 'core' }, 'file.beforeAccept', input => {
        expect(input.owner.type).toBe('theme')
        expect(input.owner.id).toBe(theme)
        expect(input.file.size).toBe(fixedPng.length)
        return { action: input.file.name === 'scan.png' ? 'quarantine' : 'accept' }
      })
      const { resolvePermissions } = kernel.authorization ?? expect.unreachable('Missing tenant authorization')
      const authenticate = createSessionAuthenticator({ sessions: createIdentitySessions(database, { masterKey }), resolvePermissions })
      const storage = { name: 'local', driver: createLocalStorage(root) }
      const context = { database, kernel, storage, masterKey, publicUrl: origin, ...(content && { content }) }
      const app = createHttpApp({ version: '1.0.0', readiness: { postgres: () => true, migrations: () => true, criticalPlugins: () => true },
        security: { requests: kernel.requests, authenticate },
        routes: [...createThemeRoutes(kernel, content), ...createThemeMediaRoutes(context), ...createFileAccessRoutes(context), ...createFormRoutes(kernel, content)] })
      const get = (url: string, headers?: Record<string, string>) => app.fetch(new Request(url, { headers: { Cookie: cookie, ...headers } }))
      expect((await get(themes)).status).toBe(403)
      await authority.query("UPDATE core.roles SET permissions = array_append(permissions, 'themes:manage') WHERE tenant_id = $1 AND id = $2", [tenantId, roleId])
      const create = (name: string) => app.fetch(new Request(themes, { method: 'POST',
        headers: { Cookie: cookie, 'X-WF-CSRF': csrfToken, 'Content-Type': 'application/json', 'Idempotency-Key': name },
        body: JSON.stringify({ name, tokens: {}, customCss: null }) }))
      const first = await create('Theme')
      expect(first.status).toBe(201)
      const created = v.object({ id: v.string() }).parse(await first.json())
      theme = created.id
      expect(v.object({ id: v.string() }).parse(await (await create('Theme')).json())).toEqual(created)
      const { id: other } = v.object({ id: v.string() }).parse(await (await create('Other')).json())
      if (content) expect(await authority.query('SELECT id FROM core.themes WHERE tenant_id = $1', [tenantId])).toEqual([])
      const settings = themes + '/' + theme
      const base = settings + '/media'
      const upload = (name: string, key: string) => app.fetch(new Request(base, { method: 'POST',
        headers: { Cookie: cookie, 'X-WF-CSRF': csrfToken, 'Content-Type': 'image/png',
          'X-WF-Filename': encodeURIComponent(name), 'Idempotency-Key': key }, body: new Uint8Array(taggedPng) }))
      const patch = (url: string, etag: string, input: object) => app.fetch(new Request(url, { method: 'PATCH',
        headers: { Cookie: cookie, 'X-WF-CSRF': csrfToken, 'Content-Type': 'application/json', 'If-Match': etag }, body: JSON.stringify(input) }))
      const etag = (response: Response) => response.headers.get('etag') ?? expect.unreachable('Missing theme revision')
      const result = await upload('logo.png', 'logo')
      expect(result.status).toBe(201)
      const uploaded = await result.json() as { file: { fileId: string; size: number }; status: string }
      expect(uploaded).toMatchObject({ file: { name: 'logo.png', size: fixedPng.length }, status: 'clean' })
      expect(await (await upload('logo.png', 'logo')).json()).toEqual(uploaded)
      const pending = await (await upload('scan.png', 'scan')).json() as { file: { fileId: string }; status: string }
      expect(pending.status).toBe('quarantined')
      expect(await (await get(base)).json()).toEqual({ items: [uploaded.file], nextCursor: null })
      const previewPath = `${base}/${uploaded.file.fileId}/url`
      const streamed = await get(previewPath, streamMedia)
      expect(streamed.status).toBe(200)
      expect(streamed.headers.get('Content-Type')).toBe('image/png')
      expect(streamed.headers.get('Cache-Control')).toContain('no-store')
      expect(Buffer.from(await streamed.arrayBuffer())).toEqual(fixedPng)
      expect((await get(`${base}/${pending.file.fileId}/url`, streamMedia)).status).toBe(404)
      const preview = await get(previewPath)
      const { url } = await preview.json() as { url: string }
      const download = await app.fetch(new Request(url))
      expect(download.status).toBe(200)
      expect(Buffer.from(await download.arrayBuffer())).toEqual(fixedPng)
      const otherSettings = `${origin}/api/v1/themes/${other}`
      expect((await get(`${otherSettings}/media/${uploaded.file.fileId}/url`)).status).toBe(404)
      expect((await get(`${otherSettings}/media/${uploaded.file.fileId}/url`, streamMedia)).status).toBe(404)
      expect((await patch(otherSettings, etag(await get(otherSettings)), { logoFileId: uploaded.file.fileId })).status).toBe(422)
      const current = etag(await get(settings))
      expect((await patch(settings, current, { logoFileId: pending.file.fileId })).status).toBe(422)
      const tokens = { layout: { background: { kind: 'image', value: uploaded.file.fileId } } }
      const assigned = await patch(settings, current, { logoFileId: uploaded.file.fileId, tokens })
      expect(assigned.status).toBe(200)
      expect(await assigned.json()).toMatchObject({ logoFileId: uploaded.file.fileId, tokens })
      expect(await pool.query('SELECT owner_type, owner_id FROM core.files WHERE tenant_id = $1 AND id = $2', [tenantId, uploaded.file.fileId]))
        .toEqual([{ owner_type: 'theme', owner_id: theme }])
      const form = origin + '/api/v1/forms/' + formId
      const formOptions = form + '/theme-options'
      expect(await (await get(formOptions)).json()).toMatchObject({ items: expect.arrayContaining([{ id: theme, name: 'Theme' }]) })
      expect((await patch(form, etag(await get(form)), { themeId: theme })).status).toBe(200)
      expect(await (await get(formOptions)).json()).toMatchObject({ selected: { id: theme, name: 'Theme', archived: false } })
      if (content) {
        expect(await authority.query('SELECT id FROM core.files WHERE tenant_id = $1', [tenantId])).toEqual([])
        await authority.query('UPDATE core.workspaces SET archived_at = now() WHERE tenant_id = $1', [tenantId])
        expect((await get(formOptions)).status).toBe(404)
      }
      await authority.query("UPDATE core.roles SET permissions = array_remove(permissions, 'themes:manage') WHERE tenant_id = $1 AND id = $2",
        [tenantId, roleId])
      expect((await get(previewPath, streamMedia)).status).toBe(403)
    } finally { await kernel.stop() }
  } finally { await rm(root, { force: true, recursive: true }) }
}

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
        security: { requests: kernel.requests, authenticate }, routes: [...createFileAccessRoutes(context), ...createFormMediaRoutes(context), createRespondentMediaRoute(context)] })
      const base = `${origin}/api/v1/forms/${formId}/media`
      const get = (url: string, headers?: Record<string, string>) => app.fetch(new Request(url, { headers: { Cookie: cookie, ...headers } }))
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
      const previewPath = `${base}/${file.fileId}/url`
      expect((await app.fetch(new Request(previewPath, { headers: streamMedia }))).status).toBe(401)
      const streamed = await get(previewPath, { ...streamMedia, Range: 'bytes=0-7' })
      expect(streamed.status).toBe(206)
      expect(streamed.headers.get('Content-Type')).toBe('image/png')
      expect(streamed.headers.get('Content-Disposition')).toMatch(/^inline;/u)
      expect(streamed.headers.get('Cache-Control')).toContain('no-store')
      expect(streamed.headers.get('Content-Range')).toBe(`bytes 0-7/${fixedPng.length}`)
      expect(Buffer.from(await streamed.arrayBuffer())).toEqual(fixedPng.subarray(0, 8))
      const preview = await get(previewPath)
      expect(preview.status).toBe(200)
      const { url } = await preview.json() as { url: string }
      const response = await app.fetch(new Request(url))
      expect(response.status).toBe(200)
      expect(response.headers.get('Content-Disposition')).toMatch(/^inline;/u)
      expect(Buffer.from(await response.arrayBuffer())).toEqual(fixedPng)
      expect((await get(`${origin}/api/v1/forms/${otherForm}/media/${file.fileId}/url`)).status).toBe(404)
      expect((await get(`${origin}/api/v1/forms/${otherForm}/media/${file.fileId}/url`, streamMedia)).status).toBe(404)
      await pool.query(`UPDATE core.roles SET permissions = ARRAY['forms:read'] WHERE tenant_id = $1 AND id = $2`, [tenantId, roleId])
      expect((await upload('forbidden.png')).status).toBe(403)
      expect(await (await get(base)).json()).toEqual({ items: [file], nextCursor: null })
      expect((await get(previewPath, streamMedia)).status).toBe(200)
      await pool.query("UPDATE core.roles SET permissions = ARRAY[]::text[] WHERE tenant_id = $1 AND id = $2", [tenantId, roleId])
      expect((await get(previewPath, streamMedia)).status).toBe(403)
      const firstVersion = newId('fv')
      const secondVersion = newId('fv')
      await pool.query(`INSERT INTO core.form_versions (id, tenant_id, form_id, version, schema, schema_hash, plugin_lock, draft_rev, published_by)
        VALUES ($1,$2,$3,1,$4::jsonb,'first','{}',0,'test'), ($5,$2,$3,2,$4::jsonb,'second','{}',0,'test')`,
      [firstVersion, tenantId, formId, emptySchema('en'), secondVersion])
      const activate = (version: string) => pool.query(`UPDATE core.forms SET current_version_id = $3, status = 'published'
        WHERE tenant_id = $1 AND id = $2`, [tenantId, formId, version])
      await activate(firstVersion)
      const location = await identifyAccessLink(database, { tenantSlug: 'realtime-test', slug: 'realtime-form' }) ?? expect.unreachable('Missing public link')
      async function start(version: string) {
        const answer = await startRespondentSession({ database, location, expectedVersionId: version, now: new Date(), requestedLocale: null, acceptLanguage: null })
        if (answer.kind !== 'started') return expect.unreachable('Missing respondent session')
        return answer
      }
      const first = await start(firstVersion)
      const grantPath = (sessionId: string) => `${origin}/api/public/v1/sessions/${sessionId}/media/${file.fileId}/url`
      const grant = (session: Awaited<ReturnType<typeof start>>) => app.fetch(new Request(grantPath(session.session.id), {
        headers: { Authorization: `Bearer ${session.token}` },
      }))
      expect((await app.fetch(new Request(grantPath(first.session.id)))).status).toBe(401)
      expect((await grant(first)).status).toBe(404)
      await pool.query(`INSERT INTO core.form_version_media (tenant_id, form_id, version_id, file_id) VALUES ($1,$2,$3,$4)`,
        [tenantId, formId, firstVersion, file.fileId])
      const publishedLink = await grant(first)
      expect(publishedLink.status).toBe(200)
      const published = await publishedLink.json() as { url: string }
      expect(Buffer.from(await (await app.fetch(new Request(published.url))).arrayBuffer())).toEqual(fixedPng)
      await activate(secondVersion)
      expect((await grant(await start(secondVersion))).status).toBe(404)
      expect((await grant(first)).status).toBe(200)
      await pool.query(`UPDATE core.files SET status = 'quarantined' WHERE tenant_id = $1 AND id = $2`, [tenantId, file.fileId])
      expect((await grant(first)).status).toBe(404)
      expect((await app.fetch(new Request(published.url))).status).toBe(404)
      const events = await pool.query(`SELECT type, COUNT(*)::int AS count FROM core.outbox
        WHERE tenant_id = $1 AND type LIKE 'file.%' GROUP BY type ORDER BY type`, [tenantId])
      expect(events).toEqual([{ type: 'file.accepted', count: 1 }, { type: 'file.uploaded', count: 2 }])
    } finally { await kernel.stop() }
  }) } finally { await rm(root, { recursive: true, force: true }) }
})

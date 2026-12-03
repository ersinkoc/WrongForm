import { v } from '@oxog/vld'
import { createIdentitySessions, createWrongformKernel, emptySchema, newId, runCoreMigrations } from '@wrongform/kernel'
import { createFormRoutes, createHttpApp, createTenantAuthenticator, createThemeRoutes, sessionCookies } from '@wrongform/server'
import { expect, test } from 'vitest'
import { seedRealtimeForm } from './draft-realtime-test-fixture.js'
import { withTestDatabase } from './test-database.js'

const theme = v.object({ id: v.string(), name: v.string(), customCss: v.string().nullable(), archivedAt: v.string().nullable() })
const collection = v.object({ items: v.array(theme.pick({ id: true, name: true })), nextCursor: v.string().nullable() })

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')('manages theme revisions and scoped CSS within the selected tenant', async () => {
  await withTestDatabase(async ({ pool }) => {
    await runCoreMigrations(pool)
    const masterKey = Buffer.alloc(32, 19)
    const { database, tenantId, formId, roleId, cookie, csrfToken } = await seedRealtimeForm(pool, masterKey)
    const sessions = createIdentitySessions(database, { masterKey })
    const foreignId = newId('tnt')
    const foreignUser = newId('usr')
    const foreignRole = newId('rol')
    await pool.query("INSERT INTO core.tenants (id,slug,name,plan_id,status) VALUES ($1,'other','Other','realtime-test','active')", [foreignId])
    await pool.query("INSERT INTO core.users (id,name,email) VALUES ($1,'Other','other-editor@example.test')", [foreignUser])
    await pool.query("INSERT INTO core.roles (id,tenant_id,key,name,permissions) VALUES ($1,$2,'owner','Owner',ARRAY['themes:manage'])", [foreignRole, foreignId])
    await pool.query("INSERT INTO core.memberships (id,tenant_id,user_id,role_id,status) VALUES ($1,$2,$3,$4,'active')", [newId('mem'), foreignId, foreignUser, foreignRole])
    const foreign = await sessions.issue(foreignUser, { mfaSatisfied: false })
    await sessions.switchTenant(foreign, foreignId)
    const foreignCookie = sessionCookies(foreign).map(value => value.split(';', 1)[0]).join('; ')
    const kernel = await createWrongformKernel({ directory: process.cwd(), database, plugins: [], hookLogger: { warn() {}, error() {} } })
    const versionId = newId('fv')
    await pool.query(`
      INSERT INTO core.form_versions (id, tenant_id, form_id, version, schema, schema_hash, plugin_lock, draft_rev, published_by)
      VALUES ($1,$2,$3,1,$4,'fixture','{}',0,'test')
    `, [versionId, tenantId, formId, emptySchema('en')])
    await pool.query("UPDATE core.forms SET current_version_id = $3, status = 'published' WHERE tenant_id = $1 AND id = $2", [tenantId, formId, versionId])
    const { resolvePermissions } = kernel.authorization ?? expect.unreachable('Missing permission resolver')
    const app = createHttpApp({
      version: '1.0.0', readiness: { postgres: () => true, migrations: () => true, criticalPlugins: () => true },
      security: { requests: kernel.requests, authenticate: createTenantAuthenticator({ database, sessions, resolvePermissions }) },
      routes: [...createThemeRoutes(kernel), ...createFormRoutes(kernel)],
    })
    const base = 'https://forms.example.test'
    const formPath = '/api/v1/forms/' + formId
    const options = formPath + '/theme-options'
    function request(path = '', method = 'GET', body?: object, headers?: Record<string, string>, other = false) {
      const location = path.startsWith('/api/v1/') ? path : '/api/v1/themes' + path
      return app.fetch(new Request(base + location, { method,
        headers: { cookie: other ? foreignCookie : cookie, 'x-wf-csrf': other ? foreign.csrfToken : csrfToken,
          ...(body && { 'Content-Type': 'application/json' }), ...headers },
        ...(body && { body: JSON.stringify(body) }),
      }), '127.0.0.1')
    }
    const etag = (response: Response) => response.headers.get('etag') ?? expect.unreachable('Missing theme revision')
    try {
      expect((await request()).status).toBe(403)
      expect(await (await request(options)).json()).toEqual({ items: [], nextCursor: null, selected: null })
      expect((await request(options, 'GET', undefined, undefined, true)).status).toBe(404)
      await pool.query("UPDATE core.roles SET permissions = array_append(permissions, 'themes:manage') WHERE id = $1", [roleId])
      const create = { name: 'Spring', tokens: { colors: { light: { primary: '#175850' } }, layout: { maxWidth: 720 } },
        customCss: ':scope { --demo-accent: teal; }' }
      const key = { 'Idempotency-Key': 'theme-spring' }
      const invalid = await request('', 'POST', { ...create, customCss: '@import "https://example.test/a.css";' }, key)
      expect(invalid.status).toBe(422)
      expect(await invalid.json()).toMatchObject({ code: 'validation.theme_css', issues: [{ path: ['customCss', 0] }] })
      expect((await request('', 'POST', { ...create, tokens: { colors: { light: { primary: 'var(--x)' } } } }, key)).status).toBe(422)
      const preview = await request('/validate-css', 'POST', { css: create.customCss })
      expect(preview.status).toBe(200)
      expect(await preview.json()).toMatchObject({ css: expect.stringMatching(/^\.wf-form\s*\{/u) })
      const [created, replay] = await Promise.all([request('', 'POST', create, key), request('', 'POST', create, key)])
      expect([created.status, replay.status]).toEqual([201, 201])
      const record = theme.parse(await created.json())
      expect(record).toMatchObject({ name: 'Spring', customCss: create.customCss, archivedAt: null })
      expect(theme.parse(await replay.json())).toEqual(record)
      expect((await request('', 'POST', { ...create, name: 'Winter' }, key)).status).toBe(409)
      const path = '/' + record.id
      expect((await request(path, 'GET', undefined, undefined, true)).status).toBe(404)
      expect(await database.withTenant(foreignId, tx => tx.query('SELECT id FROM core.themes WHERE id = $1', [record.id]))).toEqual([])
      const createdForeign = await request('', 'POST', { ...create, name: 'Other tenant' }, key, true)
      expect(createdForeign.status).toBe(201)
      const foreignTheme = theme.parse(await createdForeign.json())
      const currentForm = await request(formPath)
      expect((await request(formPath, 'PATCH', { themeId: foreignTheme.id }, { 'If-Match': etag(currentForm) })).status).toBe(404)
      const assigned = await request(formPath, 'PATCH', { themeId: record.id }, { 'If-Match': etag(currentForm) })
      expect(assigned.status).toBe(200)
      expect(await assigned.json()).toMatchObject({ themeId: record.id, currentVersionId: versionId, draftRev: 0 })
      const edited = await request(path, 'PATCH', { name: 'Spring light' }, { 'If-Match': etag(created) })
      expect(edited.status).toBe(200)
      expect((await request(path, 'PATCH', { name: 'Stale' }, { 'If-Match': etag(created) })).status).toBe(409)
      expect((await request(path, 'DELETE', undefined, { 'If-Match': etag(edited) })).status).toBe(204)
      expect(collection.parse(await (await request()).json()).items).toEqual([])
      expect(await (await request(options)).json()).toEqual({ items: [], nextCursor: null,
        selected: { id: record.id, name: 'Spring light', archived: true } })
      const cleared = await request(formPath, 'PATCH', { themeId: null }, { 'If-Match': etag(assigned) })
      expect(await cleared.json()).toMatchObject({ themeId: null, currentVersionId: versionId, draftRev: 0 })
      expect((await request(formPath, 'PATCH', { themeId: record.id }, { 'If-Match': etag(cleared) })).status).toBe(404)
      const archived = await request(path)
      expect(theme.parse(await archived.json()).archivedAt).toBeTruthy()
      expect(collection.parse(await (await request('?archived=true')).json()).items).toEqual([{ id: record.id, name: 'Spring light' }])
      const restored = await request(path, 'PATCH', { archived: false }, { 'If-Match': etag(archived) })
      expect(restored.status).toBe(200)
      expect(theme.parse(await restored.json()).archivedAt).toBeNull()
      expect(await pool.query("SELECT type FROM core.outbox WHERE tenant_id = $1 AND type LIKE 'theme.%' ORDER BY occurred_at",
        [tenantId])).toEqual(['theme.created', 'theme.updated', 'theme.archived', 'theme.updated'].map(type => ({ type })))
      await pool.query("UPDATE core.roles SET permissions = array_remove(permissions, 'themes:manage') WHERE id = $1", [roleId])
      const reassigned = await request(formPath, 'PATCH', { themeId: record.id }, { 'If-Match': etag(cleared) })
      expect(await reassigned.json()).toMatchObject({ themeId: record.id, currentVersionId: versionId, draftRev: 0 })
      expect(await (await request(options)).json()).toEqual({
        items: [{ id: record.id, name: 'Spring light' }], nextCursor: null, selected: { id: record.id, name: 'Spring light', archived: false },
      })
    } finally { await kernel.stop() }
  })
}, 25_000)

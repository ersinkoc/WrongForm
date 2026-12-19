import { createIdentitySessions, createWrongformKernel, newId, runCoreMigrations } from '@wrongform/kernel'
import { createFormRoutes, createHttpApp, createSessionAuthenticator, createTemplateRoutes, createTenantSettingsRoutes, createTenantWorkspaceRoutes, seedSystemTemplates, sessionCookies, startServer } from '@wrongform/server'
import { expect, test } from 'vitest'
import { identityDatabase } from './identity-test-fixture.js'
import { withTestDatabase } from './test-database.js'

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')('manages forms through tenant and workspace scoped HTTP routes', async () => {
  await withTestDatabase(async ({ pool }) => {
    await runCoreMigrations(pool)
    const seed = () => pool.transaction(async tx => {
      await tx.query('SET LOCAL ROLE wrongform_platform')
      await seedSystemTemplates(tx)
    })
    await Promise.all([seed(), seed()])
    const templateRows = await pool.query('SELECT id, locale, schema FROM core.templates WHERE tenant_id IS NULL ORDER BY id')
    expect(templateRows.filter(row => row.locale === 'tr')).toHaveLength(10)
    expect(templateRows.filter(row => row.locale === 'en')).toHaveLength(10)
    await seed()
    expect(await pool.query('SELECT id, locale, schema FROM core.templates WHERE tenant_id IS NULL ORDER BY id')).toEqual(templateRows)
    const tenant = newId('tnt')
    const other = newId('tnt')
    const root = newId('ws')
    const visible = newId('ws')
    const child = newId('ws')
    const hidden = newId('ws')
    const archived = newId('ws')
    const foreign = newId('ws')
    const owner = newId('usr')
    const editor = newId('usr')
    const ownerRole = newId('rol')
    const editorRole = newId('rol')
    const theme = newId('thm')
    const foreignTheme = newId('thm')
    await pool.query("INSERT INTO core.plans (id, name, limits) VALUES ('starter', 'Starter', '{}')")
    await pool.query(`INSERT INTO core.tenants (id, slug, name, status, plan_id)
      VALUES ($1, 'form-tenant', 'First', 'active', 'starter'), ($2, 'other-tenant', 'Second', 'active', 'starter')`, [tenant, other])
    await pool.query(`INSERT INTO core.workspaces (id, tenant_id, name) VALUES ($1, $2, 'Root'), ($3, $4, 'Foreign')`,
      [root, tenant, foreign, other])
    await pool.query(`INSERT INTO core.workspaces (id, tenant_id, name, parent_id)
      VALUES ($1, $4, 'Visible', $5), ($2, $4, 'Child', $1), ($3, $4, 'Hidden', $5)`, [visible, child, hidden, tenant, root])
    await pool.query(`INSERT INTO core.workspaces (id, tenant_id, name, parent_id, archived_at)
      VALUES ($1, $2, 'Archived', $3, statement_timestamp())`, [archived, tenant, root])
    await pool.query(`INSERT INTO core.users (id, name, email, locale)
      VALUES ($1, 'Owner', 'owner@example.test', 'tr'), ($2, 'Editor', 'editor@example.test', 'en')`, [owner, editor])
    await pool.query(`INSERT INTO core.roles (id, tenant_id, key, name, permissions) VALUES
      ($1, $3, 'owner', 'Owner', ARRAY['tenant:read','forms:read','forms:create','forms:edit','forms:delete','workspaces:manage']),
      ($2, $3, 'editor', 'Editor', ARRAY[]::text[])`, [ownerRole, editorRole, tenant])
    await pool.query(`INSERT INTO core.memberships (id, tenant_id, user_id, role_id, status)
      VALUES ($1, $3, $4, $6, 'active'), ($2, $3, $5, $7, 'active')`, [newId('mem'), newId('mem'), tenant, owner, editor, ownerRole, editorRole])
    await pool.query(`INSERT INTO core.workspace_grants (id, tenant_id, workspace_id, principal_type, principal_id, permissions)
      VALUES ('editor-scope', $1, $2, 'role', $3, ARRAY['forms:read','forms:create','forms:edit'])`, [tenant, visible, editorRole])
    await pool.query(`INSERT INTO core.themes (id, tenant_id, name, tokens) VALUES
      ($1, $2, 'Theme', '{}'), ($3, $4, 'Foreign Theme', '{}')`, [theme, tenant, foreignTheme, other])

    const database = identityDatabase(pool)
    const kernel = await createWrongformKernel({
      directory: process.cwd(), database, plugins: [], enabledPluginIds: () => new Set(), hookLogger: { warn() {}, error() {} },
    })
    const { resolvePermissions } = kernel.authorization ?? expect.unreachable('Missing authorizer')
    const sessions = createIdentitySessions(database, { masterKey: new Uint8Array(32).fill(27) })
    const ownerSession = await sessions.issue(owner, { mfaSatisfied: false })
    const editorSession = await sessions.issue(editor, { mfaSatisfied: false })
    await sessions.switchTenant(ownerSession, tenant)
    await sessions.switchTenant(editorSession, tenant)
    const app = createHttpApp({
      version: '1.0.0', readiness: { postgres: () => true, migrations: () => true, criticalPlugins: () => true },
      security: { requests: kernel.requests, authenticate: createSessionAuthenticator({ sessions, resolvePermissions }) },
      routes: [...createFormRoutes(kernel), ...createTemplateRoutes(kernel), ...createTenantSettingsRoutes({ kernel }), ...createTenantWorkspaceRoutes({ kernel })],
    })
    const server = await startServer({ mode: 'api', http: { app, hostname: '127.0.0.1', port: 0 }, kernel, async closeInfrastructure() {} })
    const endpoint = `http://127.0.0.1:${server.address?.port ?? expect.unreachable('Missing listener')}/api/v1/forms`
    const request = (path = '', { session = ownerSession, method = 'GET', body, etag, key }: {
      session?: typeof ownerSession; method?: string; body?: object; etag?: string; key?: string
    } = {}) => fetch(path.startsWith('/api/v1/') ? new URL(path, endpoint) : endpoint + path, {
      method, headers: {
        cookie: sessionCookies(session).map(cookie => cookie.split(';', 1)[0]).join('; '), 'x-wf-csrf': session.csrfToken,
        ...(body && { 'content-type': 'application/json' }), ...(etag && { 'if-match': etag }), ...(key && { 'idempotency-key': key }),
      },
      ...(body && { body: JSON.stringify(body) }),
    })
    async function readForm(response: Response, expected = 201) {
      expect(response.status, response.ok ? undefined : await response.clone().text()).toBe(expected)
      const data: unknown = await response.json()
      if (!data || typeof data !== 'object' || !('id' in data) || typeof data.id !== 'string' || !('slug' in data) || typeof data.slug !== 'string') {
        expect.unreachable('Missing form metadata')
      }
      const etag = response.headers.get('etag') ?? expect.unreachable('Missing form ETag')
      return { data, id: data.id, slug: data.slug, etag }
    }

    try {
      const options = await request('/workspace-options')
      expect(options.status).toBe(200)
      expect(await options.json()).toEqual({ items: [
        { id: root, name: 'Root' }, { id: visible, name: 'Visible' }, { id: child, name: 'Child' }, { id: hidden, name: 'Hidden' },
      ].sort((a, b) => a.id.localeCompare(b.id)), nextCursor: null })
      const readable = await request('/readable-workspaces', { session: editorSession })
      expect(readable.status).toBe(200)
      expect(await readable.json()).toEqual({ items: [
        { id: visible, name: 'Visible', parentId: null }, { id: child, name: 'Child', parentId: visible },
      ].sort((a, b) => a.id.localeCompare(b.id)), nextCursor: null })
      const ownerLocations = await request('/readable-workspaces')
      expect(await ownerLocations.json()).toEqual({ items: [
        { id: root, name: 'Root', parentId: null }, { id: visible, name: 'Visible', parentId: root },
        { id: child, name: 'Child', parentId: visible }, { id: hidden, name: 'Hidden', parentId: root },
      ].sort((a, b) => a.id.localeCompare(b.id)), nextCursor: null })
      const scopedOptions = await request('/workspace-options?limit=1', { session: editorSession })
      expect(scopedOptions.status).toBe(200)
      const [firstLocation, secondLocation] = [{ id: visible, name: 'Visible' }, { id: child, name: 'Child' }]
        .sort((a, b) => a.id.localeCompare(b.id))
      const scopedPage = await scopedOptions.json()
      expect(scopedPage).toEqual({ items: [firstLocation], nextCursor: expect.any(String) })
      if (!scopedPage || typeof scopedPage !== 'object' || !('nextCursor' in scopedPage) || typeof scopedPage.nextCursor !== 'string') {
        expect.unreachable('Missing location cursor')
      }
      expect(await (await request('/workspace-options?cursor=' + encodeURIComponent(scopedPage.nextCursor), { session: editorSession })).json())
        .toEqual({ items: [secondLocation], nextCursor: null })
      const payload = { title: 'İş Başvurusu', workspaceId: child }
      const create = (body: object, key?: string) => request('', { method: 'POST', body, ...(key && { key }) }).then(response => readForm(response))
      const [first, second] = await Promise.all([create(payload, 'first-form'), create(payload)])
      expect([first.slug, second.slug]).toContain('is-basvurusu')
      expect(first.slug).not.toBe(second.slug)
      expect((await create(payload, 'first-form')).id).toBe(first.id)
      expect((await request('', { method: 'POST', body: { ...payload, title: 'Different' }, key: 'first-form' })).status).toBe(409)
      const literalTitle = "O'Brien 100%_2026"
      const secret = await create({ title: literalTitle, workspaceId: hidden })
      expect((await request('/' + secret.id, { session: editorSession })).status).toBe(403)
      expect((await request('?workspaceId=' + hidden, { session: editorSession })).status).toBe(403)
      const visibleList = await request('?status=draft&limit=1&q=Ba%C5%9Fvurusu', { session: editorSession })
      expect(await visibleList.json()).toMatchObject({ items: [{ workspaceId: child, currentVersion: null }], nextCursor: expect.any(String) })
      const invalidSearch = await request('?q=Ba%C5', { session: editorSession })
      expect(invalidSearch.status).toBe(422)
      expect(await invalidSearch.json()).toMatchObject({ code: 'validation.failed', issues: [{ path: ['query'], code: 'invalid_encoding' }] })
      expect((await request('', { method: 'POST', session: editorSession, body: { title: 'Denied', workspaceId: hidden } })).status).toBe(403)
      expect((await request('', { method: 'POST', body: { title: 'Foreign', workspaceId: foreign } })).status).toBe(404)
      const allowedEditor = await readForm(await request('', { method: 'POST', body: { title: literalTitle, workspaceId: child }, session: editorSession }))
      const literalSearch = await request('?' + new URLSearchParams({ q: "o'brien 100%_" }), { session: editorSession })
      expect(literalSearch.status).toBe(200)
      expect(await literalSearch.json()).toMatchObject({ items: [{ id: allowedEditor.id, title: literalTitle }], nextCursor: null })
      expect((await request('/' + allowedEditor.id, { method: 'DELETE', session: editorSession, etag: allowedEditor.etag })).status).toBe(403)

      const path = '/' + first.id
      expect((await request(path, { method: 'PATCH', etag: first.etag, session: editorSession, body: { workspaceId: hidden } })).status).toBe(403)
      expect((await request(path, { method: 'PATCH', etag: first.etag, body: { themeId: foreignTheme } })).status).toBe(404)
      expect((await request(path, { method: 'PATCH', etag: first.etag, body: { slug: second.slug } })).status).toBe(409)
      const renamed = await readForm(await request(path, { method: 'PATCH', etag: first.etag, body: { title: 'Updated', themeId: theme } }), 200)
      expect(renamed.data).toMatchObject({ slug: first.slug, title: 'Updated', themeId: theme })
      expect((await request(path, { method: 'PATCH', etag: first.etag, body: { title: 'Outdated' } })).status).toBe(409)

      const [stored] = await pool.query('SELECT draft_schema FROM core.forms WHERE tenant_id = $1 AND id = $2', [tenant, first.id])
      const draft = stored?.draft_schema
      expect(draft).toMatchObject({ settings: { defaultLocale: 'tr' } })
      const schemaJson = JSON.stringify(draft)
      const imported = await create({ title: 'Imported', workspaceId: child, from: { importSchema: draft } })
      const copyInput = { title: 'Copy of Imported', workspaceId: visible }
      const duplicate = () => request(`/${imported.id}/duplicate`, { method: 'POST', session: editorSession, body: copyInput, key: 'copy-imported' })
        .then(response => readForm(response))
      const [copy, repeatedCopy] = await Promise.all([duplicate(), duplicate()])
      expect(copy.id).toBe(repeatedCopy.id)
      expect(copy.id).not.toBe(imported.id)
      expect(copy.data).toMatchObject({ title: copyInput.title, workspaceId: visible, status: 'draft', draftRev: 0, currentVersionId: null })
      expect(await pool.query('SELECT draft_schema FROM core.forms WHERE tenant_id = $1 AND id = $2', [tenant, copy.id]))
        .toEqual([{ draft_schema: draft }])
      expect((await request(`/${imported.id}/duplicate`, { method: 'POST', session: editorSession,
        body: { ...copyInput, title: 'Another name' }, key: 'copy-imported' })).status).toBe(409)
      expect((await request(`/${secret.id}/duplicate`, { method: 'POST', session: editorSession, body: copyInput })).status).toBe(403)
      expect((await request(`/${imported.id}/duplicate`, { method: 'POST', session: editorSession, body: { ...copyInput, workspaceId: hidden } })).status).toBe(403)
      const template = newId('tpl')
      const foreignTemplate = newId('tpl')
      const localTemplate = newId('tpl')
      await pool.query(`INSERT INTO core.templates (id, tenant_id, name, category, locale, schema)
        VALUES ($1, NULL, 'System', 'test', 'tr', $3::text::jsonb), ($2, $4, 'Private', 'test', 'tr', $3::text::jsonb),
        ($5, $6, 'Library draft', 'test', 'tr', $3::text::jsonb)`,
      [template, foreignTemplate, schemaJson, other, localTemplate, tenant])
      const library = '/api/v1/templates'
      const english = await request(`${library}?workspaceId=${visible}`, { session: editorSession })
      expect(english.status).toBe(200)
      expect(await english.json()).toMatchObject({ items: expect.arrayContaining([
        { id: 'tpl_system_leave-request_en', name: 'Leave request', category: 'people', locale: 'en', source: 'system' },
        { id: localTemplate, name: 'Library draft', category: 'test', locale: 'tr', source: 'tenant' },
      ]), nextCursor: null })
      const turkish = await request(`${library}?locale=tr-TR`)
      expect(turkish.status).toBe(200)
      expect(await turkish.json()).toMatchObject({ items: expect.arrayContaining([
        { id: 'tpl_system_leave-request_tr', name: 'İzin talebi', category: 'people', locale: 'tr', source: 'system' },
      ]), nextCursor: null })
      const bounded = await request(`${library}?limit=2`, { session: editorSession })
      expect(await bounded.json()).toMatchObject({ items: [expect.any(Object), expect.any(Object)], nextCursor: expect.any(String) })
      expect((await request(`${library}?workspaceId=${hidden}`, { session: editorSession })).status).toBe(403)
      expect((await request(`${library}/${foreignTemplate}`, { session: editorSession })).status).toBe(404)
      expect(await (await request(`${library}/${localTemplate}`)).json()).toMatchObject({ id: localTemplate, source: 'tenant', schema: draft })
      const systemTemplate = 'tpl_system_leave-request_en'
      const detail = await request(`${library}/${systemTemplate}`, { session: editorSession })
      expect(detail.status).toBe(200)
      expect(await detail.json()).toMatchObject({ id: systemTemplate, source: 'system', schema: {
        settings: { defaultLocale: 'en', locales: ['en', 'tr'] }, pages: expect.arrayContaining([expect.objectContaining({ title: { en: 'Leave details', tr: 'İzin ayrıntıları' } })]),
      } })
      const fromGallery = await create({ title: 'Leave request from gallery', workspaceId: child, from: { templateId: systemTemplate } })
      expect(await pool.query('SELECT draft_schema FROM core.forms WHERE tenant_id = $1 AND id = $2', [tenant, fromGallery.id]))
        .toEqual([{ draft_schema: templateRows.find(row => row.id === systemTemplate)?.schema }])
      await create({ title: 'From template', workspaceId: child, from: { templateId: template } })
      expect((await request('', { method: 'POST', body: { title: 'Private template', workspaceId: child, from: { templateId: foreignTemplate } } })).status).toBe(404)
      expect((await request('', { method: 'POST', body: { title: 'Invalid', workspaceId: child, from: { importSchema: { schemaVersion: 1 } } } })).status).toBe(422)
      expect(await database.withTenant(other, sql => sql.query('SELECT id FROM core.forms WHERE id = $1', [imported.id]))).toEqual([])
      const foreignForm = newId('frm')
      await pool.query(`INSERT INTO core.forms (id, tenant_id, workspace_id, slug, title, status, draft_schema, created_by)
        VALUES ($1, $2, $3, 'foreign', 'Foreign', 'draft', $4::text::jsonb, $5)`, [foreignForm, other, foreign, schemaJson, owner])
      expect((await request('/' + foreignForm)).status).toBe(404)
      expect((await request(`/${foreignForm}/duplicate`, { method: 'POST', body: copyInput })).status).toBe(404)

      const workspace = '/api/v1/workspaces/' + child
      const workspaceResponse = await request(workspace)
      const workspaceTag = workspaceResponse.headers.get('etag') ?? expect.unreachable('Missing workspace ETag')
      expect((await request(workspace, { method: 'DELETE', etag: workspaceTag })).status).toBe(409)
      expect((await request(path, { method: 'DELETE', etag: first.etag })).status).toBe(409)
      expect((await request(path, { method: 'DELETE', etag: renamed.etag })).status).toBe(204)
      expect((await request(path)).status).toBe(404)
      expect(await pool.query('SELECT status, deleted_at FROM core.forms WHERE tenant_id = $1 AND id = $2', [tenant, first.id]))
        .toEqual([{ status: 'archived', deleted_at: expect.any(Date) }])

      const readUsage = () => request('/api/v1/tenant/usage').then(response => response.json())
      const setFormLimit = (limit: number) => pool.query("UPDATE core.plans SET limits = jsonb_build_object('forms', $1::int) WHERE id = 'starter'", [limit])
      const createAtLimit = () => request('', { method: 'POST', body: { title: 'Last new form', workspaceId: hidden }, key: 'quota-create' })
      const copyAtLimit = () => request(`/${imported.id}/duplicate`, { method: 'POST', session: editorSession, body: { ...copyInput, title: 'Last duplicate' }, key: 'quota-copy' })
      expect(await readUsage()).toMatchObject({ usage: { forms: 7 }, limits: { forms: null } })
      await setFormLimit(0)
      const denied = await createAtLimit()
      expect(denied.status).toBe(402)
      expect(await denied.json()).toMatchObject({ code: 'quota.forms' })
      expect((await duplicate()).id).toBe(copy.id)
      await setFormLimit(8)
      const [createdAtLimit, copiedAtLimit] = await Promise.all([createAtLimit(), copyAtLimit()])
      expect([createdAtLimit.status, copiedAtLimit.status].sort()).toEqual([201, 402])
      expect(await readUsage()).toMatchObject({ usage: { forms: 8 }, limits: { forms: 8 } })
      const succeeded = createdAtLimit.ok ? createAtLimit : copyAtLimit
      const rejected = createdAtLimit.ok ? copyAtLimit : createAtLimit
      const last = await readForm(createdAtLimit.ok ? createdAtLimit : copiedAtLimit)
      expect((await readForm(await succeeded())).id).toBe(last.id)
      expect((await rejected()).status).toBe(402)
      expect((await request('/' + last.id, { method: 'DELETE', etag: last.etag })).status).toBe(204)
      expect(await readUsage()).toMatchObject({ usage: { forms: 7 } })
      expect((await rejected()).status).toBe(201)
      expect(await readUsage()).toMatchObject({ usage: { forms: 8 } })
      await pool.query("UPDATE core.workspace_grants SET revoked_at = statement_timestamp() WHERE tenant_id = $1 AND id = 'editor-scope'", [tenant])
      expect((await request('/workspace-options', { session: editorSession })).status).toBe(403)
      expect((await request('/readable-workspaces', { session: editorSession })).status).toBe(403)
      expect((await request(library, { session: editorSession })).status).toBe(403)
    } finally { await server.stop() }
  })
}, 25_000)

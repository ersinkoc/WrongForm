import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { v } from '@oxog/vld'
import { createIdentitySessions, createWrongformKernel, emptySchema, newId, runCoreMigrations, systemRolePermissions } from '@wrongform/kernel'
import { createBlockRoutes, createBuilderCatalogRoutes, createDatasetRoutes, createDatasetRowRoutes, createFormRoutes, createHttpApp,
  createLocalStorage, createSessionAuthenticator, createTemplateRoutes, createThemeMediaRoutes, createThemeRoutes,
  seedSystemTemplates, sessionCookies } from '@wrongform/server'
import { expect, test } from 'vitest'
import { identityDatabase } from './identity-test-fixture.js'
import { withTestDatabase } from './test-database.js'

const publicUrl = 'https://wrongform.test'
const roleKeys = ['owner', 'admin', 'editor', 'reviewer', 'viewer'] as const
const identity = v.object({ id: v.string() })
const page = v.object({ items: v.array(identity) })
const catalogue = v.object({ blocks: v.array(identity) })
const themeImage = v.object({ file: v.object({ fileId: v.string() }) })
const link = v.object({ url: v.string() })
const png = Uint8Array.from(Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAMAAAACCAIAAAASFvFNAAAAFUlEQVR4nGOUDJrMwMDAwMDAxAADABGeAQJHeJcBAAAAAElFTkSuQmCC', 'base64'))
const uploadHeaders = { 'Content-Type': 'image/png', 'X-WF-Filename': 'logo.png' }
const dataset = { name: 'Example offices', rowKeyColumn: 'code', columns: [{ key: 'code', label: 'Office code', type: 'string' }] }
const theme = { name: 'Example theme', tokens: {}, customCss: null }
const field = newId('nd')
const fragment = { rootIds: [field], nodes: { [field]: { id: field, kind: 'field', type: 'core-fields/text', typeVersion: 1,
  key: 'name', props: {}, label: { en: 'Name' }, layout: { span: 12 } } } }

function revision(response: Response) {
  return { 'If-Match': response.headers.get('etag') ?? expect.unreachable('Expected the current revision') }
}

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')('enforces dataset, theme and form styling permissions for every default role in both organizations', async () => {
  await withTestDatabase(async ({ pool }) => {
    await runCoreMigrations(pool)
    await pool.transaction(async tx => {
      await tx.query('SET LOCAL ROLE wrongform_platform')
      await seedSystemTemplates(tx)
    })
    await pool.query("INSERT INTO core.plans (id, name, limits) VALUES ('resource-fixture', 'Resource fixture', '{}')")
    const database = identityDatabase(pool, ['outbox'])
    const masterKey = Buffer.alloc(32, 175)
    const users = await Promise.all(roleKeys.map(async key => {
      const id = newId('usr')
      await pool.query('INSERT INTO core.users (id,name,email) VALUES ($1,$2,$3)', [id, key, key + '@example.test'])
      return { id, key }
    }))
    const owner = users.find(user => user.key === 'owner') ?? expect.unreachable('Expected the owner')
    const directory = await mkdtemp(join(tmpdir(), 'wrongform-form-resource-roles-'))
    try {
      const kernel = await createWrongformKernel({ directory, database, plugins: [], hookLogger: { warn() {}, error() {} } })
      try {
        const { resolvePermissions } = kernel.authorization ?? expect.unreachable('Expected PostgreSQL authorization')
        const sessions = createIdentitySessions(database, { masterKey })
        const storage = { name: 'local', driver: createLocalStorage(directory) }
        const app = createHttpApp({
          version: '1.0.0', readiness: { postgres: () => true, migrations: () => true, criticalPlugins: () => true },
          security: { requests: kernel.requests, authenticate: createSessionAuthenticator({ sessions, resolvePermissions }) },
          routes: [
            ...createDatasetRoutes(kernel), ...createDatasetRowRoutes(kernel), ...createThemeRoutes(kernel),
            ...createThemeMediaRoutes({ kernel, storage, masterKey, publicUrl }), ...createFormRoutes(kernel),
            ...createBlockRoutes(kernel), ...createBuilderCatalogRoutes(kernel), ...createTemplateRoutes(kernel),
          ],
        })
        async function signIn(userId: string, tenantId: string) {
          const session = await sessions.issue(userId, { mfaSatisfied: false })
          await sessions.switchTenant(session, tenantId)
          const cookie = sessionCookies(session).map(value => value.split(';', 1)[0]).join('; ')
          return async (path: string, expected: number, method = 'GET', body?: object, headers?: Record<string, string>) => {
            const response = await app.fetch(new Request(publicUrl + '/api/v1' + path, { method,
              headers: { cookie, 'X-WF-CSRF': session.csrfToken, ...(body && { 'Content-Type': 'application/json' }), ...headers },
              ...(body && { body: body instanceof Uint8Array ? Uint8Array.from(body) : JSON.stringify(body) }),
            }))
            expect(response.status, method + ' ' + path).toBe(expected)
            return response
          }
        }
        async function seedOrganization(slug: string) {
          const tenantId = newId('tnt')
          const workspaceId = newId('ws')
          const formId = newId('frm')
          const templateId = newId('tpl')
          const schema = emptySchema('en')
          await pool.query("INSERT INTO core.tenants (id,slug,name,plan_id,status) VALUES ($1,$2,$2,'resource-fixture','active')", [tenantId, slug])
          await pool.query("INSERT INTO core.workspaces (id,tenant_id,name) VALUES ($1,$2,'Test workspace')", [workspaceId, tenantId])
          await pool.query(`INSERT INTO core.forms (id,tenant_id,workspace_id,title,slug,status,draft_schema,created_by)
            VALUES ($1,$2,$3,'Fixture form','fixture','draft',$4::jsonb,$5)`, [formId, tenantId, workspaceId, schema, owner.id])
          await pool.query(`INSERT INTO core.templates (id,tenant_id,name,category,locale,schema)
            VALUES ($1,$2,$3,'test','en',$4::jsonb)`, [templateId, tenantId, slug + ' template', schema])
          for (const { id, key } of users) {
            const roleId = newId('rol')
            await pool.query('INSERT INTO core.roles (id,tenant_id,key,name,permissions,is_system) VALUES ($1,$2,$3,$3,$4,true)',
              [roleId, tenantId, key, systemRolePermissions[key]])
            await pool.query("INSERT INTO core.memberships (id,tenant_id,user_id,role_id,status) VALUES ($1,$2,$3,$4,'active')",
              [newId('mem'), tenantId, id, roleId])
          }
          const request = await signIn(owner.id, tenantId)
          const createdDataset = await request('/datasets', 201, 'POST', { ...dataset, key: 'offices' })
          const datasetId = identity.parse(await createdDataset.json()).id
          const rows = `/datasets/${datasetId}/rows`
          const imported = await request(rows + '?mode=replace', 200, 'PUT', [{ code: slug }], revision(createdDataset))
          const createdTheme = await request('/themes', 201, 'POST', theme)
          const themeId = identity.parse(await createdTheme.json()).id
          const media = `/themes/${themeId}/media`
          const uploaded = await request(media, 201, 'POST', png, uploadHeaders)
          const { file } = themeImage.parse(await uploaded.json())
          const block = await request('/blocks', 201, 'POST', { name: slug + ' block', fragment })
          const blockId = identity.parse(await block.json()).id
          return { tenantId, slug, form: '/forms/' + formId, formId, templateId, schema, workspaceId, blockId, blockRevision: revision(block),
            themeId, datasetId, rows, media, imageLink: `${media}/${file.fileId}/url`,
            themeRevision: revision(createdTheme), datasetRevision: revision(imported), request }
        }
        const north = await seedOrganization('north-resources')
        const south = await seedOrganization('south-resources')
        for (const user of users) {
          const styles = user.key === 'owner' || user.key === 'admin'
          const edits = styles || user.key === 'editor'
          const datasetAccess = edits ? 200 : 403
          const themeAccess = styles ? 200 : 403
          for (const [current, other] of [[north, south], [south, north]] as const) {
            const request = user.key === 'owner' ? current.request : await signIn(user.id, current.tenantId)
            const library = await request('/forms?workspaceId=' + current.workspaceId, 200)
            expect(page.parse(await library.json()).items).toEqual([{ id: current.formId }])
            await request('/forms?workspaceId=' + other.workspaceId, 404)
            const locations = await request('/forms/readable-workspaces', 200)
            expect(page.parse(await locations.json()).items).toEqual([{ id: current.workspaceId }])
            const templates = await request('/templates?locale=en&workspaceId=' + current.workspaceId, 200)
            const templateIds = page.parse(await templates.json()).items.map(item => item.id)
            expect(templateIds).toContain(current.templateId)
            expect(templateIds).not.toContain(other.templateId)
            expect(templateIds).toContain('tpl_system_leave-request_en')
            await request('/templates?workspaceId=' + other.workspaceId, 404)
            const template = await request('/templates/' + current.templateId, 200)
            expect(await template.json()).toMatchObject({ id: current.templateId, source: 'tenant', schema: current.schema })
            await request('/templates/' + other.templateId, 404)
            const registry = await request('/registry?workspaceId=' + current.workspaceId, 200)
            expect(catalogue.parse(await registry.json()).blocks).toEqual([{ id: current.blockId }])
            await request('/registry?workspaceId=' + other.workspaceId, 404)
            const validation = await request(current.form + '/check', 200, 'POST')
            expect(await validation.json()).toMatchObject({ rev: 0, valid: expect.any(Boolean), issues: expect.any(Array) })
            await request(other.form + '/check', 404, 'POST')
            const ownBlock = '/blocks/' + current.blockId
            const foreignBlock = '/blocks/' + other.blockId
            const blockForeignStatus = edits ? 404 : 403
            await request(foreignBlock + '?version=1', blockForeignStatus)
            await request(foreignBlock, blockForeignStatus, 'PATCH', { name: 'Foreign block' }, other.blockRevision)
            await request(foreignBlock, blockForeignStatus, 'DELETE', undefined, other.blockRevision)
            const blocks = await request('/blocks', datasetAccess)
            await request(ownBlock, datasetAccess)
            const savedBlock = await request('/blocks', edits ? 201 : 403, 'POST', { name: user.key + ' block', fragment })
            if (edits) {
              expect(page.parse(await blocks.json()).items).toEqual([{ id: current.blockId }])
              const id = identity.parse(await savedBlock.json()).id
              const path = '/blocks/' + id
              const updated = await request(path, 200, 'PATCH', { name: 'Updated block' }, revision(savedBlock))
              expect(await updated.json()).toMatchObject({ name: 'Updated block', currentVersion: 2 })
              const first = await request(path + '?version=1', 200)
              expect(await first.json()).toMatchObject({ version: 1, fragment })
              await request(path, 204, 'DELETE', undefined, revision(updated))
              expect(page.parse(await (await request('/blocks', 200)).json()).items).toEqual([{ id: current.blockId }])
            } else {
              await request(ownBlock, 403, 'PATCH', { name: 'Denied block' }, current.blockRevision)
              await request(ownBlock, 403, 'DELETE', undefined, current.blockRevision)
            }
            const ownDataset = `/datasets/${current.datasetId}`
            const foreignDataset = `/datasets/${other.datasetId}`
            const ownTheme = `/themes/${current.themeId}`
            const foreignTheme = `/themes/${other.themeId}`
            const datasets = await request('/datasets', datasetAccess)
            const themes = await request('/themes', themeAccess)
            await request(ownDataset, datasetAccess)
            await request(ownTheme, themeAccess)
            const rows = await request(current.rows, datasetAccess)
            const media = await request(current.media, themeAccess)
            const imageLink = await request(current.imageLink, themeAccess)
            const css = await request('/themes/validate-css', themeAccess, 'POST', { css: ':scope { --demo-accent: teal; }' })
            const datasetForeign = edits ? 404 : 403
            const themeForeign = styles ? 404 : 403
            await request(foreignDataset, datasetForeign)
            await request(other.rows, datasetForeign)
            await request(other.rows + '?mode=replace', datasetForeign, 'PUT', [{ code: current.slug }], other.datasetRevision)
            await request(foreignDataset, datasetForeign, 'PATCH', { name: 'Foreign dataset' }, other.datasetRevision)
            await request(foreignDataset, datasetForeign, 'DELETE', undefined, other.datasetRevision)
            await request(foreignTheme, themeForeign)
            await request(other.media, themeForeign)
            await request(other.media, themeForeign, 'POST', png, uploadHeaders)
            await request(other.imageLink, themeForeign)
            await request(foreignTheme, themeForeign, 'PATCH', { name: 'Foreign theme' }, other.themeRevision)
            await request(foreignTheme, themeForeign, 'DELETE', undefined, other.themeRevision)
            const createdDataset = await request('/datasets', edits ? 201 : 403, 'POST', { ...dataset, key: 'offices_' + user.key })
            const createdTheme = await request('/themes', styles ? 201 : 403, 'POST', { ...theme, name: 'Theme for ' + user.key })
            if (edits) {
              const ids = page.parse(await datasets.json()).items.map(item => item.id)
              expect(ids).toContain(current.datasetId)
              expect(ids).not.toContain(other.datasetId)
              expect(await rows.json()).toMatchObject({ version: 1, items: [{ rowKey: current.slug, data: { code: current.slug } }] })
              const path = `/datasets/${identity.parse(await createdDataset.json()).id}`
              const renamed = await request(path, 200, 'PATCH', { name: 'Office directory' }, revision(createdDataset))
              const imported = await request(path + '/rows?mode=replace', 200, 'PUT', [{ code: user.key }], revision(renamed))
              expect(await imported.json()).toMatchObject({ name: 'Office directory', activeVersion: 1, rowCount: 1 })
              await request(path, 204, 'DELETE', undefined, revision(imported))
              const archived = await request(path, 200)
              expect(await archived.json()).toMatchObject({ archivedAt: expect.any(String) })
              const restored = await request(path, 200, 'PATCH', { archived: false }, revision(archived))
              expect(await restored.json()).toMatchObject({ archivedAt: null, activeVersion: 1, rowCount: 1 })
              expect(await (await request(path + '/rows', 200)).json()).toMatchObject({ items: [{ rowKey: user.key, data: { code: user.key } }] })
            } else {
              await request(current.rows + '?mode=replace', 403, 'PUT', [{ code: user.key }], current.datasetRevision)
              await request(ownDataset, 403, 'PATCH', { name: 'Denied dataset' }, current.datasetRevision)
              await request(ownDataset, 403, 'DELETE', undefined, current.datasetRevision)
            }
            if (styles) {
              const ids = page.parse(await themes.json()).items.map(item => item.id)
              expect(ids).toContain(current.themeId)
              expect(ids).not.toContain(other.themeId)
              expect(await media.json()).toMatchObject({ items: [{ name: 'logo.png', mime: 'image/png' }] })
              expect(link.parse(await imageLink.json()).url).toContain('/files/')
              expect(await css.json()).toMatchObject({ css: expect.stringMatching(/^\.wf-form\s*\{/u) })
              const path = `/themes/${identity.parse(await createdTheme.json()).id}`
              const edited = await request(path, 200, 'PATCH', { name: 'Updated theme' }, revision(createdTheme))
              expect(await edited.json()).toMatchObject({ name: 'Updated theme' })
              const uploaded = await request(path + '/media', 201, 'POST', png, uploadHeaders)
              expect(await uploaded.json()).toMatchObject({ status: 'clean', file: { name: 'logo.png' } })
              await request(path, 204, 'DELETE', undefined, revision(edited))
              const archived = await request(path, 200)
              expect(await archived.json()).toMatchObject({ archivedAt: expect.any(String) })
            } else {
              await request(current.media, 403, 'POST', png, uploadHeaders)
              await request(ownTheme, 403, 'PATCH', { name: 'Denied theme' }, current.themeRevision)
              await request(ownTheme, 403, 'DELETE', undefined, current.themeRevision)
            }
            const form = await request(current.form, 200)
            await request(other.form + '/theme-options', 404)
            const options = await request(current.form + '/theme-options', datasetAccess)
            if (edits) {
              const ids = page.parse(await options.json()).items.map(item => item.id)
              expect(ids).toContain(current.themeId)
              expect(ids).not.toContain(other.themeId)
              await request(current.form, 404, 'PATCH', { themeId: other.themeId }, revision(form))
              const assigned = await request(current.form, 200, 'PATCH', { themeId: current.themeId }, revision(form))
              expect(await assigned.json()).toMatchObject({ themeId: current.themeId })
              await request(current.form, 200, 'PATCH', { themeId: null }, revision(assigned))
            } else {
              await request(current.form, 403, 'PATCH', { themeId: current.themeId }, revision(form))
            }
          }
        }
      } finally { await kernel.stop() }
    } finally { await rm(directory, { recursive: true, force: true }) }
  })
}, 25_000)

import { v } from '@oxog/vld'
import { createIdentitySessions, createWrongformKernel, emptySchema, newId, runCoreMigrations } from '@wrongform/kernel'
import { createBuilderCatalogRoutes, createFormPublicationRoutes, createHttpApp, createSessionAuthenticator } from '@wrongform/server'
import { expect, test } from 'vitest'
import { seedRealtimeForm } from './draft-realtime-test-fixture.js'
import { withTestDatabase } from './test-database.js'

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')('publishes option pictures only when each is available and described', async () => {
  await withTestDatabase(async ({ pool }) => {
    await runCoreMigrations(pool)
    const masterKey = Buffer.alloc(32, 41)
    const { database, tenantId, formId, roleId, cookie, csrfToken } = await seedRealtimeForm(pool, masterKey)
    await pool.query("UPDATE core.roles SET permissions = ARRAY['forms:read','forms:update','forms:publish'] WHERE tenant_id = $1 AND id = $2", [tenantId, roleId])
    await pool.query("INSERT INTO core.plugin_installations (plugin_id, version, trust, manifest, status) VALUES ('core-fields','1.0.0','core','{}','installed')")
    await pool.query("INSERT INTO core.tenant_plugins (tenant_id, plugin_id, enabled) VALUES ($1,'core-fields',true)", [tenantId])
    const [form] = await pool.query('SELECT workspace_id AS "workspaceId" FROM core.forms WHERE tenant_id = $1 AND id = $2', [tenantId, formId])
    const workspaceId = v.string().parse(form?.workspaceId)
    const pictures = [newId('fil'), newId('fil'), newId('fil')] as const
    const [sea, hills, quarantined] = pictures
    for (const id of pictures) await pool.query(`
      INSERT INTO core.files (id, tenant_id, adapter, storage_key, name, mime, size, sha256, status, owner_type, owner_id, media_workspace_id)
      VALUES ($1,$2,'local',$3,'option.png','image/png',10,$4,$5,'form_media',$6,$6)`,
    [id, tenantId, `t/${tenantId}/2026/03/${id}`, 'a'.repeat(64), id === quarantined ? 'quarantined' : 'clean', workspaceId])

    const starting = emptySchema('en')
    const page = starting.pages[0] ?? expect.unreachable('Expected the blank page')
    const id = newId('nd')
    let rev = 0
    const save = (variant: string, options: readonly object[]) => pool.query(
      'UPDATE core.forms SET draft_schema = $3::jsonb, draft_rev = $4 WHERE tenant_id = $1 AND id = $2', [tenantId, formId, {
        ...starting, pages: [{ ...page, children: [id] }], nodes: { [id]: { id, kind: 'field', type: 'core-fields/radio', typeVersion: 1, key: 'place',
          label: { en: 'Place' }, layout: { span: 12 }, props: { variant, options } } },
      }, ++rev])
    const option = (value: string, image?: string, alt?: Record<string, string>) => ({ value, label: { en: value }, ...(image && { image }), ...(alt && { alt }) })

    const kernel = await createWrongformKernel({ directory: process.cwd(), database, plugins: [], hookLogger: { warn() {}, error() {} } })
    try {
      const radio = {
        name: 'radio', kind: 'field', version: 1, propsSchema: v.strictObject({ variant: v.string(), options: v.array(v.unknown()) }), exprType: 'string',
      }
      kernel.registries.fields.registerForReload('core-fields', radio)
      const sessions = createIdentitySessions(database, { masterKey })
      const { resolvePermissions } = kernel.authorization ?? expect.unreachable('Expected the tenant authorizer')
      const app = createHttpApp({
        version: '1.0.0', readiness: { postgres: () => true, migrations: () => true, criticalPlugins: () => true },
        security: { requests: kernel.requests, authenticate: createSessionAuthenticator({ sessions, resolvePermissions }) },
        routes: [...createBuilderCatalogRoutes(kernel), ...createFormPublicationRoutes(kernel)],
      })
      const post = async (action: string, body?: object) => {
        const response = await app.fetch(new Request(`http://127.0.0.1/api/v1/forms/${formId}/${action}`, {
          method: 'POST', headers: { cookie, 'X-WF-CSRF': csrfToken, ...(body && { 'Content-Type': 'application/json' }) }, ...(body && { body: JSON.stringify(body) }),
        }))
        return { status: response.status, body: await response.json() as { issues?: { code: string; path: string[] }[] } }
      }
      const publish = () => post('publish', { expectedDraftRev: rev })
      const pinned = () => pool.query(`SELECT v.version, m.file_id AS file FROM core.form_version_media m
        JOIN core.form_versions v ON v.tenant_id = m.tenant_id AND v.id = m.version_id WHERE m.tenant_id = $1 ORDER BY v.version, m.file_id`, [tenantId])

      await save('images', [option('Sea', sea), option('Hills'), option('Town', quarantined, { en: 'Street' }), option('Lake', hills, { en: ' ', tr: 'Göl' })])
      const at = (index: number, member: string) => ['nodes', id, 'props', 'options', String(index), member]
      const problems = [
        { code: 'form.choice_alt_missing', path: at(0, 'alt') }, { code: 'form.choice_image_missing', path: at(1, 'image') },
        { code: 'form.media_unavailable', path: at(2, 'image') }, { code: 'form.choice_alt_missing', path: at(3, 'alt') },
      ]
      const check = await post('check')
      expect(check).toMatchObject({ status: 200, body: { valid: false } })
      const refused = await publish()
      expect(refused.status).toBe(422)
      for (const { issues } of [check.body, refused.body]) {
        expect(issues).toHaveLength(problems.length)
        expect(issues).toEqual(expect.arrayContaining(problems.map(problem => expect.objectContaining(problem))))
      }

      const described = [option('Sea', sea, { en: 'Waves' }), option('Hills', hills, { en: 'Green hills' })]
      await save('images', described)
      expect((await publish()).status).toBe(201)
      const first = [sea, hills].sort().map(file => ({ version: 1, file }))
      expect(await pinned()).toEqual(first)

      await save('buttons', described)
      expect((await publish()).status).toBe(201)
      expect(await pinned()).toEqual(first)
      const [original] = await pool.query('SELECT schema FROM core.form_versions WHERE tenant_id = $1 AND form_id = $2 AND version = 1', [tenantId, formId])
      expect(original?.schema).toMatchObject({ nodes: { [id]: { props: { variant: 'images' } } } })
    } finally { await kernel.stop() }
  })
})

import { createHash } from 'node:crypto'
import { v } from '@oxog/vld'
import { choicePropsSchema, createIdentitySessions, createWrongformKernel, emptySchema, newId, runCoreMigrations } from '@wrongform/kernel'
import { createBuilderCatalogRoutes, createFormPublicationRoutes, createFormRoutes, createHttpApp, createSessionAuthenticator } from '@wrongform/server'
import { expect, test } from 'vitest'
import { seedRealtimeForm } from './draft-realtime-test-fixture.js'
import { withTestDatabase } from './test-database.js'

const versionInfo = v.object({
  id: v.string(), version: v.number(), draftRev: v.number(), schemaHash: v.string(), pluginLock: v.record(v.string(), v.string()),
})

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')('publishes the locked revision once with resolved plugin versions and an outbox event', async () => {
  await withTestDatabase(async ({ pool }) => {
    await runCoreMigrations(pool)
    const masterKey = Buffer.alloc(32, 63)
    const { database, tenantId, formId, roleId, cookie, csrfToken } = await seedRealtimeForm(pool, masterKey)
    await pool.query("UPDATE core.roles SET permissions = '{}' WHERE tenant_id = $1 AND id = $2", [tenantId, roleId])
    const grantId = newId('wsg')
    await pool.query(`
      INSERT INTO core.workspace_grants (id, tenant_id, workspace_id, principal_type, principal_id, permissions)
      SELECT $3, tenant_id, workspace_id, 'role', $4, ARRAY['forms:publish']
      FROM core.forms WHERE tenant_id = $1 AND id = $2
    `, [tenantId, formId, grantId, roleId])
    const hidden = newId('ws')
    const restricted = newId('frm')
    await pool.query("INSERT INTO core.workspaces (id, tenant_id, name) VALUES ($1, $2, 'Hidden')", [hidden, tenantId])
    await pool.query(`
      INSERT INTO core.forms (id, tenant_id, workspace_id, slug, title, status, draft_schema, created_by)
      SELECT $3, tenant_id, $4, 'hidden', 'Hidden', 'draft', draft_schema, created_by
      FROM core.forms WHERE tenant_id = $1 AND id = $2
    `, [tenantId, formId, restricted, hidden])
    await pool.query(`
      INSERT INTO core.plugin_installations (plugin_id, version, trust, manifest, status)
      VALUES ('fixture-field', '1.2.0', 'core', '{"dependsOn":{"fixture-shared":"^1.0.0"}}', 'installed'),
             ('fixture-shared', '1.3.0', 'core', '{}', 'installed'),
             ('fixture-function', '2.1.0', 'core', '{}', 'installed'),
             ('fixture-options', '1.0.0', 'core', '{}', 'installed'),
             ('unused-fixture', '1.0.0', 'core', '{}', 'installed')
    `)
    await pool.query(`
      INSERT INTO core.tenant_plugins (tenant_id, plugin_id, enabled)
      SELECT $1, plugin_id, true FROM core.plugin_installations WHERE plugin_id LIKE 'fixture-%' OR plugin_id = 'unused-fixture'
    `, [tenantId])
    const starting = emptySchema('en')
    const page = starting.pages[0] ?? expect.unreachable('Expected the blank page')
    const id = newId('nd')
    const field = { id, kind: 'field', type: 'fixture-field/amount', typeVersion: 1, key: 'amount',
      props: { optionsSource: { kind: 'dataSource', id: 'fixture-options/list', params: {} } }, layout: { span: 12 }, label: { en: 'Amount' } }
    const draft = { ...starting, pages: [{ ...page, children: [id] }], nodes: { [id]: field },
      variables: [{ name: 'ready', value: 'sample.ready()' }] }
    const saveDraft = (schema: Readonly<Record<string, unknown>>, rev: number) => pool.query(
      'UPDATE core.forms SET draft_schema = $3::jsonb, draft_rev = $4 WHERE tenant_id = $1 AND id = $2', [tenantId, formId, schema, rev],
    )
    await saveDraft({ ...draft, plugins: { 'fixture-field': '^2.0.0' } }, 5)

    const kernel = await createWrongformKernel({ directory: process.cwd(), database, plugins: [], hookLogger: { warn() {}, error() {} } })
    try {
      const fieldType = {
        name: 'amount', kind: 'field', version: 1, propsSchema: v.strictObject({ optionsSource: v.unknown() }), exprType: 'number',
      }
      const callable = {
        name: 'ready', callName: 'sample.ready', signature: { params: [], returns: 'boolean' }, impl: () => true,
      }
      const choiceSource = { name: 'list', paramsSchema: v.strictObject({}), cacheTtlSeconds: 0, async fetch() { return [] } }
      kernel.registries.fields.registerForReload('fixture-field', fieldType)
      kernel.registries.functions.registerForReload('fixture-function', callable)
      kernel.registries.dataSources.registerForReload('fixture-options', choiceSource)
      kernel.hooks.on({ id: 'fixture-field', trust: 'core' }, 'form.beforePublish',
        () => ({ issues: [{ code: 'fixture.review', path: ['nodes', id], message: 'Review amount', severity: 'warning' }] }))
      const sessions = createIdentitySessions(database, { masterKey })
      const { resolvePermissions } = kernel.authorization ?? expect.unreachable('Expected the tenant authorizer')
      const app = createHttpApp({
        version: '1.0.0', readiness: { postgres: () => true, migrations: () => true, criticalPlugins: () => true },
        security: { requests: kernel.requests, authenticate: createSessionAuthenticator({ sessions, resolvePermissions }) },
        routes: [...createFormRoutes(kernel), ...createFormPublicationRoutes(kernel)],
      })
      const readVersion = (target: string, suffix = '') =>
        app.fetch(new Request(`http://127.0.0.1/api/v1/forms/${target}/versions${suffix}`, { headers: { cookie } }))
      const publish = (target: string, input: object, key?: string) =>
        app.fetch(new Request(`http://127.0.0.1/api/v1/forms/${target}/publish`, {
          method: 'POST', headers: { cookie, 'X-WF-CSRF': csrfToken, 'Content-Type': 'application/json',
            ...(key && { 'Idempotency-Key': key }) }, body: JSON.stringify(input),
        }))
      const versions = () => pool.query(`
        SELECT id, version, draft_rev::text AS rev, schema, schema_hash AS hash
        FROM core.form_versions WHERE tenant_id = $1 AND form_id = $2 ORDER BY version
      `, [tenantId, formId])
      const events = () => pool.query(`
        SELECT payload FROM core.outbox WHERE tenant_id = $1 AND type = 'form.published'
        ORDER BY (payload->'data'->>'version')::int
      `, [tenantId])
      expect((await publish(restricted, {})).status).toBe(403)
      expect((await publish(formId, { expectedDraftRev: 4 })).status).toBe(409)
      const incompatible = await publish(formId, { expectedDraftRev: 5 })
      const problem: unknown = await incompatible.json()
      expect(incompatible.status, JSON.stringify(problem)).toBe(422)
      expect(problem).toMatchObject({
        issues: expect.arrayContaining([expect.objectContaining({ code: 'plugin.version_mismatch', path: ['plugins', 'fixture-field'] })]),
      })
      expect(await versions()).toEqual([])
      expect(await events()).toEqual([])

      await saveDraft({ ...draft, nodes: { [id]: { ...field, props: { optionsSource: { kind: 'dataSource', id: 'fixture-options/unbound', params: {} } } } } }, 5)
      const unbound = await publish(formId, { expectedDraftRev: 5 })
      expect(unbound.status).toBe(422)
      expect(await unbound.json()).toMatchObject({ issues: expect.arrayContaining([expect.objectContaining({ code: 'data_source.unknown' })]) })
      await saveDraft(draft, 5)
      const input = { expectedDraftRev: 5, notes: 'First review' }
      const attempts = await Promise.all([publish(formId, input, 'first'), publish(formId, input, 'first')])
      const [original, repeated]: unknown[] = await Promise.all(attempts.map(response => response.json()))
      expect(attempts.map(response => response.status), JSON.stringify([original, repeated])).toEqual([201, 201])
      expect(repeated).toEqual(original)
      expect(original).toMatchObject({ id: expect.stringMatching(/^fv_/), formId, version: 1, draftRev: 5, schema: draft,
        schemaHash: expect.stringMatching(/^[a-f0-9]{64}$/), notes: 'First review',
        pluginLock: { 'fixture-field': '1.2.0', 'fixture-shared': '1.3.0', 'fixture-function': '2.1.0', 'fixture-options': '1.0.0' },
        warnings: [{ code: 'fixture.review', severity: 'warning', path: ['nodes', id], message: 'Review amount' }],
      })
      const first = versionInfo.parse(original)
      expect(Object.keys(first.pluginLock).sort()).toEqual(['fixture-field', 'fixture-function', 'fixture-options', 'fixture-shared'])
      expect((await publish(formId, { ...input, notes: 'Different notes' }, 'first')).status).toBe(409)

      const edited = { ...draft, nodes: { [id]: { ...field, key: 'total', label: { en: 'Total' } } } }
      await saveDraft(edited, 6)
      const next = await publish(formId, { expectedDraftRev: 6 }, 'second')
      expect(next.status).toBe(201)
      const secondResponse: unknown = await next.json()
      expect(secondResponse).toMatchObject({ version: 2, draftRev: 6, notes: null,
        warnings: expect.arrayContaining([expect.objectContaining({ code: 'published_key.changed', path: ['nodes', id, 'key'] })]),
      })
      const second = versionInfo.parse(secondResponse)
      expect(second.schemaHash).not.toBe(first.schemaHash)
      expect(await versions()).toEqual([
        { id: first.id, version: 1, rev: '5', schema: draft, hash: first.schemaHash },
        { id: second.id, version: 2, rev: '6', schema: edited, hash: second.schemaHash },
      ])
      await expect(database.withTenant(tenantId, tx => tx.query(
        'UPDATE core.form_versions SET notes = $3 WHERE tenant_id = $1 AND id = $2', [tenantId, first.id, 'Overwrite'],
      ))).rejects.toMatchObject({ code: '42501' })
      expect(await pool.query('SELECT status, current_version_id AS id, draft_rev::text AS rev FROM core.forms WHERE tenant_id = $1 AND id = $2',
        [tenantId, formId])).toEqual([{ status: 'published', id: second.id, rev: '6' }])
      expect(await events()).toEqual([first, second].map(version => ({ payload: expect.objectContaining({
        subject: { type: 'form', id: formId }, data: { versionId: version.id, version: version.version, draftRev: version.draftRev },
      }) })))

      expect((await readVersion(formId)).status).toBe(403)
      await pool.query("UPDATE core.workspace_grants SET permissions = ARRAY['forms:read'] WHERE tenant_id = $1 AND id = $2", [tenantId, grantId])
      expect((await publish(formId, {})).status).toBe(403)
      const firstPage = await readVersion(formId, '?limit=1')
      expect(firstPage.status).toBe(200)
      const listing = v.strictObject({ items: v.array(v.unknown()), nextCursor: v.string() }).parse(await firstPage.json())
      expect(listing.items).toEqual([expect.objectContaining({ id: second.id, formId, version: 2, current: true, draftRev: 6, notes: null })])
      expect(listing.items[0]).not.toHaveProperty('schema')
      const nextPage = await readVersion(formId, `?limit=1&cursor=${encodeURIComponent(listing.nextCursor)}`)
      expect(nextPage.status).toBe(200)
      expect(await nextPage.json()).toMatchObject({
        items: [{ id: first.id, version: 1, current: false, draftRev: 5, notes: 'First review' }], nextCursor: null,
      })
      const detail = await readVersion(formId, '/' + first.id)
      expect(detail.status).toBe(200)
      expect(await detail.json()).toMatchObject({
        id: first.id, current: false, schema: draft, schemaHash: first.schemaHash, pluginLock: first.pluginLock,
      })
      const comparePath = `/${first.id}/diff/${second.id}`
      const compare = await readVersion(formId, comparePath)
      expect(compare.status).toBe(200)
      expect(compare.headers.get('cache-control')).toBe('no-store')
      expect(await compare.json()).toEqual({
        before: 1, after: 2, changes: {
          nodes: [{ id, label: { en: 'Total' }, key: 'total', kind: 'changed', moved: false, paths: [['key'], ['label', 'en']] }],
          pages: [], settings: [],
        },
      })
      const same = await readVersion(formId, `/${first.id}/diff/${first.id}`)
      expect(same.status).toBe(200)
      expect(await same.json()).toEqual({ before: 1, after: 1, changes: { nodes: [], pages: [], settings: [] } })
      expect((await readVersion(formId, `/${first.id}/diff/${newId('fv')}`)).status).toBe(404)
      expect((await readVersion(restricted, comparePath)).status).toBe(403)
      expect((await readVersion(formId, '/' + newId('fv'))).status).toBe(404)
      expect((await readVersion(restricted, '/' + first.id)).status).toBe(403)
      const secondaryGrant = newId('wsg')
      await pool.query(`
        INSERT INTO core.workspace_grants (id, tenant_id, workspace_id, principal_type, principal_id, permissions)
        VALUES ($1, $2, $3, 'role', $4, ARRAY['forms:read'])
      `, [secondaryGrant, tenantId, hidden, roleId])
      expect((await readVersion(restricted, '/' + first.id)).status).toBe(404)
      expect((await readVersion(restricted, comparePath)).status).toBe(404)
      expect((await readVersion(restricted, `?cursor=${encodeURIComponent(listing.nextCursor)}`)).status).toBe(422)
      const foreignTenant = newId('tnt')
      const foreignWorkspace = newId('ws')
      const foreignForm = newId('frm')
      const foreignVersion = newId('fv')
      await pool.query("INSERT INTO core.tenants (id, slug, name, status, plan_id) VALUES ($1, 'other-comparison', 'Other', 'active', 'realtime-test')", [foreignTenant])
      await pool.query("INSERT INTO core.workspaces (id, tenant_id, name) VALUES ($1, $2, 'Other')", [foreignWorkspace, foreignTenant])
      await pool.query(`
        INSERT INTO core.forms (id, tenant_id, workspace_id, title, slug, status, draft_schema, created_by)
        SELECT $3, $4, $5, 'Other form', 'other-form', 'draft', draft_schema, created_by FROM core.forms WHERE tenant_id = $1 AND id = $2
      `, [tenantId, formId, foreignForm, foreignTenant, foreignWorkspace])
      await pool.query(`
        INSERT INTO core.form_versions (id, tenant_id, form_id, version, draft_rev, schema, schema_hash, plugin_lock, published_by)
        SELECT $3, $4, $5, 1, draft_rev, schema, schema_hash, plugin_lock, published_by FROM core.form_versions WHERE tenant_id = $1 AND id = $2
      `, [tenantId, first.id, foreignVersion, foreignTenant, foreignForm])
      expect((await readVersion(formId, `/${first.id}/diff/${foreignVersion}`)).status).toBe(404)
      expect((await readVersion(foreignForm, `/${foreignVersion}/diff/${foreignVersion}`)).status).toBe(404)
      expect(await pool.query('SELECT draft_rev::text AS rev FROM core.forms WHERE tenant_id = $1 AND id = $2', [tenantId, formId]))
        .toEqual([{ rev: '6' }])
      expect(await versions()).toHaveLength(2)
      expect(await events()).toHaveLength(2)

      const readLibrary = () => app.fetch(new Request('http://127.0.0.1/api/v1/forms', { headers: { cookie } }))
      const library = await readLibrary()
      expect(library.status).toBe(200)
      expect(await library.json()).toMatchObject({ items: expect.arrayContaining([
        expect.objectContaining({ id: formId, currentVersionId: second.id, currentVersion: 2 }),
        expect.objectContaining({ id: restricted, currentVersionId: null, currentVersion: null }),
      ]) })
      const recordUrl = `http://127.0.0.1/api/v1/forms/${formId}`
      const record = await app.fetch(new Request(recordUrl, { headers: { cookie } }))
      const etag = record.headers.get('etag') ?? expect.unreachable('Expected the form ETag')
      const archive = () => app.fetch(new Request(recordUrl, { method: 'DELETE', headers: { cookie, 'If-Match': etag, 'X-WF-CSRF': csrfToken } }))
      expect((await archive()).status).toBe(403)
      await pool.query("UPDATE core.workspace_grants SET permissions = ARRAY['forms:read', 'forms:delete'] WHERE tenant_id = $1 AND id = $2",
        [tenantId, grantId])
      expect((await archive()).status).toBe(204)
      expect(await (await readLibrary()).json()).toMatchObject({ items: [{ id: restricted }] })
      expect(await versions()).toHaveLength(2)
    } finally { await kernel.stop() }
  })
}, 25_000)


test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')('rejects foreign, archived, and invalid dataset bindings during check and publication', async () => {
  await withTestDatabase(async ({ pool }) => {
    await runCoreMigrations(pool)
    const masterKey = Buffer.alloc(32, 113)
    const { database, tenantId, formId, roleId, cookie, csrfToken } = await seedRealtimeForm(pool, masterKey)
    await pool.query("UPDATE core.roles SET permissions = array_append(permissions, 'forms:publish') WHERE tenant_id = $1 AND id = $2", [tenantId, roleId])
    const plugin = 'dataset-binding-fixture'
    await pool.query("INSERT INTO core.plugin_installations (plugin_id, version, trust, manifest, status) VALUES ($1,'1.0.0','core','{}','installed')", [plugin])
    await pool.query('INSERT INTO core.tenant_plugins (tenant_id, plugin_id, enabled) VALUES ($1,$2,true)', [tenantId, plugin])
    const nodeId = newId('nd')
    const base = emptySchema('en')
    const configure = (valueColumn: string, labelColumn: string, afterDays?: number) => {
      const settings = { ...base.settings, ...(afterDays !== undefined && { retention: { afterDays, action: 'anonymize' } }) }
      const schema = { ...base, settings, pages: base.pages.map(page => ({ ...page, children: [nodeId] })), nodes: {
        [nodeId]: { id: nodeId, kind: 'field', type: plugin + '/choice', typeVersion: 1, key: 'city', layout: { span: 12 }, props: {
          optionsSource: { kind: 'dataset', datasetKey: 'cities', valueColumn, labelColumn },
        } },
      } }
      return pool.query('UPDATE core.forms SET draft_schema = $3 WHERE tenant_id = $1 AND id = $2', [tenantId, formId, schema])
    }
    await configure('code', 'name')
    const other = newId('tnt')
    await pool.query("INSERT INTO core.tenants (id,slug,name,plan_id,status) VALUES ($1,'other-directory','Other','realtime-test','active')", [other])
    const columns = JSON.stringify([{ key: 'name', label: 'Name', type: 'string' }, { key: 'code', label: 'Code', type: 'number' },
      { key: 'active', label: 'Active', type: 'boolean' }])
    const dataset = (scope: string) => pool.query(`INSERT INTO core.datasets (id, tenant_id, key, name, columns, row_key_column)
      VALUES ($1,$2,'cities','Cities',$3::text::jsonb,'code')`, [newId('ds'), scope, columns])
    await dataset(other)
    const kernel = await createWrongformKernel({ directory: process.cwd(), database, plugins: [], hookLogger: { warn() {}, error() {} } })
    const field = { name: 'choice', kind: 'field', version: 1, propsSchema: choicePropsSchema, exprType: 'string' }
    kernel.registries.fields.registerForReload(plugin, field)
    try {
      const sessions = createIdentitySessions(database, { masterKey })
      const { resolvePermissions } = kernel.authorization ?? expect.unreachable('Expected authorization')
      const app = createHttpApp({
        version: '1.0.0', readiness: { postgres: () => true, migrations: () => true, criticalPlugins: () => true },
        security: { requests: kernel.requests, authenticate: createSessionAuthenticator({ sessions, resolvePermissions }) },
        routes: [...createFormPublicationRoutes(kernel, 365), ...createBuilderCatalogRoutes(kernel, 365)],
      })
      const request = (action: 'check' | 'publish') => app.fetch(new Request('https://forms.example.test/api/v1/forms/' + formId + '/' + action, {
        method: 'POST', headers: { cookie, 'X-WF-CSRF': csrfToken, 'Content-Type': 'application/json' }, body: '{}',
      }))
      const issue = (name: string, property: string) => expect.objectContaining({ code: 'dataset.' + name,
        path: ['nodes', nodeId, 'props', 'optionsSource', property] })
      expect(await (await request('check')).json()).toMatchObject({ valid: false, issues: [issue('unavailable', 'datasetKey')] })
      const missing = await request('publish')
      expect(missing.status).toBe(422)
      expect(await missing.json()).toMatchObject({ issues: [issue('unavailable', 'datasetKey')] })
      await dataset(tenantId)
      await configure('active', 'code')
      expect(await (await request('check')).json()).toMatchObject({ valid: false, issues: [issue('value_column', 'valueColumn'), issue('label_column', 'labelColumn')] })
      await configure('code', 'name')
      await pool.query("UPDATE core.datasets SET archived_at = now() WHERE tenant_id = $1 AND key = 'cities'", [tenantId])
      expect(await (await request('check')).json()).toMatchObject({ valid: false, issues: [issue('unavailable', 'datasetKey')] })
      await pool.query("UPDATE core.datasets SET archived_at = NULL WHERE tenant_id = $1 AND key = 'cities'", [tenantId])
      await configure('code', 'name', 366)
      const retention = { code: 'retention.installation_limit', path: ['settings', 'retention', 'afterDays'] }
      expect(await (await request('check')).json()).toMatchObject({ valid: false, issues: [retention] })
      const overLimit = await request('publish')
      expect(overLimit.status).toBe(422)
      expect(await overLimit.json()).toMatchObject({ issues: [retention] })
      await configure('code', 'name', 365)
      expect(await (await request('check')).json()).toMatchObject({ valid: true, issues: [] })
      expect((await request('publish')).status).toBe(201)
    } finally { await kernel.stop() }
  })
}, 25_000)

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')('pins only the organization scripts used in each publication', async () => {
  await withTestDatabase(async ({ pool }) => {
    await runCoreMigrations(pool)
    const masterKey = Buffer.alloc(32, 73)
    const { database, tenantId, formId, roleId, cookie, csrfToken } = await seedRealtimeForm(pool, masterKey)
    await pool.query("UPDATE core.roles SET permissions = array_append(permissions, 'forms:publish') WHERE tenant_id = $1 AND id = $2", [tenantId, roleId])
    const other = newId('tnt')
    await pool.query(`INSERT INTO core.tenants (id, slug, name, plan_id, status) VALUES ($1,'other-publishing','Other','realtime-test','active')`, [other])
    const used = newId('tsc')
    const unused = newId('tsc')
    const foreign = newId('tsc')
    const first = 'export default () => "First private fixture source"'
    const second = 'export default () => "Second private fixture source"'
    const hash = (source: string) => createHash('sha256').update(source).digest('hex')
    const storeVersion = (tenant: string, id: string, version: number, source: string) => pool.query(`
      INSERT INTO core.tenant_script_versions (tenant_id, script_id, version, source, source_hash, created_by)
      SELECT tenant_id, id, $3, $4, $5, created_by FROM core.tenant_scripts WHERE tenant_id = $1 AND id = $2
    `, [tenant, id, version, source, hash(source)])
    for (const [tenant, id, name] of [[tenantId, used, 'display'], [tenantId, unused, 'unused'], [other, foreign, 'foreign']] as const) {
      await pool.query(`INSERT INTO core.tenant_scripts (id, tenant_id, kind, name, created_by)
        SELECT $3, $4, 'function', $5, created_by FROM core.forms WHERE tenant_id = $1 AND id = $2`, [tenantId, formId, id, tenant, name])
      await storeVersion(tenant, id, 1, first)
      await pool.query("UPDATE core.tenant_scripts SET status = 'active', active_version = 1 WHERE tenant_id = $1 AND id = $2", [tenant, id])
    }
    await storeVersion(tenantId, used, 2, second)
    const validator = newId('tsc')
    const initialRule = 'export default ({ value }) => value !== "Initial private validation source"'
    const revisedRule = 'export default ({ value }) => value !== "Revised private validation source"'
    for (const [owner, script, name, active] of [
      [tenantId, validator, 'display', true], [tenantId, newId('tsc'), 'unused_rule', true],
      [other, newId('tsc'), 'foreign_rule', true], [tenantId, newId('tsc'), 'draft_rule', false],
    ] as const) {
      await pool.query(`INSERT INTO core.tenant_scripts (id, tenant_id, kind, name, created_by)
        SELECT $3, $4, 'validator', $5, created_by FROM core.forms WHERE tenant_id = $1 AND id = $2`, [tenantId, formId, script, owner, name])
      await storeVersion(owner, script, 1, initialRule)
      if (active) await pool.query("UPDATE core.tenant_scripts SET status = 'active', active_version = 1 WHERE tenant_id = $1 AND id = $2", [owner, script])
    }
    await storeVersion(tenantId, validator, 2, revisedRule)
    await pool.query(`INSERT INTO core.plugin_installations (plugin_id, version, trust, manifest, status)
      VALUES ('fixture-field','1.0.0','core','{}','installed'), ('tenant','1.0.0','core','{}','installed')`)
    await pool.query("INSERT INTO core.tenant_plugins (tenant_id,plugin_id,enabled) VALUES ($1,'fixture-field',true), ($1,'tenant',false)", [tenantId])
    const base = emptySchema('en')
    const field = newId('nd')
    const save = (functionName: string, validatorName = 'display') => pool.query(`UPDATE core.forms SET draft_schema = $3 WHERE tenant_id = $1 AND id = $2`, [tenantId, formId, {
      ...base, variables: [{ name: 'value', value: `tenant.${functionName}()` }],
      pages: base.pages.map(page => ({ ...page, children: [field] })),
      nodes: { [field]: { id: field, kind: 'field', type: 'fixture-field/text', typeVersion: 1, key: 'name', props: {},
        layout: { span: 12 }, validations: [{ id: 'tenant/' + validatorName, params: { literal: 'keep' } }] } },
    }])
    const kernel = await createWrongformKernel({ directory: process.cwd(), database, plugins: [], hookLogger: { warn() {}, error() {} } })
    try {
      const paramsSchema = v.strictObject({})
      const textField = {
        name: 'text', kind: 'field', version: 1, exprType: 'string', propsSchema: paramsSchema, valueSchema: () => v.string(),
      }
      const conflictingValidator = { name: 'display', paramsSchema, validate: () => null }
      kernel.registries.fields.registerForReload('fixture-field', textField)
      kernel.registries.validators.registerForReload('tenant', conflictingValidator)
      const sessions = createIdentitySessions(database, { masterKey })
      const { resolvePermissions } = kernel.authorization ?? expect.unreachable('Expected the organization authorizer')
      const app = createHttpApp({
        version: '1.0.0', readiness: { postgres: () => true, migrations: () => true, criticalPlugins: () => true },
        security: { requests: kernel.requests, authenticate: createSessionAuthenticator({ sessions, resolvePermissions }) },
        routes: [...createFormPublicationRoutes(kernel), ...createBuilderCatalogRoutes(kernel)],
      })
      const publish = () => app.fetch(new Request(`http://127.0.0.1/api/v1/forms/${formId}/publish`, {
        method: 'POST', headers: { cookie, 'X-WF-CSRF': csrfToken, 'Content-Type': 'application/json' }, body: '{"expectedDraftRev":0}',
      }))
      const locks = () => pool.query('SELECT script_lock AS lock FROM core.form_versions WHERE tenant_id = $1 AND form_id = $2 ORDER BY version', [tenantId, formId])
      await save('foreign')
      expect((await publish()).status).toBe(422)
      expect(await locks()).toEqual([])

      for (const unavailable of ['foreign_rule', 'draft_rule']) {
        await save('display', unavailable)
        expect((await publish()).status).toBe(422)
      }
      expect(await locks()).toEqual([])
      await save('display')
      const checked = await app.fetch(new Request(`http://127.0.0.1/api/v1/forms/${formId}/check`, {
        method: 'POST', headers: { cookie, 'X-WF-CSRF': csrfToken },
      }))
      expect(await checked.json()).toMatchObject({ valid: true })
      const published = await publish()
      expect(published.status).toBe(201)
      const receipt = await published.text()
      expect(receipt).not.toContain(first)
      expect(receipt).not.toContain(hash(first))
      expect(receipt).not.toContain(initialRule)
      expect(receipt).not.toContain(hash(initialRule))
      const firstLock = {
        'tenant.display': { id: used, version: 1, sourceHash: hash(first) },
        'tenant/display': { id: validator, version: 1, sourceHash: hash(initialRule) },
      }
      expect(await locks()).toEqual([{ lock: firstLock }])
      await pool.query('UPDATE core.tenant_scripts SET active_version = 2 WHERE tenant_id = $1 AND id = ANY($2::text[])', [tenantId, [used, validator]])
      expect((await publish()).status).toBe(201)
      const next = {
        'tenant.display': { id: used, version: 2, sourceHash: hash(second) },
        'tenant/display': { id: validator, version: 2, sourceHash: hash(revisedRule) },
      }
      expect(await locks()).toEqual([{ lock: firstLock }, { lock: next }])
      const events = await pool.query("SELECT payload FROM core.outbox WHERE tenant_id = $1 AND type = 'form.published'", [tenantId])
      expect(events).toHaveLength(2)
      for (const source of [first, second, initialRule, revisedRule]) expect(JSON.stringify(events)).not.toContain(source)
      await pool.query("UPDATE core.tenant_plugins SET enabled = true WHERE tenant_id = $1 AND plugin_id = 'tenant'", [tenantId])
      const conflict = await publish()
      expect(conflict.status).toBe(422)
      expect(await conflict.json()).toMatchObject({ issues: expect.arrayContaining([{ code: 'validator.tenant_script_conflict',
        path: ['nodes', field, 'validations', 0, 'id'], message: expect.any(String) }]) })
      expect(await locks()).toEqual([{ lock: firstLock }, { lock: next }])
    } finally { await kernel.stop() }
  })
}, 25_000)

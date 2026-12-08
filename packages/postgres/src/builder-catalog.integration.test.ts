import { createHash } from 'node:crypto'
import { v } from '@oxog/vld'
import { createIdentitySessions, createWrongformKernel, emptySchema, newId, runCoreMigrations } from '@wrongform/kernel'
import { createBuilderCatalogRoutes, createHttpApp, createSessionAuthenticator, sessionCookies } from '@wrongform/server'
import { expect, test } from 'vitest'
import { identityDatabase } from './identity-test-fixture.js'
import { withTestDatabase } from './test-database.js'

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')('exposes scoped builder data and checks the saved revision without publishing', async () => {
  await withTestDatabase(async ({ pool }) => {
    await runCoreMigrations(pool)
    const tenant = newId('tnt')
    const other = newId('tnt')
    const workspace = newId('ws')
    const hidden = newId('ws')
    const actor = newId('usr')
    const role = newId('rol')
    const form = newId('frm')
    const restricted = newId('frm')
    await pool.query("INSERT INTO core.plans (id, name, limits) VALUES ('setup', 'Test', '{}')")
    await pool.query(`INSERT INTO core.tenants (id, slug, name, status, plan_id)
      VALUES ($1, 'builder', 'Builder', 'active', 'setup'), ($2, 'other', 'Other', 'active', 'setup')`, [tenant, other])
    await pool.query("INSERT INTO core.workspaces (id, tenant_id, name) VALUES ($1, $3, 'Visible'), ($2, $3, 'Hidden')", [workspace, hidden, tenant])
    await pool.query("INSERT INTO core.users (id, name, email) VALUES ($1, 'Editor', 'builder@example.test')", [actor])
    await pool.query("INSERT INTO core.roles (id, tenant_id, key, name, permissions) VALUES ($1, $2, 'builder', 'Editor', '{}')", [role, tenant])
    await pool.query("INSERT INTO core.memberships (id, tenant_id, user_id, role_id, status) VALUES ($1, $2, $3, $4, 'active')", [newId('mem'), tenant, actor, role])
    await pool.query(`INSERT INTO core.workspace_grants (id, tenant_id, workspace_id, principal_type, principal_id, permissions)
      VALUES ('builder-access', $1, $2, 'role', $3, ARRAY['forms:read'])`, [tenant, workspace, role])
    await pool.query(`INSERT INTO core.plugin_installations (plugin_id, version, trust, manifest, status)
      VALUES ('builder-fixture', '1.0.0', 'core', '{}', 'installed'), ('disabled-fixture', '1.0.0', 'core', '{}', 'installed')`)
    await pool.query(`INSERT INTO core.tenant_plugins (tenant_id, plugin_id, enabled)
      VALUES ($1, 'builder-fixture', true), ($1, 'disabled-fixture', false)`, [tenant])
    const initial = emptySchema('en')
    const first = newId('nd')
    const outdated = newId('nd')
    const page = initial.pages[0] ?? expect.unreachable('Missing page')
    const number = { id: first, kind: 'field', type: 'builder-fixture/amount', typeVersion: 1, key: 'amount',
      props: { precision: 2 }, layout: { span: 12 }, label: { en: 'Amount' } }
    const validDraft = { ...initial, pages: [{ ...page, children: [first] }], nodes: { [first]: number },
      variables: [{ name: 'enabled', value: 'sample.ready()' }] }
    const invalidDraft = { ...validDraft, pages: [{ ...page, children: [first, outdated] }],
      nodes: {
        [first]: { ...number, logic: { visible: 'missing_key > 0', enabled: '(1' },
          validations: [{ id: 'builder-fixture/min', params: { min: 'no' } }, { id: 'disabled-fixture/min' }] },
        [outdated]: { ...number, id: outdated, key: 'outdated', typeVersion: 2 },
      },
    }
    await pool.query(`INSERT INTO core.forms (id, tenant_id, workspace_id, slug, title, status, draft_schema, draft_rev, created_by)
      VALUES ($1, $3, $4, 'main', 'Main', 'draft', $6::jsonb, 5, $7), ($2, $3, $5, 'hidden', 'Hidden', 'draft', $6::jsonb, 5, $7)`,
    [form, restricted, tenant, workspace, hidden, invalidDraft, actor])
    const block = newId('blk')
    const foreign = newId('blk')
    const fragment = { rootIds: [first], nodes: { [first]: number } }
    await pool.query(`INSERT INTO core.blocks (id, tenant_id, name, description, current_version)
      VALUES ($1, $2, 'Shared', 'A shared block', 2), ($3, $4, 'Foreign', 'A foreign block', 1)`, [block, tenant, foreign, other])
    await pool.query(`INSERT INTO core.block_versions (block_id, version, tenant_id, fragment)
      VALUES ($1, 1, $2, $5::jsonb), ($1, 2, $2, $5::jsonb), ($3, 1, $4, $5::jsonb)`, [block, tenant, foreign, other, fragment])

    const database = identityDatabase(pool)
    const kernel = await createWrongformKernel({ directory: process.cwd(), database, plugins: [], hookLogger: { warn() {}, error() {} } })
    const activePhone = { name: 'phone:US', country: 'US', callingCode: '+1', nationalPattern: '[2-9][0-9]{9}', example: '(202) 555-0146' }
    const disabledPhone = { ...activePhone, name: 'phone:TR', country: 'TR', callingCode: '+90' }
    kernel.registries.locales.registerForReload('builder-fixture', activePhone)
    kernel.registries.locales.registerForReload('disabled-fixture', disabledPhone)
    const contribution = {
      name: 'amount', kind: 'field', version: 1, label: { en: 'Amount' }, category: 'basic', icon: 'number',
      propsSchema: v.strictObject({ precision: v.number() }), defaultProps: { precision: 2 }, exprType: 'number',
      ai: { description: 'Amount', hidden: 'omit-me' },
      check: (_node: unknown, _schema: unknown, data: unknown) => {
        expect(data).toMatchObject({ locales: { phone: { US: { country: 'US', callingCode: '+1', pluginId: 'builder-fixture' } } } })
        expect(data).not.toHaveProperty('locales.phone.TR')
        return [{ code: 'fixture.check', severity: 'warning', path: ['nodes', first, 'props'] }]
      },
      privateSetting: 'omit-me',
    }
    kernel.registries.fields.registerForReload('builder-fixture', contribution)
    kernel.registries.fields.registerForReload('disabled-fixture', contribution)
    const validator = { name: 'min', paramsSchema: v.strictObject({ min: v.number() }), messageKey: 'fixture.min' }
    kernel.registries.validators.registerForReload('builder-fixture', validator)
    const fn = { name: 'ready', callName: 'sample.ready', signature: { params: [], returns: () => 'boolean' }, impl: () => true }
    kernel.registries.functions.registerForReload('builder-fixture', fn)
    for (const name of ['collision-one', 'collision-two']) {
      const collision = { ...fn, name, callName: 'sample.collision' }
      kernel.registries.functions.registerForReload('builder-fixture', collision)
    }
    const pluginBlock = { name: 'sample', label: { en: 'Sample block' }, category: 'general', fragment, ai: { description: 'Sample' } }
    kernel.registries.blocks.registerForReload('builder-fixture', pluginBlock)
    let publishHooks = 0
    kernel.hooks.on({ id: 'builder-fixture', trust: 'core' }, 'form.beforePublish', () => { publishHooks += 1 })
    const sessions = createIdentitySessions(database, { masterKey: new Uint8Array(32).fill(59) })
    const session = await sessions.issue(actor, { mfaSatisfied: false })
    await sessions.switchTenant(session, tenant)
    const { resolvePermissions } = kernel.authorization ?? expect.unreachable('Missing authorizer')
    const app = createHttpApp({
      version: '1.0.0', readiness: { postgres: () => true, migrations: () => true, criticalPlugins: () => true },
      security: { requests: kernel.requests, authenticate: createSessionAuthenticator({ sessions, resolvePermissions }) },
      routes: createBuilderCatalogRoutes(kernel),
    })
    const request = (path: string, method = 'GET') => app.fetch(new Request('http://127.0.0.1/api/v1' + path, {
      method, headers: { cookie: sessionCookies(session).map(cookie => cookie.split(';', 1)[0]).join('; '), 'x-wf-csrf': session.csrfToken },
    }))
    async function read(response: Response) {
      const body: unknown = await response.json()
      expect(response.status, JSON.stringify(body)).toBe(200)
      return body
    }
    try {
      expect((await request('/registry')).status).toBe(403)
      expect((await request('/registry?workspaceId=' + hidden)).status).toBe(403)
      const result = await read(await request('/registry?workspaceId=' + workspace))
      expect(result).toMatchObject({
        fields: [{ id: 'builder-fixture/amount', kind: 'field', version: 1,
          propsSchema: { properties: { precision: { type: 'number' } } }, defaultProps: { precision: 2 } }],
        validators: [{ id: 'builder-fixture/min', kind: 'local', paramsSchema: { properties: { min: { type: 'number' } } } }],
        functions: [{ id: 'builder-fixture/ready', name: 'sample.ready', signature: { returns: 'unknown' } }],
        blocks: [{ id: block, source: 'tenant', version: 2, fragment }, { id: 'builder-fixture/sample', source: 'plugin', fragment }],
      })
      expect(JSON.stringify(result)).not.toContain('omit-me')
      expect(JSON.stringify(result)).not.toContain(foreign)
      expect((await request(`/forms/${restricted}/check`, 'POST')).status).toBe(403)
      expect(await read(await request(`/forms/${form}/check`, 'POST'))).toMatchObject({
        rev: 5, valid: false, issues: expect.arrayContaining([
          expect.objectContaining({ code: 'expr.unknown_ref', severity: 'error', path: ['nodes', first, 'logic', 'visible'] }),
          expect.objectContaining({ code: 'expr.syntax', path: ['nodes', first, 'logic', 'enabled'], start: expect.any(Number), end: expect.any(Number) }),
          expect.objectContaining({ code: 'type.unknown', path: ['nodes', outdated, 'typeVersion'] }),
          expect.objectContaining({ code: 'validator.params_invalid', path: ['nodes', first, 'validations', 0, 'params', 'min'] }),
          expect.objectContaining({ code: 'validator.unknown', path: ['nodes', first, 'validations', 1, 'id'] }),
          { code: 'fixture.check', severity: 'warning', path: ['nodes', first, 'props'] },
        ]),
      })
      await pool.query('UPDATE core.forms SET draft_schema = $3::jsonb WHERE tenant_id = $1 AND id = $2', [tenant, form, validDraft])
      expect(await read(await request(`/forms/${form}/check`, 'POST'))).toEqual({
        rev: 5, valid: true, issues: [{ code: 'fixture.check', severity: 'warning', path: ['nodes', first, 'props'] }],
      })
      const source = 'export default () => "private fixture source"'
      const hash = createHash('sha256').update(source).digest('hex')
      for (const [owner, scriptName, active] of [[tenant, 'ready', true], [tenant, 'draft_only', false], [other, 'foreign_only', true]] as const) {
        const script = newId('tsc')
        await pool.query(`
          INSERT INTO core.tenant_scripts (id, tenant_id, kind, name, created_by)
          VALUES ($1,$2,'function',$3,$4)
        `, [script, owner, scriptName, actor])
        await pool.query(`
          INSERT INTO core.tenant_script_versions (tenant_id, script_id, version, source, source_hash, created_by)
          VALUES ($1,$2,1,$3,$4,$5)
        `, [owner, script, source, hash, actor])
        if (active) await pool.query("UPDATE core.tenant_scripts SET status = 'active', active_version = 1 WHERE tenant_id = $1 AND id = $2", [owner, script])
      }
      const checkFunction = async (value: string) => {
        await pool.query('UPDATE core.forms SET draft_schema = $3::jsonb WHERE tenant_id = $1 AND id = $2',
          [tenant, form, { ...validDraft, variables: [{ name: 'enabled', value }] }])
        return read(await request(`/forms/${form}/check`, 'POST'))
      }
      const known = await checkFunction('tenant.ready()')
      expect(known).toMatchObject({ valid: true })
      expect(JSON.stringify(known)).not.toContain(source)
      for (const name of ['draft_only', 'foreign_only']) {
        const unavailable = await checkFunction(`tenant.${name}()`)
        expect(unavailable).toMatchObject({ valid: false, issues: expect.arrayContaining([expect.objectContaining({ severity: 'error' })]) })
      }
      expect(publishHooks).toBe(0)
      expect(await pool.query('SELECT draft_rev::text AS rev, status FROM core.forms WHERE tenant_id = $1 AND id = $2', [tenant, form]))
        .toEqual([{ rev: '5', status: 'draft' }])
    } finally { await kernel.stop() }
  })
}, 25_000)

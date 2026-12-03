import { v } from '@oxog/vld'
import { createIdentitySessions, createWrongformKernel, emptySchema, newId, runCoreMigrations } from '@wrongform/kernel'
import { createHttpApp, createSessionAuthenticator, createSubmissionListRoute } from '@wrongform/server'
import { expect, test } from 'vitest'
import { seedRealtimeForm } from './draft-realtime-test-fixture.js'
import { withTestDatabase } from './test-database.js'

const runInPostgres = test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')
const masterKey = Buffer.alloc(32, 211)
const baseUrl = 'https://forms.example.test'
const plugin = 'inbox-fixture'
const inboxPage = v.object({
  items: v.array(v.object({ id: v.string(), number: v.number(), cells: v.record(v.unknown()), truncatedColumns: v.array(v.string()) })),
  fields: v.array(v.object({ field: v.string(), kind: v.string(), label: v.unknown().optional() })),
  nextCursor: v.string().nullable(),
})

async function withInbox(run: (fixture: Awaited<ReturnType<typeof inboxFixture>>) => Promise<void>) {
  await withTestDatabase(async ({ pool }) => {
    const fixture = await inboxFixture(pool)
    try { await run(fixture) } finally { await fixture.kernel.stop() }
  })
}

async function inboxFixture(pool: Parameters<typeof seedRealtimeForm>[0]) {
  await runCoreMigrations(pool)
  const { database, tenantId, formId, roleId, cookie } = await seedRealtimeForm(pool, masterKey)
  const base = emptySchema('en')
  const rank = newId('nd')
  const note = newId('nd')
  const node = { kind: 'field', typeVersion: 1, props: {}, layout: { span: 12 } } as const
  const published = { ...base, pages: base.pages.map(page => ({ ...page, children: [rank, note] })), nodes: {
    [rank]: { ...node, id: rank, key: 'rank', type: plugin + '/number', label: { en: 'Rating' } },
    [note]: { ...node, id: note, key: 'note', type: plugin + '/text' },
  } }
  await pool.query("INSERT INTO core.plugin_installations (plugin_id, version, trust, manifest, status) VALUES ($1,'1.0.0','core','{}','installed')", [plugin])
  await pool.query('INSERT INTO core.tenant_plugins (tenant_id,plugin_id,enabled) VALUES ($1,$2,true)', [tenantId, plugin])
  const versionId = newId('fv')
  await pool.query(`
    INSERT INTO core.form_versions (id,tenant_id,form_id,version,schema,schema_hash,plugin_lock,draft_rev,published_by)
    VALUES ($1,$2,$3,1,$4::jsonb,'fixture',$5::jsonb,0,'fixture')
  `, [versionId, tenantId, formId, published, { [plugin]: '1.0.0' }])
  await pool.query("UPDATE core.forms SET current_version_id = $3, status = 'published' WHERE tenant_id = $1 AND id = $2", [tenantId, formId, versionId])
  async function response(number: number, values: Readonly<Record<string, unknown>>, status = 'new') {
    const id = newId('sub')
    await pool.query(`
      INSERT INTO core.submissions (id,tenant_id,form_id,form_version_id,number,status,"values",meta,created_at)
      VALUES ($1,$2,$3,$4,$5,$6,$7::jsonb,'{"source":"web"}','2026-03-16T12:15:00Z')
    `, [id, tenantId, formId, versionId, number, status, values])
    return id
  }
  const kernel = await createWrongformKernel({ directory: process.cwd(), database, plugins: [], hookLogger: { warn() {}, error() {} } })
  const field = { kind: 'field', version: 1, propsSchema: v.strictObject({}) }
  const numberField = { ...field, name: 'number', exprType: 'number' }
  const textField = { ...field, name: 'text', exprType: 'string' }
  kernel.registries.fields.registerForReload(plugin, numberField)
  kernel.registries.fields.registerForReload(plugin, textField)
  const { resolvePermissions } = kernel.authorization ?? expect.unreachable('Expected authorization')
  const sessions = createIdentitySessions(database, { masterKey })
  const app = createHttpApp({
    version: '1.0.0', readiness: { postgres: () => true, migrations: () => true, criticalPlugins: () => true },
    security: { requests: kernel.requests, authenticate: createSessionAuthenticator({ sessions, resolvePermissions }) },
    routes: [createSubmissionListRoute({ ...kernel, isCurrentPlugin: id => id === plugin })],
  })
  function list(query: Readonly<Record<string, string>> = {}, authorizedCookie: string | null = cookie, form = formId) {
    const url = new URL('/api/v1/forms/' + form + '/submissions', baseUrl)
    for (const [key, value] of Object.entries(query)) url.searchParams.set(key, value)
    return app.fetch(new Request(url, { headers: authorizedCookie ? { cookie: authorizedCookie } : {} }))
  }
  const grant = () => pool.query("UPDATE core.roles SET permissions = ARRAY['submissions:read'] WHERE tenant_id = $1 AND id = $2", [tenantId, roleId])
  const grantWorkspace = () => pool.query(`
    INSERT INTO core.workspace_grants (id, tenant_id, workspace_id, principal_type, principal_id, permissions)
    SELECT 'inbox-fixture', tenant_id, workspace_id, 'role', $3, ARRAY['submissions:read']
    FROM core.forms WHERE tenant_id = $1 AND id = $2
  `, [tenantId, formId, roleId])
  async function anotherForm(tenant: string, slug: string) {
    const workspace = newId('ws')
    const form = newId('frm')
    await pool.query("INSERT INTO core.workspaces (id, tenant_id, name) VALUES ($1,$2,'Other workspace')", [workspace, tenant])
    await pool.query(`
      INSERT INTO core.forms (id,tenant_id,workspace_id,title,slug,status,draft_schema,created_by)
      VALUES ($1,$2,$3,'Another form',$4,'draft',$5::jsonb,'fixture')
    `, [form, tenant, workspace, slug, base])
    return form
  }
  return { pool, tenantId, kernel, formId, grant, grantWorkspace, anotherForm, list, response }
}

runInPostgres('lists only authorized live forms, with current publication fields and bounded preview cells', async () => {
  await withInbox(async ({ list, grantWorkspace, anotherForm, pool, tenantId, response }) => {
    const first = await response(1, { rank: 2, note: 'Example' })
    const large = await response(2, { rank: 5, note: 'x'.repeat(2_200) })
    await response(3, { rank: 8, note: 'Later' }, 'reviewing')
    expect((await list({}, null)).status).toBe(401)
    expect((await list()).status).toBe(403)
    await grantWorkspace()
    const anotherTenant = newId('tnt')
    await pool.query(`INSERT INTO core.tenants (id, slug, name, status, plan_id)
      VALUES ($1,'external-inbox','External inbox','active','realtime-test')`, [anotherTenant])
    expect((await list({}, undefined, await anotherForm(tenantId, 'second-workspace'))).status).toBe(403)
    expect((await list({}, undefined, await anotherForm(anotherTenant, 'other-tenant'))).status).toBe(404)
    const result = await list({ filter: JSON.stringify({ field: 'status', op: 'eq', value: 'new' }), columns: '["values.rank","values.note"]' })
    expect(result.status).toBe(200)
    expect(result.headers.get('cache-control')).toBe('no-store')
    const page = inboxPage.parse(await result.json())
    expect(page.fields).toContainEqual({ field: 'values.rank', kind: 'number', label: { en: 'Rating' } })
    expect(page.items).toEqual([
      { id: large, number: 2, cells: { 'values.rank': 5 }, truncatedColumns: ['values.note'] },
      { id: first, number: 1, cells: { 'values.rank': 2, 'values.note': 'Example' }, truncatedColumns: [] },
    ])
    await pool.query('UPDATE core.workspaces SET archived_at = now() WHERE tenant_id = $1', [tenantId])
    expect((await list()).status).toBe(404)
  })
})

runInPostgres('walks tied, numeric and missing sort keys and scopes the cursor to its query', async () => {
  await withInbox(async ({ list, grant, response }) => {
    await grant()
    const first = await response(1, { rank: 8 })
    const second = await response(2, { rank: 8 })
    const third = await response(3, { rank: 15 })
    const fourth = await response(4, {})
    const sort = '[{"field":"values.rank","dir":"asc"}]'
    const base = { sort, limit: '1' }
    let cursor: string | null = null
    const ordered = []
    for (let count = 0; count < 4; count++) {
      const result = await list({ ...base, ...(cursor && { cursor }) })
      expect(result.status).toBe(200)
      const page = inboxPage.parse(await result.json())
      ordered.push(page.items[0]?.id)
      cursor = page.nextCursor
      if (count === 0 && cursor) expect((await list({ cursor, limit: '1' })).status).toBe(422)
    }
    expect(cursor).toBeNull()
    expect(ordered).toEqual([second, first, third, fourth])
    const recent = inboxPage.parse(await (await list({ limit: '2' })).json())
    expect(recent.items.map(item => item.id)).toEqual([fourth, third])
    const previous = inboxPage.parse(await (await list({ limit: '2', cursor: recent.nextCursor ?? '' })).json())
    expect(previous.items.map(item => item.id)).toEqual([second, first])
    expect(previous.nextCursor).toBeNull()
    expect((await list({ filter: '{"field":"values.absent","op":"isEmpty"}' })).status).toBe(422)
    expect((await list({ filter: 'invalid' })).status).toBe(422)
    const result = await list({ filter: JSON.stringify({ field: 'tags', op: 'eq', value: [] }) })
    expect(result.status).toBe(200)
    expect(inboxPage.parse(await result.json()).items).toHaveLength(4)
  })
})

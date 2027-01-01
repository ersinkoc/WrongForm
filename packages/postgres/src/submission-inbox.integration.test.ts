import { writeFile } from 'node:fs/promises'
import { captureTestSource } from './test-source.js'
import { v } from '@oxog/vld'
import { createIdentitySessions, createWrongformKernel, emptySchema, newId, runCoreMigrations } from '@wrongform/kernel'
import { createHttpApp, createSessionAuthenticator, createSubmissionDetailRoute, createSubmissionListRoute, createSubmissionRemovalRoute } from '@wrongform/server'
import { expect, test, vi } from 'vitest'
import { seedRealtimeForm } from './draft-realtime-test-fixture.js'
import { capacitySizes, seedInstallCapacity } from './install-capacity-fixture.js'
import { withTestDatabase } from './test-database.js'

const runInPostgres = test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')
// Each scenario creates, migrates, and drops its own database.
const databaseTestTimeoutMs = 20_000
const masterKey = Buffer.alloc(32, 211)
const baseUrl = 'https://forms.example.test'
const plugin = 'inbox-fixture'
const inboxPage = v.object({
  form: v.object({ id: v.string(), title: v.string() }),
  items: v.array(v.object({ id: v.string(), number: v.number(), cells: v.record(v.unknown()), truncatedColumns: v.array(v.string()),
    paymentStatus: v.string().exactOptional() })),
  fields: v.array(v.object({ field: v.string(), kind: v.string(), label: v.unknown().optional(), options: v.unknown().optional() })),
  latestNumber: v.number().int().nonnegative(),
  nextCursor: v.string().nullable(),
  hasPayments: v.boolean().exactOptional(),
})

async function withInbox(run: (fixture: Awaited<ReturnType<typeof inboxFixture>>) => Promise<void>, port?: number) {
  await withTestDatabase(async ({ pool }) => {
    const fixture = await inboxFixture(pool)
    try { await run(fixture) } finally { await fixture.kernel.stop() }
  }, port)
}

async function inboxFixture(pool: Parameters<typeof seedRealtimeForm>[0]) {
  await runCoreMigrations(pool)
  const { database, tenantId, formId, roleId, cookie, csrfToken } = await seedRealtimeForm(pool, masterKey)
  const base = emptySchema('en')
  const rank = newId('nd')
  const note = newId('nd')
  const node = { kind: 'field', typeVersion: 1, props: {}, layout: { span: 12 } } as const
  const published = { ...base, pages: base.pages.map(page => ({ ...page, children: [rank, note] })), nodes: {
    [rank]: { ...node, id: rank, key: 'rank', type: plugin + '/number', label: { en: 'Rating' } },
    [note]: { ...node, id: note, key: 'note', type: plugin + '/text',
      props: { options: [{ value: 'Example', label: { en: 'Sample note' } }] } },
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
  const replicaSelected = vi.fn()
  let replicaAvailable = false
  const app = createHttpApp({
    version: '1.0.0', readiness: { postgres: () => true, migrations: () => true, criticalPlugins: () => true },
    security: { requests: kernel.requests, authenticate: createSessionAuthenticator({ sessions, resolvePermissions }) },
    routes: [createSubmissionListRoute({ ...kernel, isCurrentPlugin: id => id === plugin }, {
      async withTenantReplica(tenant, run, options) {
        replicaSelected(tenant, options?.requireCurrent, Boolean(options?.primary))
        return replicaAvailable ? { value: await database.withTenant(tenant, run, { snapshot: true }) } : null
      },
    }), createSubmissionDetailRoute(kernel), createSubmissionRemovalRoute(kernel)],
  })
  function list(query: Readonly<Record<string, string>> = {}, authorizedCookie: string | null = cookie, form = formId) {
    const url = new URL('/api/v1/forms/' + form + '/submissions', baseUrl)
    for (const [key, value] of Object.entries(query)) url.searchParams.set(key, value)
    return app.fetch(new Request(url, { headers: authorizedCookie ? { cookie: authorizedCookie } : {} }))
  }
  function detail(id: string, query: Readonly<Record<string, string>> = {}) {
    const url = new URL('/api/v1/submissions/' + id, baseUrl)
    for (const [key, value] of Object.entries(query)) url.searchParams.set(key, value)
    return app.fetch(new Request(url, { headers: { cookie } }))
  }
  function remove(id: string, etag?: string, csrf = csrfToken) {
    return app.fetch(new Request(new URL('/api/v1/submissions/' + id, baseUrl), {
      method: 'DELETE', headers: { cookie, 'x-wf-csrf': csrf, ...(etag && { 'If-Match': etag }) },
    }))
  }
  const grant = () => pool.query("UPDATE core.roles SET permissions = ARRAY['submissions:read'] WHERE tenant_id = $1 AND id = $2", [tenantId, roleId])
  const grantWorkspace = (permissions = ['submissions:read'], form = formId) => pool.query(`
    INSERT INTO core.workspace_grants (id, tenant_id, workspace_id, principal_type, principal_id, permissions)
    SELECT 'inbox-fixture', tenant_id, workspace_id, 'role', $3, $4::text[]
    FROM core.forms WHERE tenant_id = $1 AND id = $2
  `, [tenantId, form, roleId, permissions])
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
  return { pool, database, tenantId, kernel, formId, versionId, grant, grantWorkspace, anotherForm, list, detail, remove, response,
    replicaSelected, enableReplica() { replicaAvailable = true } }
}

runInPostgres('filters by recorded payment status before pagination and matches response details', async () => {
  await withInbox(async ({ list, detail, grantWorkspace, pool, tenantId, formId, versionId, response }) => {
    const unpaid = await response(1, {})
    const firstPaid = await response(2, {})
    const authorized = await response(3, {})
    const lastPaid = await response(4, {})
    const partial = await response(5, {})
    const refunded = await response(6, {})
    const optedIn = { includePaymentStatus: 'true', sort: '[{"field":"number","dir":"asc"}]' }
    expect((await list(optedIn)).status).toBe(403)
    await grantWorkspace()
    const before = inboxPage.parse(await (await list(optedIn)).json())
    expect(before.hasPayments).toBe(false)
    expect(before.items.every(item => item.paymentStatus === 'none')).toBe(true)
    async function payment(submissionId: string, mode = 'capture', cumulative?: number) {
      const id = newId('pmt')
      await pool.query(`
        INSERT INTO core.payment_intents (id, tenant_id, session_id, form_id, form_version_id, quote_hash, provider,
          provider_binding, amount_minor, currency, mode, provider_intent_id, client_ciphertext, client_key_version, expires_at, consumed_by)
        VALUES ($1,$2,$3,$4,$5,repeat('a',64),'fixture/pay',repeat('b',64),1200,'EUR',$6,$1,decode('01','hex'),1,now(),$7)
      `, [id, tenantId, newId('rs'), formId, versionId, mode, submissionId])
      if (cumulative) await pool.query(`
        INSERT INTO core.payment_provider_events (tenant_id, provider, delivery_id, payment_id, status, amount_minor, currency)
        VALUES ($1,'fixture/pay',$2,$2,'refunded',$3,'EUR')
      `, [tenantId, id, cumulative])
    }
    await payment(firstPaid)
    await payment(authorized, 'authorize')
    await payment(lastPaid)
    await payment(partial, 'capture', 400)
    await payment(refunded, 'capture', 1200)
    const entire = inboxPage.parse(await (await list(optedIn)).json())
    expect(entire.hasPayments).toBe(true)
    expect(entire.items.map(item => [item.id, item.paymentStatus])).toEqual([
      [unpaid, 'none'], [firstPaid, 'captured'], [authorized, 'authorized'], [lastPaid, 'captured'],
      [partial, 'partially_refunded'], [refunded, 'refunded'],
    ])
    for (const [id, state] of [[authorized, 'authorized'], [partial, 'partially_refunded'], [refunded, 'refunded']] as const) {
      expect(await (await detail(id)).json()).toMatchObject({ payment: { status: state } })
    }
    const filtered = { ...optedIn, paymentStatus: 'captured', limit: '1' }
    const first = inboxPage.parse(await (await list(filtered)).json())
    expect(first.items.map(item => item.id)).toEqual([firstPaid])
    const cursor = first.nextCursor ?? expect.unreachable('Expected another paid response')
    const second = inboxPage.parse(await (await list({ ...filtered, cursor })).json())
    expect(second.items.map(item => item.id)).toEqual([lastPaid])
    expect(second.nextCursor).toBeNull()
    expect((await list({ ...filtered, cursor, paymentStatus: 'refunded' })).status).toBe(422)
    expect((await list({ paymentStatus: 'unknown' })).status).toBe(422)
    const without = inboxPage.parse(await (await list({ paymentStatus: 'none' })).json())
    expect(without.items.map(item => [item.id, item.paymentStatus])).toEqual([[unpaid, 'none']])
    const legacy = inboxPage.parse(await (await list()).json())
    expect(legacy.hasPayments).toBeUndefined()
    expect(legacy.items.every(item => item.paymentStatus === undefined)).toBe(true)
  })
}, databaseTestTimeoutMs)

runInPostgres('lists only authorized live forms, with current publication fields and bounded preview cells', async () => {
  await withInbox(async ({ list, detail, grantWorkspace, anotherForm, pool, tenantId, formId, response, replicaSelected, enableReplica }) => {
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
    expect(replicaSelected).not.toHaveBeenCalled()
    const filter = { filter: JSON.stringify({ field: 'status', op: 'eq', value: 'new' }), columns: '["values.rank","values.note"]' }
    const withoutReplica = await list(filter)
    expect(withoutReplica.status).toBe(200)
    enableReplica()
    const result = await list(filter)
    expect(result.status).toBe(200)
    expect(result.headers.get('cache-control')).toBe('no-store')
    const page = inboxPage.parse(await result.json())
    expect(inboxPage.parse(await withoutReplica.json())).toEqual(page)
    expect(replicaSelected.mock.calls).toEqual([[tenantId, true, true], [tenantId, true, true]])
    expect((await detail(first)).status).toBe(200)
    expect(replicaSelected).toHaveBeenCalledTimes(2)
    expect(page.form).toEqual({ id: formId, title: 'Realtime form' })
    expect(page.fields).toContainEqual({ field: 'values.rank', kind: 'number', label: { en: 'Rating' } })
    expect(page.fields).toContainEqual({ field: 'values.note', kind: 'text', label: { en: 'note' } })
    const described = inboxPage.parse(await (await list({ includeOptions: 'true' })).json())
    expect(described.fields).toContainEqual({ field: 'values.note', kind: 'text', label: { en: 'note' },
      options: [{ value: 'Example', label: { en: 'Sample note' } }] })
    expect(page.items).toEqual([
      { id: large, number: 2, cells: { 'values.rank': 5 }, truncatedColumns: ['values.note'] },
      { id: first, number: 1, cells: { 'values.rank': 2, 'values.note': 'Example' }, truncatedColumns: [] },
    ].toSorted((left, right) => right.id.localeCompare(left.id)))
    await pool.query('UPDATE core.workspaces SET archived_at = now() WHERE tenant_id = $1', [tenantId])
    expect((await list()).status).toBe(404)
  })
}, databaseTestTimeoutMs)

runInPostgres('walks tied, numeric and missing sort keys and scopes the cursor to its query', async () => {
  await withInbox(async ({ list, grant, response, pool, tenantId }) => {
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
    expect(ordered).toEqual([[first, second].sort().reverse(), third, fourth].flat())
    const defaultOrder = [first, second, third, fourth].sort().reverse()
    const recent = inboxPage.parse(await (await list({ limit: '2' })).json())
    expect(recent.items.map(item => item.id)).toEqual(defaultOrder.slice(0, 2))
    const previous = inboxPage.parse(await (await list({ limit: '2', cursor: recent.nextCursor ?? '' })).json())
    expect(previous.items.map(item => item.id)).toEqual(defaultOrder.slice(2))
    expect(previous.nextCursor).toBeNull()
    expect((await list({ filter: '{"field":"values.absent","op":"isEmpty"}' })).status).toBe(422)
    expect((await list({ filter: 'invalid' })).status).toBe(422)
    const result = await list({ filter: JSON.stringify({ field: 'tags', op: 'eq', value: [] }) })
    expect(result.status).toBe(200)
    expect(inboxPage.parse(await result.json()).items).toHaveLength(4)
    await pool.query('UPDATE core.submissions SET deleted_at = now() WHERE tenant_id = $1 AND id = $2', [tenantId, defaultOrder[1] ?? expect.unreachable()])
    const afterRemoval = await list({ limit: '2', cursor: recent.nextCursor ?? expect.unreachable() })
    expect(afterRemoval.status).toBe(200)
    expect(inboxPage.parse(await afterRemoval.json())).toMatchObject({ items: [], nextCursor: null })
  })
}, databaseTestTimeoutMs)


runInPostgres('enforces filter depth, condition and operand limits at the inbox HTTP boundary', async () => {
  await withInbox(async ({ list, grant, response }) => {
    await grant()
    const id = await response(1, {})
    const leaf = { field: 'status', op: 'eq', value: 'new' }
    const nested = (depth: number) => Array.from({ length: depth }).reduce<unknown>(filter => ({ not: filter }), leaf)
    const permitted = await list({ filter: JSON.stringify(nested(8)) })
    expect(permitted.status).toBe(200)
    expect(inboxPage.parse(await permitted.json()).items.map(item => item.id)).toEqual([id])

    for (const filter of [nested(9), { and: Array.from({ length: 128 }, () => leaf) },
      { field: 'status', op: 'in', value: Array.from({ length: 201 }, () => 'new') }]) {
      expect((await list({ filter: JSON.stringify(filter) })).status).toBe(422)
    }
  })
}, databaseTestTimeoutMs)

runInPostgres('keeps historically sensitive keys and derived email out of current inbox queries', async () => {
  await withInbox(async ({ list, grant, pool, tenantId, formId, versionId, response }) => {
    const first = await response(1, { rank: 7, note: 'protected@example.test' })
    await pool.query('UPDATE core.submissions SET respondent_email = $3 WHERE tenant_id = $1 AND id = $2',
      [tenantId, first, 'protected@example.test'])
    const nextVersion = newId('fv')
    await pool.query(`
      INSERT INTO core.form_versions (id, tenant_id, form_id, version, schema, schema_hash, plugin_lock, draft_rev, published_by)
      SELECT $4, tenant_id, form_id, 2, schema, 'current', plugin_lock, 0, 'fixture'
      FROM core.form_versions WHERE tenant_id = $1 AND form_id = $2 AND id = $3
    `, [tenantId, formId, versionId, nextVersion])
    await pool.query(`
      UPDATE core.form_versions fv SET schema = jsonb_set(fv.schema, ARRAY['nodes', changed.key],
        changed.value || '{"sensitive":true,"type":"core-fields/email"}'::jsonb)
      FROM core.form_versions original CROSS JOIN LATERAL jsonb_each(original.schema->'nodes') changed
      WHERE fv.tenant_id = $1 AND fv.form_id = $2 AND fv.id = $3 AND original.tenant_id = fv.tenant_id
        AND original.id = fv.id AND changed.value->>'key' = 'note'
    `, [tenantId, formId, versionId])
    await pool.query('UPDATE core.forms SET current_version_id = $3 WHERE tenant_id = $1 AND id = $2', [tenantId, formId, nextVersion])
    await grant()
    const page = await list({ columns: '["values.rank","values.note","respondentEmail"]' })
    expect(page.status).toBe(200)
    const raw: unknown = await page.json()
    expect(raw).toMatchObject({ items: [{ id: first, respondentEmail: null, cells: { 'values.rank': 7 } }] })
    expect(JSON.stringify(raw)).not.toContain('protected@example.test')
    const body = inboxPage.parse(raw)
    expect(body.items[0]?.cells).toEqual({ 'values.rank': 7 })
    expect(body.fields.map(field => field.field)).not.toContain('values.note')
    expect(body.fields.map(field => field.field)).not.toContain('respondentEmail')
    for (const field of ['values.note', 'respondentEmail']) {
      expect((await list({ filter: JSON.stringify({ field, op: 'isNotEmpty' }) })).status).toBe(422)
      expect((await list({ sort: JSON.stringify([{ field, dir: 'asc' }]) })).status).toBe(422)
    }
    expect((await list({ filter: JSON.stringify({ field: 'values.rank', op: 'eq', value: 7 }) })).status).toBe(200)
  })
})

runInPostgres('reads the original publication with owned attachment states and scoped timeline pages', async () => {
  await withInbox(async ({ detail, grantWorkspace, pool, tenantId, formId, response, versionId }) => {
    const original = await response(1, { rank: 7, note: 'Original version' })
    const other = await response(2, { rank: 3 })
    const current = newId('fv')
    await pool.query(`
      INSERT INTO core.form_versions (id,tenant_id,form_id,version,schema,schema_hash,plugin_lock,draft_rev,published_by)
      VALUES ($1,$2,$3,2,$4::jsonb,'current','{}',0,'fixture')
    `, [current, tenantId, formId, emptySchema('en')])
    await pool.query('UPDATE core.forms SET current_version_id = $3 WHERE tenant_id = $1 AND id = $2', [tenantId, formId, current])

    const rejected = newId('fil')
    const clean = newId('fil')
    await pool.query(`
      INSERT INTO core.files (id,tenant_id,adapter,storage_key,name,mime,size,sha256,status,owner_type,owner_id)
      VALUES ($1,$2,'local',concat('t/', $2::text, '/2026/03/', $1::text),'Review.pdf','application/pdf',4000,$6,'rejected','submission',$3),
             ($4,$2,'local',concat('t/', $2::text, '/2026/03/', $4::text),'Other.pdf','application/pdf',2000,$6,'clean','submission',$5)
    `, [rejected, tenantId, original, clean, other, 'a'.repeat(64)])

    const created = newId('evt')
    const scanned = newId('evt')
    const tagged = newId('evt')
    await pool.query(`
      INSERT INTO core.submission_events (id, tenant_id, submission_id, type, actor, data, created_at)
      VALUES ($1,$2,$3,'created','{"type":"respondent"}','{}','2026-03-16T12:15:00Z'),
             ($4,$2,$3,'file_rejected','{"type":"system"}',$5::jsonb,'2026-03-16T12:15:00Z'),
             ($6,$2,$3,'tagged','{"type":"system"}','{"tags":["review"]}','2026-03-16T12:15:01Z')
    `, [created, tenantId, original, scanned, { fileId: rejected }, tagged])
    expect((await detail(original)).status).toBe(403)
    await grantWorkspace()
    const first = await detail(original, { limit: '1' })
    expect(first.status).toBe(200)
    expect(first.headers.get('cache-control')).toBe('no-store')
    const payload = v.object({
      nextEventCursor: v.string(),
      publication: v.object({ schema: v.object({ nodes: v.record(v.unknown()) }) }).passthrough(),
    }).passthrough().parse(await first.json())
    expect(payload).toMatchObject({
      id: original, versionId, version: 1, values: { rank: 7, note: 'Original version' },
      publication: { id: versionId, version: 1, pluginLock: { [plugin]: '1.0.0' } },
      files: [{ fileId: rejected, name: 'Review.pdf', mime: 'application/pdf', size: 4000, status: 'rejected' }],
      events: [{ id: tagged, type: 'tagged' }],
    })
    expect(Object.values(payload.publication.schema.nodes)).toEqual(expect.arrayContaining([expect.objectContaining({ key: 'rank' })]))
    expect(JSON.stringify(payload)).not.toContain(`t/${tenantId}/2026/03/${rejected}`)
    const next = await detail(original, { cursor: payload.nextEventCursor, limit: '2' })
    expect(next.status).toBe(200)
    const older = [{ id: scanned, type: 'file_rejected', data: { fileId: rejected } }, { id: created, type: 'created' }]
      .toSorted((left, right) => right.id.localeCompare(left.id))
    expect(await next.json()).toMatchObject({ events: older, nextEventCursor: null })
    expect((await detail(other, { cursor: payload.nextEventCursor })).status).toBe(422)
    await pool.query("UPDATE core.submissions SET deleted_at = now() WHERE tenant_id = $1 AND id = $2", [tenantId, original])
    expect((await detail(original)).status).toBe(404)
  })
}, databaseTestTimeoutMs)

runInPostgres('hides one selected response and preserves its data and audit history', async () => {
  await withInbox(async ({ detail, list, remove, grant, grantWorkspace, anotherForm, pool, tenantId, formId, response }) => {
    const selected = await response(1, { rank: 7, note: 'Retained answer' })
    const retained = await response(2, { rank: 3 })
    const firstEvent = newId('evt')
    await pool.query(`
      INSERT INTO core.submission_events (id, tenant_id, submission_id, type, actor)
      VALUES ($1,$2,$3,'created','{"type":"respondent"}')
    `, [firstEvent, tenantId, selected])
    await grant()
    const first = await detail(selected)
    const etag = first.headers.get('etag') ?? expect.unreachable('Expected response revision')
    expect((await remove(selected, etag)).status).toBe(403)
    await grantWorkspace(['submissions:delete'], await anotherForm(tenantId, 'second-workspace'))
    expect((await remove(selected, etag)).status).toBe(404)
    await pool.query(`UPDATE core.workspace_grants SET workspace_id = (SELECT workspace_id FROM core.forms WHERE tenant_id = $1 AND id = $2)
      WHERE tenant_id = $1`, [tenantId, formId])
    expect((await remove(selected, etag, 'invalid')).status).toBe(403)
    expect((await remove(selected)).status).toBe(422)
    await pool.query('UPDATE core.submissions SET updated_at = clock_timestamp() WHERE tenant_id = $1 AND id = $2', [tenantId, selected])
    expect((await remove(selected, etag)).status).toBe(409)
    const latest = (await detail(selected)).headers.get('etag') ?? expect.unreachable('Expected updated response revision')
    await pool.query("ALTER TABLE core.outbox ADD CONSTRAINT fixture_submission_delete_failure CHECK (type <> 'submission.deleted')")
    expect((await remove(selected, latest)).status).toBe(500)
    expect((await detail(selected)).status).toBe(200)
    await pool.query('ALTER TABLE core.outbox DROP CONSTRAINT fixture_submission_delete_failure')
    const results = await Promise.all([remove(selected, latest), remove(selected, latest)])
    expect(results.map(result => result.status).sort()).toEqual([204, 404])
    expect((await detail(selected)).status).toBe(404)
    expect(inboxPage.parse(await (await list()).json()).items.map(item => item.id)).toEqual([retained])
    expect(await pool.query(`
      SELECT "values", deleted_at IS NOT NULL AS hidden, revision::int FROM core.submissions WHERE tenant_id = $1 AND id = $2
    `, [tenantId, selected])).toEqual([{ values: { rank: 7, note: 'Retained answer' }, hidden: true, revision: 3 }])
    expect(await pool.query(`
      SELECT type, data FROM core.submission_events WHERE tenant_id = $1 AND submission_id = $2 ORDER BY created_at, id
    `, [tenantId, selected])).toEqual([{ type: 'created', data: {} }, { type: 'deleted', data: {} }])
    expect(await pool.query(`
      SELECT payload->'subject'->>'id' AS id, payload->'data' AS data FROM core.outbox WHERE tenant_id = $1 AND type = 'submission.deleted'
    `, [tenantId])).toEqual([{ id: selected, data: { formId } }])
    expect(await pool.query(`
      SELECT subject_id AS id, data, source_event_id IS NOT NULL AS linked
      FROM core.audit_log WHERE tenant_id = $1 AND action = 'submission.deleted'
    `, [tenantId])).toEqual([{ id: selected, data: {}, linked: true }])
  })
}, databaseTestTimeoutMs)

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1' && process.env.WRONGFORM_INBOX_SCALE_TEST === '1')(
  'serves the first and continuation pages of a filtered million-response form within the inbox budget',
  async () => {
    await withInbox(async ({ list, grant, pool, database, tenantId, formId, versionId }) => {
      await grant()
      const fixtureStartedAt = performance.now()
      await pool.query(`
        INSERT INTO core.submissions (id,tenant_id,form_id,form_version_id,number,status,"values",meta,created_at)
        SELECT 'sub_' || lpad(serial::text,26,'0'), $1, $2, $3, serial,
          CASE WHEN serial % 997 = 0 THEN 'reviewing' ELSE 'new' END,
          jsonb_build_object('rank', serial % 23), '{"source":"web"}',
          '2026-03-16T12:15:00Z'::timestamptz + interval '1 second' * (serial / 10)
        FROM generate_series(1, 1000000) serial
      `, [tenantId, formId, versionId])
      await pool.query('ANALYZE core.submissions')
      process.stdout.write(`Prepared the million-response inbox fixture in ${Math.round((performance.now() - fixtureStartedAt) / 1000)} s\n`)
      const filter = JSON.stringify({ field: 'status', op: 'eq', value: 'reviewing' })
      const query = { filter, columns: '["values.rank"]', limit: '50' }
      const initial = inboxPage.parse(await (await list(query)).json())
      expect(initial.latestNumber).toBe(1_000_000)
      const next = initial.nextCursor ?? expect.unreachable('Expected continuation after 50 responses')
      const firstPositions = initial.items.map(item => item.number)
      expect(firstPositions).toHaveLength(50)
      expect(firstPositions.every(number => number % 997 === 0)).toBe(true)
      const firstTimes: number[] = []
      const nextTimes: number[] = []
      for (let sample = 0; sample < 20; sample++) {
        for (const [current, times] of [[query, firstTimes], [{ ...query, cursor: next }, nextTimes]] as const) {
          const start = performance.now()
          const result = await list(current)
          expect(result.status).toBe(200)
          const page = inboxPage.parse(await result.json())
          times.push(performance.now() - start)
          expect(page.items).toHaveLength(50)
          if (current !== query) expect(page.items.every(item => item.number < (firstPositions.at(-1) ?? 0))).toBe(true)
        }
      }
      const plan = await database.withTenant(tenantId, tx => tx.query(`
        EXPLAIN (FORMAT JSON) SELECT s.id FROM core.submissions s
        WHERE s.tenant_id = $1 AND s.form_id = $2 AND s.deleted_at IS NULL AND s.status = $3
        ORDER BY s.created_at DESC NULLS LAST, s.id DESC LIMIT 51
      `, [tenantId, formId, 'reviewing']))
      expect(JSON.stringify(plan)).toContain('submissions_inbox_status_order_idx')
      const p95 = (measurements: number[]) => measurements.toSorted((a, b) => a - b)[18] ?? Number.POSITIVE_INFINITY
      process.stdout.write(`Inbox over 1000000 responses: first P95 ${p95(firstTimes).toFixed(2)} ms, continuation P95 ${p95(nextTimes).toFixed(2)} ms
`)
      expect(p95(firstTimes)).toBeLessThan(500)
      expect(p95(nextTimes)).toBeLessThan(500)
    })
  },
  600_000,
)

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1' && Boolean(process.env.WRONGFORM_INSTALL_CAPACITY))(
  'measures filtered inbox pagination at shared installation capacity',
  { timeout: 4 * 60 * 60 * 1_000 }, async () => {
    const mode = process.env.WRONGFORM_INSTALL_CAPACITY
    const report = process.env.WRONGFORM_CAPACITY_REPORT
    if ((mode !== 'smoke' && mode !== 'regression' && mode !== 'full') || !report) throw new Error('Specify smoke, regression or full and a capacity report path')
    const source = captureTestSource()
    const size = capacitySizes[mode]
    const rawPort = process.env.WRONGFORM_CAPACITY_DATABASE_PORT
    const port = rawPort === undefined ? undefined : v.number().int().min(1).max(65_535).parse(Number(rawPort))
    await withInbox(async ({ list, grant, pool, tenantId, formId }) => {
      await grant()
      const counts = await seedInstallCapacity(pool, { tenantId, formId }, mode, report)
      expect(counts).toMatchObject({
        organizations: size.organizations, versions: size.organizations * size.versionsPerOrganization,
        responses: size.responses, measuredFormResponses: size.measuredFormResponses,
      })
      const filter = JSON.stringify({ field: 'status', op: 'eq', value: 'reviewing' })
      const query = { filter, columns: '["values.rank"]', limit: '50' }
      const initial = inboxPage.parse(await (await list(query)).json())
      const cursor = initial.nextCursor ?? expect.unreachable('Expected continuation after 50 responses')
      const newest = size.measuredFormResponses - size.measuredFormResponses % 97
      const expected = (offset: number) => Array.from({ length: 50 }, (_, index) => newest - (offset + index) * 97)
      const firstNumbers = expected(0)
      const continuationNumbers = expected(50)
      const firstMs: number[] = []
      const continuationMs: number[] = []
      for (let sample = 0; sample < 20; sample++) {
        for (const [parameters, numbers, times] of [
          [query, firstNumbers, firstMs],
          [{ ...query, cursor }, continuationNumbers, continuationMs],
        ] as const) {
          const startedAt = performance.now()
          const response = await list(parameters)
          expect(response.status).toBe(200)
          const page = inboxPage.parse(await response.json())
          times.push(performance.now() - startedAt)
          expect(page.form.id).toBe(formId)
          expect(page.latestNumber).toBe(size.measuredFormResponses)
          expect(page.items.map(item => item.number)).toEqual(numbers)
        }
      }
      const p95 = (values: number[]) => values.toSorted((a, b) => a - b)[18] ?? Number.POSITIVE_INFINITY
      const p95Ms = { first: p95(firstMs), continuation: p95(continuationMs) }
      const end = captureTestSource()
      const sourceClean = source.clean && end.clean && source.headSha === end.headSha
      await writeFile(report, JSON.stringify({ mode, status: 'measured', headSha: source.headSha, sourceClean, ...counts, p95Ms,
        samplesMs: { first: firstMs, continuation: continuationMs } }, null, 2) + '\n')
      expect(p95Ms.first).toBeLessThan(500)
      expect(p95Ms.continuation).toBeLessThan(500)
    }, port)
  },
)

runInPostgres('filters responses by status and waiting step on the same scoped workflow run', async () => {
  await withInbox(async ({ list, grant, grantWorkspace, pool, tenantId, formId, response }) => {
    await grant()
    const matching = [await response(1, {}), await response(2, {})]
    const splitMatch = await response(3, {})
    const first = newId('wfl')
    const second = newId('wfl')
    const step = 'st_approval'
    const enteredAt = '2026-03-16T12:15:00Z'
    for (const [workflow, name] of [[first, 'Purchase review'], [second, 'Travel review']] as const) {
      const definition = { steps: { [step]: { name: { tr: 'Müdür onayı', en: 'Manager approval' } } } }
      await pool.query(`INSERT INTO core.workflows (id, tenant_id, form_id, name, draft) VALUES ($1,$2,$3,$4,$5::jsonb)`,
        [workflow, tenantId, formId, name, definition])
      await pool.query(`INSERT INTO core.workflow_versions (tenant_id, workflow_id, version, definition, published_by)
        VALUES ($1,$2,1,$3::jsonb,'fixture')`, [tenantId, workflow, definition])
    }
    const waiting = { tokens: [{ stepId: step, status: 'waiting', enteredAt }] }
    async function run(workflow: string, submission: string, status: string, state: Readonly<Record<string, unknown>>) {
      await pool.query(`INSERT INTO core.workflow_runs (id, tenant_id, workflow_id, workflow_version, submission_id, trigger_key, status, state)
        VALUES ($1,$2,$3,1,$4,$4,$5,$6::jsonb)`, [newId('wfr'), tenantId, workflow, submission, status, state])
    }
    for (const id of matching) await run(first, id, 'waiting', waiting)
    await run(first, splitMatch, 'completed', { tokens: [] })
    await run(second, splitMatch, 'waiting', waiting)
    const workflowStep = first + ':' + step
    expect((await list({ workflowStep })).status).toBe(403)
    expect(await (await list()).json()).not.toHaveProperty('workflowSteps')
    await grantWorkspace(['workflows:manage'])
    const firstPage = await list({ workflowStatus: 'waiting', workflowStep, limit: '1' })
    expect(firstPage.status).toBe(200)
    const body: unknown = await firstPage.json()
    expect(body).toMatchObject({ workflowSteps: expect.arrayContaining([{ key: workflowStep,
      name: { tr: 'Müdür onayı', en: 'Manager approval' }, workflow: 'Purchase review' }]) })
    const initial = inboxPage.parse(body)
    const cursor = initial.nextCursor ?? expect.unreachable('Expected another matching response')
    const next = inboxPage.parse(await (await list({ workflowStatus: 'waiting', workflowStep, cursor })).json())
    expect([...initial.items, ...next.items].map(item => item.id).sort()).toEqual(matching.sort())
    expect((await list({ workflowStatus: 'completed', workflowStep, cursor })).status).toBe(422)
    expect(inboxPage.parse(await (await list({ workflowStatus: 'completed', workflowStep })).json()).items).toEqual([])
  })
}, databaseTestTimeoutMs)

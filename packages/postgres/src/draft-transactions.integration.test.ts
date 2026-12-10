import { v } from '@oxog/vld'
import { createBuilderStore, createHttpBuilderTransport } from '@wrongform/builder-core'
import { createIdentitySessions, createWrongformKernel, emptySchema, newId, runCoreMigrations } from '@wrongform/kernel'
import { createDraftRoutes, createHttpApp, createSessionAuthenticator, sessionCookies, startConfiguredServer, startServer } from '@wrongform/server'
import { expect, test } from 'vitest'
import { identityDatabase } from './identity-test-fixture.js'
import { PostgresJobQueue, postgresOutboxSubscriber } from './pg-boss.js'
import { withTestDatabase } from './test-database.js'

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')('serializes draft revisions and replays actor-bound receipts over HTTP', async () => {
  await withTestDatabase(async ({ pool, connection, url }) => {
    await runCoreMigrations(pool)
    const tenant = newId('tnt')
    const workspace = newId('ws')
    const restricted = newId('ws')
    const form = newId('frm')
    const hiddenForm = newId('frm')
    const role = newId('rol')
    const editor = newId('usr')
    const otherEditor = newId('usr')
    const initial = emptySchema('en')
    const page = initial.pages[0]?.id ?? expect.unreachable('Missing first page')
    await pool.query("INSERT INTO core.plans (id, name, limits) VALUES ('draft-test', 'Test', '{}')")
    await pool.query("INSERT INTO core.tenants (id, slug, name, status, plan_id) VALUES ($1, 'draft-tenant', 'Test', 'active', 'draft-test')", [tenant])
    await pool.query("INSERT INTO core.workspaces (id, tenant_id, name) VALUES ($1, $3, 'Visible'), ($2, $3, 'Restricted')", [workspace, restricted, tenant])
    await pool.query("INSERT INTO core.roles (id, tenant_id, key, name, permissions) VALUES ($1, $2, 'editor', 'Editor', '{}')", [role, tenant])
    for (const [index, actor] of [editor, otherEditor].entries()) {
      await pool.query('INSERT INTO core.users (id, name, email) VALUES ($1, $1, $2)', [actor, `draft-${index}@example.test`])
      await pool.query("INSERT INTO core.memberships (id, tenant_id, user_id, role_id, status) VALUES ($1, $2, $3, $4, 'active')",
        [newId('mem'), tenant, actor, role])
    }
    await pool.query(`INSERT INTO core.workspace_grants (id, tenant_id, workspace_id, principal_type, principal_id, permissions)
      VALUES ('draft-editor-grant', $1, $2, 'role', $3, ARRAY['forms:read','forms:edit'])`, [tenant, workspace, role])
    await pool.query(`INSERT INTO core.forms (id, tenant_id, workspace_id, slug, title, status, draft_schema, created_by)
      VALUES ($1, $3, $4, 'main', 'Main', 'draft', $6::jsonb, $7), ($2, $3, $5, 'hidden', 'Hidden', 'draft', $6::jsonb, $7)`,
    [form, hiddenForm, tenant, workspace, restricted, initial, editor])
    await pool.query(`INSERT INTO core.plugin_installations (plugin_id, version, trust, manifest, status)
      VALUES ('draft-fixture', '1.0.0', 'core', '{}', 'installed')`)
    await pool.query("INSERT INTO core.tenant_plugins (tenant_id, plugin_id, enabled) VALUES ($1, 'draft-fixture', true)", [tenant])
    const database = identityDatabase(pool)
    const kernel = await createWrongformKernel({ directory: process.cwd(), database, plugins: [], hookLogger: { warn() {}, error() {} } })
    const definition = { name: 'text', kind: 'field', version: 1, propsSchema: v.strictObject({ size: v.number() }) }
    kernel.registries.fields.registerForReload('draft-fixture', definition)
    let hooks = 0
    kernel.hooks.on({ id: 'draft-fixture', trust: 'core' }, 'form.ops.beforeApply', (input, context) => {
      hooks += 1
      return { ops: input.ops.map(envelope => {
        if (envelope.opId === 'veto') context.veto('conflict.fixture_veto', 'Fixture veto')
        if (envelope.opId === 'bad-hook') return { ...envelope, opId: 'rewritten-id' }
        const op = envelope.op
        if ((envelope.opId === 'hook-edited' || envelope.opId === 'rewrite-undo') && typeof op === 'object' && op !== null) {
          return { ...envelope, op: { ...op, value: true } }
        }
        return envelope
      }) }
    })
    const sessions = createIdentitySessions(database, { masterKey: new Uint8Array(32).fill(45) })
    const session = await sessions.issue(editor, { mfaSatisfied: false })
    const secondSession = await sessions.issue(otherEditor, { mfaSatisfied: false })
    await sessions.switchTenant(session, tenant)
    await sessions.switchTenant(secondSession, tenant)
    const { resolvePermissions } = kernel.authorization ?? expect.unreachable('Missing authorizer')
    const app = createHttpApp({
      version: '1.0.0', readiness: { postgres: () => true, migrations: () => true, criticalPlugins: () => true },
      security: { requests: kernel.requests, authenticate: createSessionAuthenticator({ sessions, resolvePermissions }) },
      routes: createDraftRoutes(kernel),
    })
    const server = await startServer({ mode: 'api', http: { app, hostname: '127.0.0.1', port: 0 }, kernel, async closeInfrastructure() {} })
    const base = `http://127.0.0.1:${server.address?.port ?? expect.unreachable('Missing listener')}/api/v1/forms/`
    const notifications: string[] = []
    const listener = await connection.listen('wf_form', payload => notifications.push(payload))
    function request(path: string, options: { body?: object; formId?: string; actor?: typeof session; key?: string } = {}) {
      const { body, formId = form, actor = session, key } = options
      return fetch(base + formId + path, {
        method: body ? 'POST' : 'GET',
        headers: {
          cookie: sessionCookies(actor).map(cookie => cookie.split(';', 1)[0]).join('; '), 'x-wf-csrf': actor.csrfToken,
          ...(body && { 'content-type': 'application/json' }), ...(key && { 'idempotency-key': key }),
        },
        ...(body && { body: JSON.stringify(body) }),
      })
    }
    const submit = (baseRev: number, txId: string, ops: readonly { readonly opId: string; readonly op: object }[],
      options: { actor?: typeof session; key?: string } = {}) => request('/ops', { ...options, body: { baseRev, tx: { txId, source: 'user', ops } } })
    async function read(response: Response, status = 200): Promise<unknown> {
      const body: unknown = await response.json()
      expect(response.status, JSON.stringify(body)).toBe(status)
      return body
    }
    const flag = (opId: string) => ({ opId, op: { kind: 'form.set', path: ['print', 'showQr'], value: false } })
    const ids = Array.from({ length: 20 }, () => newId('nd'))
    try {
      expect(await read(await request('/draft'))).toEqual({ schema: initial, rev: 0 })
      expect((await request('/draft', { formId: hiddenForm })).status).toBe(403)
      expect((await request('/ops?sinceRev=0', { formId: hiddenForm })).status).toBe(403)
      expect((await request('/ops', { formId: hiddenForm, body: { baseRev: 0, tx: { txId: 'denied', source: 'user', ops: [flag('denied')] } } })).status).toBe(403)
      expect((await request('/ops', { body: { baseRev: 0, tx: { txId: 'system', source: 'system', ops: [flag('system')] } } })).status).toBe(422)
      expect((await submit(0, 'same-operation-twice', [flag('duplicate'), flag('duplicate')])).status).toBe(422)
      const firstBodies = ids.map((id, index) => [{ opId: `insert-${index}`, op: {
        kind: 'node.insert', node: { id, kind: 'field', type: 'draft-fixture/text', typeVersion: 1, key: `field_${index}`,
          props: { size: 2 }, layout: { span: 12 } }, descendants: [], parent: { page }, index: 0,
      } }])
      const receipts = await Promise.all(firstBodies.map((ops, index) => submit(0, `insert-${index}`, ops).then(response => read(response))))
      const revision = v.object({ rev: v.number() })
      expect(receipts.map(receipt => revision.parse(receipt).rev).sort((a, b) => a - b)).toEqual(ids.map((_, index) => index + 1))
      const history = await read(await request('/ops?sinceRev=0'))
      expect(history).toMatchObject({ rev: 20, items: ids.map((_, index) => ({ rev: index + 1, op: { index } })) })
      expect(await read(await submit(0, 'insert-0', firstBodies[0] ?? []))).toEqual(receipts[0])
      expect((await submit(0, 'insert-0', firstBodies[0] ?? [], { actor: secondSession })).status).toBe(409)
      expect((await submit(0, 'insert-0', [flag('changed')])).status).toBe(409)
      expect(hooks).toBe(20)
      await expect.poll(() => notifications.length).toBe(20)

      const nodeId = ids[0] ?? expect.unreachable('Missing node')
      const property = { opId: 'property', op: { kind: 'node.set', nodeId, path: ['props', 'size'], value: 5 } }
      const batch = async () => read(await submit(20, 'batch', [property, flag('hook-edited')], { key: 'http-retry' }))
      const [first, retry] = await Promise.all([batch(), batch()])
      expect(first).toMatchObject({ rev: 22, applied: [{ rev: 21, op: { value: 5 } }, { rev: 22, op: { value: true } }],
        transformed: ['hook-edited'], rejected: [] })
      expect(retry).toEqual(first)
      expect((await submit(20, 'different-id', [property], { key: 'http-retry' })).status).toBe(409)
      expect((await submit(22, 'repeat-op', [property])).status).toBe(409)
      expect((await request('/ops?sinceRev=21')).status).toBe(409)
      expect((await request('/ops?sinceRev=23')).status).toBe(409)
      expect((await submit(21, 'middle-of-batch', [flag('middle')])).status).toBe(409)
      expect((await submit(22, 'vetoed', [flag('veto')])).status).toBe(409)
      expect((await submit(22, 'invalid-hook', [flag('bad-hook')])).status).toBe(500)
      expect(await read(await request('/draft'))).toMatchObject({ rev: 22, schema: { print: { showQr: true } } })

      const remove = (opId: string) => ({ opId, op: { kind: 'node.delete', nodeId } })
      expect(await read(await submit(22, 'remove', [remove('delete-first')]))).toMatchObject({ rev: 23, rejected: [] })
      expect(await read(await submit(22, 'repeat-remove', [remove('delete-again')]))).toEqual({ rev: 23, applied: [], transformed: [], rejected: [] })
      const failing = [flag('must-rollback'), { ...property, opId: 'removed-target' }]
      const rejected = await read(await submit(22, 'rejected', failing))
      expect(rejected).toMatchObject({ rev: 23, applied: [], rejected: [{ opId: 'removed-target', code: 'target_deleted' }] })
      expect(await read(await submit(22, 'rejected', failing))).toEqual(rejected)
      await pool.query("ALTER TABLE core.form_transactions ADD CONSTRAINT fixture_rollback CHECK (tx_id <> 'forced-rollback') NOT VALID")
      expect((await submit(23, 'forced-rollback', [flag('forced-rollback')])).status).toBe(500)
      expect(await read(await request('/draft'))).toMatchObject({ rev: 23, schema: { print: { showQr: true } } })
      expect(await database.withTenant(newId('tnt'), sql => sql.query('SELECT tx_id FROM core.form_transactions WHERE form_id = $1', [form]))).toEqual([])
      await expect.poll(() => notifications.length).toBe(22)
      expect(notifications.at(-1)).toBe(`${form}:23`)

      await pool.query('UPDATE core.forms SET draft_rev = 1024 WHERE tenant_id = $1 AND id = $2', [tenant, form])
      expect(await read(await request('/ops?sinceRev=23'), 409)).toMatchObject({ code: 'conflict.resync_required' })
      expect(await read(await request('/ops?sinceRev=1023'), 409)).toMatchObject({ code: 'conflict.resync_required' })
      expect(await read(await submit(0, 'insert-0', firstBodies[0] ?? []))).toEqual(receipts[0])

      const store = createBuilderStore({ schema: initial, rev: 0 })
      store.dispatch([{ kind: 'form.set', path: ['print', 'showQr'], value: false }])
      const pending = store.getSnapshot().pending
      const stop = store.connect(createHttpBuilderTransport({
        formId: form, tenantId: tenant, csrfToken: () => session.csrfToken,
        fetch(input, options) {
          const headers = new Headers(options?.headers)
          headers.set('cookie', sessionCookies(session).map(cookie => cookie.split(';', 1)[0]).join('; '))
          return fetch(new URL(String(input), base), { ...options, headers })
        },
      }))
      try {
        await expect.poll(() => store.getSnapshot().rev).toBe(1_024)
        expect(store.getSnapshot()).toMatchObject({ schema: { print: { showQr: true } }, pending: [], recovery: [{ rev: 0, pending }] })
        store.dispatch([{ kind: 'form.set', path: ['print', 'showEmpty'], value: true }])
        await expect.poll(() => store.getSnapshot().rev).toBe(1_025)
        expect(await read(await request('/draft'))).toMatchObject({ rev: 1_025, schema: { print: { showQr: true, showEmpty: true } } })
      } finally { stop() }

      const later = { opId: 'late-change', op: { kind: 'form.set', path: ['print', 'showEmpty'], value: false } }
      expect(await read(await submit(1_025, 'late-change', [later], { actor: secondSession }))).toMatchObject({ rev: 1_026 })
      const compensation = (baseRev: number, txId: string, opId: string, value = true) => request('/ops', { body: {
        baseRev, tx: { txId, source: 'user', mode: 'compensation', ops: [{ ...later, opId, op: { ...later.op, value } }] },
      } })
      const stale = { rev: 1_026, applied: [], transformed: [], rejected: [{ opId: 'late-undo', code: 'revision_changed' }] }
      expect(await read(await compensation(1_025, 'late-undo', 'late-undo'))).toEqual(stale)
      expect(await read(await compensation(1_025, 'late-undo', 'late-undo'))).toEqual(stale)
      expect(await read(await request('/draft'))).toMatchObject({ rev: 1_026, schema: { print: { showEmpty: false } } })
      expect(await read(await compensation(1_026, 'undo', 'undo'))).toMatchObject({ rev: 1_027, rejected: [], applied: [{ opId: 'undo' }] })
      expect(await read(await compensation(1_027, 'modified-undo', 'rewrite-undo', false))).toEqual({
        rev: 1_027, applied: [], transformed: [], rejected: [{ opId: 'rewrite-undo', code: 'compensation_modified' }],
      })

      const exact = (baseRev: number, txId: string, opId: string, actor = session) => request('/ops', { actor, body: {
        baseRev, tx: { txId, source: 'user', mode: 'exact', ops: [{ ...later, opId, op: { ...later.op, value: false } }] },
      } })
      const race = [(baseRev: number) => exact(baseRev, 'first-exact', 'first-exact'),
        (baseRev: number) => exact(baseRev, 'second-exact', 'second-exact', secondSession)]
      const races = await Promise.all(race.map(send => send(1_027).then(response => read(response))))
      const accepted = races.filter(result => v.object({ rejected: v.array(v.unknown()).max(0) }).safeParse(result).success)
      expect(accepted).toMatchObject([{ rev: 1_028, applied: [expect.objectContaining({ rev: 1_028 })], rejected: [] }])
      expect(races.find(result => result !== accepted[0])).toMatchObject({ rev: 1_028, applied: [], transformed: [], rejected: [
        { opId: expect.any(String), code: 'revision_changed' },
      ] })
      expect(await Promise.all(race.map(send => send(1_027).then(response => read(response))))).toEqual(races)
      expect(await read(await exact(1_028, 'modified-exact', 'rewrite-undo'))).toEqual({
        rev: 1_028, applied: [], transformed: [], rejected: [{ opId: 'rewrite-undo', code: 'transaction_modified' }],
      })
      expect(await read(await exact(1_028, 'vetoed-exact', 'veto'), 409)).toMatchObject({ code: 'conflict.fixture_veto' })
      expect(await read(await request('/draft'))).toMatchObject({ rev: 1_028, schema: { print: { showEmpty: false } } })

      const anotherTenant = newId('tnt')
      const anotherWorkspace = newId('ws')
      const unpublishedForm = newId('frm')
      const recentForm = newId('frm')
      await pool.query("INSERT INTO core.tenants (id, slug, name, status, plan_id) VALUES ($1, 'draft-other', 'Other', 'active', 'draft-test')", [anotherTenant])
      await pool.query("INSERT INTO core.workspaces (id, tenant_id, name) VALUES ($1, $2, 'Other')", [anotherWorkspace, anotherTenant])
      await pool.query(`
        INSERT INTO core.forms (id, tenant_id, workspace_id, slug, title, status, draft_schema, created_by, draft_rev)
        VALUES ($1, $3, $4, 'unpublished', 'Unpublished', 'draft', $7::jsonb, $8, 1004),
          ($2, $5, $6, 'recent', 'Recent', 'published', $7::jsonb, $8, 1004)
      `, [unpublishedForm, recentForm, tenant, workspace, anotherTenant, anotherWorkspace, initial, editor])
      await pool.query(`
        INSERT INTO core.form_versions (id, tenant_id, form_id, version, schema, schema_hash, plugin_lock, draft_rev, published_by)
        VALUES ($1, $4, $5, 1, $7::jsonb, 'first', '{}', 0, $8),
          ($2, $4, $5, 2, $7::jsonb, 'latest', '{}', 27, $8),
          ($3, $9, $6, 1, $7::jsonb, 'recent-version', '{}', 3, $8)
      `, [newId('ver'), newId('ver'), newId('ver'), tenant, form, recentForm, initial, editor, anotherTenant])
      await pool.query(`
        UPDATE core.form_ops SET created_at = statement_timestamp() - interval '31 days'
        WHERE tenant_id = $1 AND form_id = $2 AND rev <= 23 AND rev <> 22
      `, [tenant, form])
      for (const [tenantId, formId] of [[tenant, unpublishedForm], [anotherTenant, recentForm]] as const) {
        await pool.query(`
          INSERT INTO core.form_ops (form_id, tenant_id, rev, op_id, tx_id, source, kind, payload, inverse, created_at)
          SELECT $2, $1, n, 'test-' || n, CASE WHEN n IN (3, 4) THEN 'group' ELSE 'group-' || n END,
            'system', 'form.set', '{}', '[]', statement_timestamp() - interval '31 days'
          FROM generate_series(1, 6) n
        `, [tenantId, formId])
      }

      const draftBefore = await read(await request('/draft'))
      const receiptsBefore = await pool.query('SELECT * FROM core.form_transactions WHERE tenant_id = $1 ORDER BY form_id, tx_id', [tenant])
      const versionsBefore = await pool.query('SELECT * FROM core.form_versions ORDER BY id')
      const name = 'core.retention.run'
      const schedules = () => pool.query('SELECT cron, timezone, key FROM pgboss.schedule WHERE name = $1', [name])
      const runWorker = async (enabled: boolean) => {
        const queue = new PostgresJobQueue(url, () => {})
        const worker = await startConfiguredServer({
          config: { publicUrl: 'https://draft.example.test', mode: 'worker', database: { url }, storage: { default: 'local' },
            masterKey: Buffer.alloc(32, 46).toString('base64'), ...(enabled && { maintenance: { pruneDraftHistory: true } }) },
          database: identityDatabase(pool, ['jobs', 'outbox', 'migrations', 'plugins']), directory: process.cwd(), installationPool: pool,
          queue, subscribe: postgresOutboxSubscriber(url), closeInfrastructure: () => queue.close(), hookLogger: { warn() {}, error() {} },
        })
        return { queue, worker }
      }
      function revisions(tenantId: string, formId: string) {
        return pool.query('SELECT rev::int FROM core.form_ops WHERE tenant_id = $1 AND form_id = $2 ORDER BY rev', [tenantId, formId])
          .then(rows => rows.map(row => row.rev))
      }
      const disabled = await runWorker(false)
      try {
        expect(await schedules()).toEqual([])
        expect((await revisions(tenant, form))[0]).toBe(1)
      } finally { await disabled.worker.stop() }

      const enabled = await runWorker(true)
      const tick = async (key: string) => {
        const id = await enabled.queue.send(name, { kind: 'cron' }, { singletonKey: key, retryLimit: 0 })
        expect(id).toBeTruthy()
        await expect.poll(async () => (await pool.query('SELECT state FROM pgboss.job WHERE name = $1 AND id = $2', [name, id]))[0]?.state,
          { timeout: 5000 }).toBe('completed')
      }
      try {
        expect(await schedules()).toEqual([{ cron: '0 3 * * *', timezone: 'UTC', key: 'wrongform-core' }])
        await pool.transaction(async sql => {
          await sql.query('SELECT id FROM core.forms WHERE tenant_id = $1 AND id = $2 FOR UPDATE', [tenant, form])
          await tick('locked')
          expect((await revisions(tenant, form))[0]).toBe(1)
        })
        expect(await revisions(anotherTenant, recentForm)).toEqual([3, 4, 5, 6])
        expect(await revisions(tenant, unpublishedForm)).toEqual([1, 2, 3, 4, 5, 6])
        await tick('unlocked')
        expect(await revisions(tenant, form)).toEqual([21, 22, 23, 1025, 1026, 1027, 1028])
        expect(await database.withTenant(tenant, sql => sql.query("SELECT DISTINCT tenant_id FROM core.form_pruned_op_ids")))
          .toEqual([{ tenant_id: tenant }])
        expect(await pool.query('SELECT count(*)::int AS count FROM core.form_pruned_op_ids')).toEqual([{ count: 22 }])
        await tick('repeat')
        expect(await pool.query('SELECT count(*)::int AS count FROM core.form_pruned_op_ids')).toEqual([{ count: 22 }])
        expect(await read(await request('/draft'))).toEqual(draftBefore)
        expect(await pool.query('SELECT * FROM core.form_transactions WHERE tenant_id = $1 ORDER BY form_id, tx_id', [tenant])).toEqual(receiptsBefore)
        expect(await pool.query('SELECT * FROM core.form_versions ORDER BY id')).toEqual(versionsBefore)
        expect(await read(await request('/ops?sinceRev=1'), 409)).toMatchObject({ code: 'conflict.resync_required' })
        expect(await read(await submit(0, 'insert-0', firstBodies[0] ?? []))).toEqual(receipts[0])
        expect(await read(await submit(1028, 'reuse-pruned-id', [flag('insert-0')]), 409)).toMatchObject({ code: 'conflict.form_operation' })
      } finally { await enabled.worker.stop() }
      const restored = await runWorker(false)
      try { expect(await schedules()).toEqual([]) } finally { await restored.worker.stop() }
    } finally {
      try { await listener.unlisten() } finally { await server.stop() }
    }
  })
}, 45_000)

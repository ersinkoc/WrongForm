import { createRegistryCatalog, emptySchema, newId, runCoreMigrations } from '@wrongform/kernel'
import { prepareExportSelection } from '@wrongform/server'
import { expect, test } from 'vitest'
import { seedRealtimeForm } from './draft-realtime-test-fixture.js'
import { withTestDatabase } from './test-database.js'

function formSchema(key: string) {
  const base = emptySchema('en')
  const node = { kind: 'field', type: 'fixture/text', typeVersion: 1, props: {}, layout: { span: 12 } }
  return { ...base, pages: base.pages.map(page => ({ ...page, children: ['nd_1', 'nd_2', 'nd_3'] })), nodes: {
    nd_1: { ...node, id: 'nd_1', key, label: { en: 'Title' } },
    nd_2: { ...node, id: 'nd_2', key: 'secret', sensitive: true },
    nd_3: { ...node, id: 'nd_3', kind: 'repeat', type: 'fixture/repeat', key: 'history', children: ['nd_4'] },
    nd_4: { ...node, id: 'nd_4', key: 'role' },
  } }
}

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')('exports repeatable response pages with a pinned fence and original field keys', { timeout: 20_000 }, async () => {
  await withTestDatabase(async ({ pool }) => {
    await runCoreMigrations(pool)
    const { database, tenantId, formId } = await seedRealtimeForm(pool, Buffer.alloc(32, 29))
    const versions = [newId('fv'), newId('fv')]
    const [original, current] = versions
    if (!original || !current) throw new Error('Missing fixture versions')
    await pool.query(`INSERT INTO core.form_versions (id, tenant_id, form_id, version, schema, schema_hash, plugin_lock, draft_rev, published_by)
      VALUES ($3,$1,$2,1,$5::jsonb,'old','{}',0,'fixture'),($4,$1,$2,2,$6::jsonb,'new','{}',0,'fixture')`,
    [tenantId, formId, original, current, formSchema('former_title'), formSchema('title')])
    await pool.query("UPDATE core.forms SET current_version_id = $3, status = 'published' WHERE tenant_id = $1 AND id = $2", [tenantId, formId, current])
    const [form] = await pool.query('SELECT workspace_id AS "workspaceId" FROM core.forms WHERE tenant_id = $1 AND id = $2', [tenantId, formId])
    if (typeof form?.workspaceId !== 'string') throw new Error('Missing workspace fixture')
    await pool.query(`INSERT INTO core.submissions (id, tenant_id, form_id, form_version_id, number, status, "values", meta, deleted_at)
      SELECT 'sub_' || lpad(i::text,26,'0'), $1, $2, $3, i, 'new', jsonb_build_object('former_title', 'Title ' || i, 'secret', 'fixture', 'history', '[{"role":"Developer"}]'::jsonb), '{}',
        CASE WHEN i = 2 THEN clock_timestamp() ELSE NULL END
      FROM generate_series(1,1003) i`, [tenantId, formId, original])
    const input = { tenantId, formId, workspaceId: form.workspaceId, versionId: current, latestNumber: 1002, locale: 'en',
      query: { columns: ['number', 'values.title'], filter: { field: 'status', op: 'eq', value: 'new' } } } as const
    const kernel = { registries: createRegistryCatalog(() => new Set()) }
    const lastId = 'sub_' + '1002'.padStart(26, '0')
    await database.withTenant(tenantId, async tx => {
      expect((await tx.query('SHOW transaction_isolation'))[0]?.transaction_isolation).toBe('repeatable read')
      expect((await tx.query('SHOW transaction_read_only'))[0]?.transaction_read_only).toBe('on')
      const selection = await prepareExportSelection(tx, kernel, input)
      const rows = selection.rows[Symbol.asyncIterator]()
      const first = await rows.next()
      expect(first.value).toEqual({ number: 1, 'values.title': 'Title 1' })
      await pool.query("UPDATE core.submissions SET status = 'in_review' WHERE tenant_id = $1 AND form_id = $2 AND number = 1002", [tenantId, formId])
      let count = 1
      let last = first.value
      for (let item = await rows.next(); !item.done; item = await rows.next()) {
        count++
        last = item.value
      }
      expect(count).toBe(1001)
      expect(last).toEqual({ number: 1002, 'values.title': 'Title 1002' })
      const selected = await prepareExportSelection(tx, kernel, { ...input, ids: [lastId], repeat: 'tables' })
      expect((await selected.rows[Symbol.asyncIterator]().next()).value).toEqual({ number: 1002, 'values.title': 'Title 1002' })
      const table = (await selected.tables?.[Symbol.asyncIterator]().next())?.value
      if (!table) throw new Error('Missing fixture repeat table')
      expect((await table.rows[Symbol.asyncIterator]().next()).value).toEqual({
        responseId: lastId, number: 1002, 'repeat.position': '1', 'values.role': 'Developer',
      })
      await expect(prepareExportSelection(tx, kernel, { ...input, query: { filter: { field: 'values.secret', op: 'isNotEmpty' } } }))
        .rejects.toMatchObject({ code: 'validation.submission_query' })
    }, { snapshot: true })
    await database.withTenant(tenantId, async tx => {
      const fresh = await prepareExportSelection(tx, kernel, { ...input, ids: [lastId] })
      expect((await fresh.rows[Symbol.asyncIterator]().next()).done).toBe(true)
    }, { snapshot: true })
  })
})

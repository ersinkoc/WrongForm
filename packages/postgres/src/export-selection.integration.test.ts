import { createHash } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createRegistryCatalog, emptySchema, newId, runCoreMigrations } from '@wrongform/kernel'
import type { DatabasePools } from '@wrongform/kernel'
import { createLocalStorage, prepareExportSelection, renderResponseExport } from '@wrongform/server'
import { expect, test } from 'vitest'
import { seedRealtimeForm } from './draft-realtime-test-fixture.js'
import { withTestDatabase } from './test-database.js'

function formSchema(key: string, historical = false) {
  const base = emptySchema('en')
  const node = { kind: 'field', type: 'fixture/text', typeVersion: 1, props: {}, layout: { span: 12 } }
  return { ...base, pages: base.pages.map(page => ({ ...page, children: ['nd_1', 'nd_2', 'nd_3'] })), nodes: {
    nd_1: { ...node, id: 'nd_1', key, label: { en: 'Title' } },
    nd_2: { ...node, id: 'nd_2', key: 'secret', ...(historical && { type: 'core-fields/email', sensitive: true }) },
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
    [tenantId, formId, original, current, formSchema('former_title', true), formSchema('title')])
    await pool.query("UPDATE core.forms SET current_version_id = $3, status = 'published' WHERE tenant_id = $1 AND id = $2", [tenantId, formId, current])
    const [form] = await pool.query('SELECT workspace_id AS "workspaceId" FROM core.forms WHERE tenant_id = $1 AND id = $2', [tenantId, formId])
    if (typeof form?.workspaceId !== 'string') throw new Error('Missing workspace fixture')
    await pool.query(`INSERT INTO core.submissions (id, tenant_id, form_id, form_version_id, number, status, "values", meta, deleted_at)
      SELECT 'sub_' || lpad(i::text,26,'0'), $1, $2, $3, i, 'new', jsonb_build_object('former_title', 'Title ' || i, 'secret', 'fixture', 'history', '[{"role":"Developer"}]'::jsonb), '{"locale":"en","source":"web"}',
        CASE WHEN i = 2 THEN clock_timestamp() ELSE NULL END
      FROM generate_series(1,1003) i`, [tenantId, formId, original])
    await pool.query("UPDATE core.submissions SET respondent_email = 'protected@example.test' WHERE tenant_id = $1 AND form_id = $2", [tenantId, formId])
    const input = { tenantId, formId, workspaceId: form.workspaceId, versionId: current, latestNumber: 1002, locale: 'en',
      query: { columns: ['number', 'values.title'], filter: { field: 'status', op: 'eq', value: 'new' } } } as const
    const kernel = { registries: createRegistryCatalog(() => new Set()), isCurrentPlugin: (id: string, candidate: string | null) =>
      id === 'exports-core' && candidate === 'fixture-writer' }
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
      const metadata = await prepareExportSelection(tx, kernel, { ...input, ids: [lastId],
        query: { columns: ['version', 'meta.locale', 'meta.source', 'meta.country', 'assignee', 'tags'] } })
      expect((await metadata.rows[Symbol.asyncIterator]().next()).value).toEqual({
        version: 1, 'meta.locale': 'en', 'meta.source': 'web', 'meta.country': null, assignee: null, tags: [],
      })
      const selected = await prepareExportSelection(tx, kernel, { ...input, ids: [lastId], repeat: 'tables' })
      expect((await selected.rows[Symbol.asyncIterator]().next()).value).toEqual({ number: 1002, 'values.title': 'Title 1002' })
      const table = (await selected.tables?.[Symbol.asyncIterator]().next())?.value
      if (!table) throw new Error('Missing fixture repeat table')
      expect((await table.rows[Symbol.asyncIterator]().next()).value).toEqual({
        responseId: lastId, number: 1002, 'repeat.position': '1', 'values.role': 'Developer',
      })
      await expect(prepareExportSelection(tx, kernel, { ...input, query: { filter: { field: 'values.secret', op: 'isNotEmpty' } } }))
        .rejects.toMatchObject({ code: 'validation.submission_query' })
      await expect(prepareExportSelection(tx, kernel, { ...input, query: { filter: { field: 'respondentEmail', op: 'isNotEmpty' } } }))
        .rejects.toMatchObject({ code: 'validation.submission_query' })
      const protectedColumns = await prepareExportSelection(tx, kernel, { ...input, ids: [lastId],
        query: { columns: ['values.title', 'values.secret', 'respondentEmail'] } })
      expect((await protectedColumns.rows[Symbol.asyncIterator]().next()).value).toEqual({ 'values.title': 'Title 1002' })
      const defaultColumns = await prepareExportSelection(tx, kernel, { ...input, ids: [lastId], query: {} })
      expect((await defaultColumns.rows[Symbol.asyncIterator]().next()).value).not.toHaveProperty('values.secret')
    }, { snapshot: true })
    await database.withTenant(tenantId, async tx => {
      const fresh = await prepareExportSelection(tx, kernel, { ...input, ids: [lastId] })
      expect((await fresh.rows[Symbol.asyncIterator]().next()).done).toBe(true)
    }, { snapshot: true })

    const root = await mkdtemp(join(tmpdir(), 'wrongform-export-pg-test-'))
    try {
      let snapshotOpen = false
      let primaryReads = 0
      const measuredDatabase: Pick<DatabasePools, 'withTenant'> = {
        async withTenant(id, run, options) {
          primaryReads++
          snapshotOpen = true
          try { return await database.withTenant(id, run, options) } finally { snapshotOpen = false }
        },
      }
      const privateStorage = createLocalStorage(root)
      let storedFiles = 0
      const driver = { ...privateStorage, put: (...args: Parameters<typeof privateStorage.put>) => {
        expect(snapshotOpen).toBe(false)
        storedFiles++
        return privateStorage.put(...args)
      } }
      kernel.registries.exports.register('exports-core', {
        name: 'csv', label: { en: 'CSV' }, mime: 'text/csv', extension: 'csv', async write({ rows }, out) {
          expect(snapshotOpen).toBe(true)
          const writer = out.getWriter()
          const encoder = new TextEncoder()
          try {
            for await (const row of rows) await writer.write(encoder.encode(`${row.number},${row['values.title']}\r\n`))
            await writer.close()
          } finally { writer.releaseLock() }
        },
      })
      const options = { ...input, latestNumber: 1, format: 'csv', signal: new AbortController().signal,
        storageKey: `t/${tenantId}/2026/12/${newId('fil')}` }
      await expect(renderResponseExport(measuredDatabase, kernel, { name: 'local', driver }, options)).rejects.toMatchObject({ code: 'plugin.unavailable' })
      await pool.query(`INSERT INTO core.plugin_installations (plugin_id, version, trust, manifest, status, candidate_digest)
        VALUES ('exports-core', '0.1.0', 'core', '{}', 'installed', 'fixture-writer')`)
      await pool.query("INSERT INTO core.tenant_plugins (tenant_id,plugin_id,enabled) VALUES ($1,'exports-core',true)", [tenantId])
      const csv = '1,Title 1\r\n'
      await expect(renderResponseExport(measuredDatabase, kernel, { name: 'local', driver }, options)).resolves.toEqual({
        size: Buffer.byteLength(csv), sha256: createHash('sha256').update(csv).digest('hex'), rowCount: 1, processedCount: 1, mime: 'text/csv', extension: 'csv',
      })
      expect(await new Response(await driver.get(options.storageKey)).text()).toBe(csv)

      let replicaReads = 0
      let interruptReplica = false
      const replicaDatabase: Pick<DatabasePools, 'withTenant' | 'withTenantReplica'> = {
        ...measuredDatabase,
        async withTenantReplica(id, run, settings) {
          expect(settings?.requireCurrent).toBe(true)
          replicaReads++
          snapshotOpen = true
          try {
            const value = await database.withTenant(id, run, { snapshot: true })
            if (!interruptReplica) return { value }
            await pool.query(`UPDATE core.submissions SET "values" = jsonb_set("values", '{former_title}', '"Primary title"')
              WHERE tenant_id = $1 AND form_id = $2 AND number = 1`, [tenantId, formId])
            return null
          } finally { snapshotOpen = false }
        },
      }
      const replicaKey = `t/${tenantId}/2026/12/${newId('fil')}`
      await renderResponseExport(replicaDatabase, kernel, { name: 'local', driver }, { ...options, storageKey: replicaKey })
      expect(await new Response(await driver.get(replicaKey)).text()).toBe(csv)
      expect({ primaryReads, replicaReads, storedFiles }).toEqual({ primaryReads: 2, replicaReads: 1, storedFiles: 2 })

      interruptReplica = true
      const fallbackKey = `t/${tenantId}/2026/12/${newId('fil')}`
      const progress: number[] = []
      await renderResponseExport(replicaDatabase, kernel, { name: 'local', driver }, {
        ...options, storageKey: fallbackKey, async onPage(count) { progress.push(count) },
      })
      expect(await new Response(await driver.get(fallbackKey)).text()).toBe('1,Primary title\r\n')
      expect({ primaryReads, replicaReads, storedFiles }).toEqual({ primaryReads: 3, replicaReads: 2, storedFiles: 3 })
      expect(progress).toEqual([1])
    } finally { await rm(root, { recursive: true, force: true }) }
  })
})

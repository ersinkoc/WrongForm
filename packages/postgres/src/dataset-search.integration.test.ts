import { copyFile, mkdtemp, readdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { newId, runCoreMigrations } from '@wrongform/kernel'
import type { SqlExecutor } from '@wrongform/kernel'
import { searchDatasetRows } from '@wrongform/server'
import { expect, test } from 'vitest'
import { identityDatabase } from './identity-test-fixture.js'
import { withTestDatabase } from './test-database.js'

const databaseTests = process.env.WRONGFORM_DATABASE_TESTS === '1'
const label = [{ key: 'name', label: 'Name', type: 'string' }]
const migrations = new URL('../../kernel/migrations/', import.meta.url)

async function migrateBeforeSearch(pool: Parameters<typeof runCoreMigrations>[0]) {
  const directory = await mkdtemp(join(tmpdir(), 'wrongform-before-dataset-search-'))
  try {
    await Promise.all((await readdir(migrations)).filter(file => file.endsWith('.sql') && file < '0058').map(file =>
      copyFile(new URL(file, migrations), join(directory, file))))
    await runCoreMigrations(pool, directory)
  } finally { await rm(directory, { recursive: true, force: true }) }
}

async function seed(sql: SqlExecutor, slug: string, count: number) {
  const tenantId = newId('tnt')
  const datasetId = newId('ds')
  await sql.query("INSERT INTO core.plans (id, name, limits) VALUES ('free','Free','{}') ON CONFLICT DO NOTHING")
  await sql.query('INSERT INTO core.tenants (id, slug, name, plan_id, status) VALUES ($1,$2,$2,\'free\',\'active\')', [tenantId, slug])
  await sql.query(`INSERT INTO core.datasets (id, tenant_id, key, name, columns, row_key_column, active_version, row_count)
    VALUES ($1,$2,'offices','Offices',$3::text::jsonb,'name',1,$4)`, [datasetId, tenantId, JSON.stringify(label), count])
  await sql.query('INSERT INTO core.dataset_versions (tenant_id, dataset_id, version, row_count) VALUES ($1,$2,1,$3)', [tenantId, datasetId, count])
  await sql.query(`INSERT INTO core.dataset_rows (tenant_id, dataset_id, version, row_key, data)
    SELECT $1,$2,1,lpad(i::text,6,'0'),jsonb_build_object('name', CASE WHEN i = 1 THEN 'A%_\\ name'
      WHEN i = 2 THEN 'ABC name' ELSE 'Office ' || lpad(i::text,6,'0') END, 'internal', 'private')
    FROM generate_series(1,$3::int) AS i`, [tenantId, datasetId, count])
  return { tenantId, datasetId }
}

const source = { datasetKey: 'offices', labelColumn: 'name' }

test.runIf(databaseTests)('backfills historical dataset labels and keeps matching tenant- and archive-scoped', async () => {
  await withTestDatabase(async ({ pool }) => {
    await migrateBeforeSearch(pool)
    const first = await seed(pool, 'office-directory', 4)
    const second = await seed(pool, 'other-directory', 2)
    await runCoreMigrations(pool)
    const database = identityDatabase(pool)
    const search = (tenantId: string, q: string) => database.withTenant(tenantId,
      tx => searchDatasetRows(tx, tenantId, source, { q, after: null, limit: 10 }))
    expect(await search(first.tenantId, 'a%_\\')).toEqual([{ rowKey: '000001', data: { name: 'A%_\\ name', internal: 'private' } }])
    expect(await search(first.tenantId, 'OFFICE')).toHaveLength(2)
    expect(await search(second.tenantId, 'OFFICE')).toEqual([])
    expect(await database.withTenant(second.tenantId, tx => tx.query('SELECT row_key FROM core.dataset_search WHERE dataset_id = $1', [first.datasetId]))).toEqual([])
    await pool.query('UPDATE core.datasets SET archived_at = now() WHERE tenant_id = $1 AND id = $2', [first.tenantId, first.datasetId])
    expect(await search(first.tenantId, 'OFFICE')).toEqual([])
    expect(await pool.query('SELECT count(*)::int AS count FROM core.dataset_search WHERE tenant_id = $1 AND dataset_id = $2',
      [first.tenantId, first.datasetId])).toEqual([{ count: 4 }])
  })
}, 25_000)

test.runIf(databaseTests && process.env.WRONGFORM_DATASET_SCALE_TEST === '1')('searches 100,000 indexed dataset labels below 150 ms P95', async () => {
  await withTestDatabase(async ({ pool }) => {
    await migrateBeforeSearch(pool)
    const { tenantId } = await seed(pool, 'large-directory', 100_000)
    await runCoreMigrations(pool)
    await pool.query('ANALYZE core.dataset_search')
    const database = identityDatabase(pool)
    const durations: number[] = []
    for (let i = 0; i < 30; i++) {
      const prefix = 'office 0' + String(10 + i)
      const start = performance.now()
      const rows = await database.withTenant(tenantId, tx => searchDatasetRows(tx, tenantId, source, { q: prefix, after: null, limit: 100 }))
      durations.push(performance.now() - start)
      expect(rows).toHaveLength(100)
      expect(rows[0]?.rowKey.startsWith(prefix.slice(-3))).toBe(true)
    }
    durations.sort((a, b) => a - b)
    const p95 = durations[Math.ceil(durations.length * .95) - 1] ?? Infinity
    process.stdout.write(`Dataset search across 100,000 rows, P95 ${p95.toFixed(2)} ms\n`)
    expect(p95).toBeLessThan(150)
  })
}, 60_000)

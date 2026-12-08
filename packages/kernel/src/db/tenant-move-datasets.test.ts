import { expect, test, vi } from 'vitest'
import { copyDatasetContent } from './tenant-move-datasets.js'
import type { SqlExecutor } from './pools.js'

test('copies versioned dataset tables in foreign key order and binds the tenant ID', async () => {
  const tenant = 'tnt_00000000000000000000000000'
  const layout = [{ name: 'id', type: 'text', generated: '', identity: '' }]
  const source = vi.fn<SqlExecutor['query']>().mockImplementation(async sql => sql.includes('pg_attribute') ? layout : [])
  const target = vi.fn<SqlExecutor['query']>().mockImplementation(async sql => {
    if (sql.includes('pg_attribute')) return layout
    if (sql.includes('AS matches')) return [{ matches: true }]
    if (sql.includes('AS foreign')) return [{ foreign: false }]
    if (sql.includes('count(*)')) return [{ count: '0' }]
    return []
  })
  await expect(copyDatasetContent({ query: source }, { query: target }, tenant))
    .resolves.toEqual({ datasets: 0, dataset_versions: 0, dataset_rows: 0, dataset_search: 0 })
  const cursors = source.mock.calls.filter(([sql]) => sql.includes('DECLARE '))
  expect(cursors.map(([sql]) => sql.match(/FROM core\.([a-z_]+)/u)?.[1]))
    .toEqual(['datasets', 'dataset_versions', 'dataset_rows', 'dataset_search'])
  for (const [sql, params] of cursors) {
    expect(sql).toContain('WHERE tenant_id = $1')
    expect(params).toEqual([tenant])
  }
})

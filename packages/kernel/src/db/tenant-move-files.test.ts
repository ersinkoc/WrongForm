import { expect, test, vi } from 'vitest'
import type { SqlExecutor } from './pools.js'
import { copyFileState } from './tenant-move-files.js'

test('copies file key references and metadata without reading wrapped keys', async () => {
  const tenant = 'tnt_00000000000000000000000000'
  const layout = [{ name: 'id', type: 'text', generated: '', identity: '' }]
  const source = vi.fn<SqlExecutor['query']>().mockImplementation(async sql => {
    if (sql.includes('pg_attribute')) return layout
    if (sql.includes('core.file_storage_usage')) return [{ bytes: '0' }]
    return []
  })
  const target = vi.fn<SqlExecutor['query']>().mockImplementation(async sql => {
    if (sql.includes('pg_attribute')) return layout
    if (sql.includes('AS matches')) return [{ matches: true }]
    if (sql.includes('AS foreign')) return [{ foreign: false }]
    if (sql.includes('count(*)')) return [{ count: '0' }]
    return []
  })
  await expect(copyFileState({ query: source }, { query: target }, tenant))
    .resolves.toEqual({ file_key_references: 0, files: 0, uploads: 0, form_version_media: 0 })
  const cursors = source.mock.calls.filter(([sql]) => sql.startsWith('DECLARE '))
  expect(cursors.map(([sql]) => sql.match(/FROM core\.([a-z_]+)/u)?.[1]))
    .toEqual(['file_key_references', 'files', 'uploads', 'form_version_media'])
  expect(cursors.map(([, params]) => params)).toEqual([[tenant], [tenant], [tenant], [tenant]])
  expect(target.mock.calls.map(([sql]) => sql).filter(sql => /^(?:LOCK TABLE|SET LOCAL)/u.test(sql))).toEqual([
    'LOCK TABLE core.plans, core.tenants IN SHARE ROW EXCLUSIVE MODE',
    'LOCK TABLE core.file_key_references IN SHARE ROW EXCLUSIVE MODE',
    "SET LOCAL app.tenant_move_files = 'on'",
    'LOCK TABLE core.files IN SHARE ROW EXCLUSIVE MODE',
    'SET LOCAL app.tenant_move_files = DEFAULT',
    'LOCK TABLE core.uploads IN SHARE ROW EXCLUSIVE MODE',
    'LOCK TABLE core.form_version_media IN SHARE ROW EXCLUSIVE MODE',
  ])
  expect(target.mock.calls.find(([sql]) => sql.includes('core.file_storage_usage'))?.[1]).toEqual([tenant, '0'])
})

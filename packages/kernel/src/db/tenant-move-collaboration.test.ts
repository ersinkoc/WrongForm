import { expect, test, vi } from 'vitest'
import type { SqlExecutor } from './pools.js'
import { copyCollaborationState } from './tenant-move-collaboration.js'

test('copies tenant collaboration records and tolerates platform rows only in the template catalog', async () => {
  const tenant = 'tnt_00000000000000000000000000'
  const layout = [{ name: 'id', type: 'text', generated: '', identity: '' }]
  const source = vi.fn<SqlExecutor['query']>().mockImplementation(async sql => {
    if (sql.includes('pg_attribute')) return layout
    if (sql.includes('count(*)')) return [{ count: '0' }]
    return []
  })
  const target = vi.fn<SqlExecutor['query']>().mockImplementation(async sql => {
    if (sql.includes('pg_attribute')) return layout
    if (sql.includes('AS foreign')) return [{ foreign: false }]
    if (sql.includes('count(*)')) return [{ count: '0' }]
    return []
  })

  await expect(copyCollaborationState({ query: source }, { query: target }, tenant))
    .resolves.toEqual({ comments: 0, saved_views: 0, templates: 0 })
  const cursors = source.mock.calls.filter(([sql]) => sql.includes('DECLARE '))
  expect(cursors.map(([sql]) => sql.match(/FROM core\.([a-z_]+)/u)?.[1])).toEqual(['comments', 'saved_views', 'templates'])
  expect(cursors[0]?.[0]).toContain('child.parent_id = tree.id')
  expect(cursors[0]?.[0]).toContain('ORDER BY tree.depth, tree.id')
  expect(cursors.map(([, params]) => params)).toEqual([[tenant], [tenant], [tenant]])
  expect(target.mock.calls.filter(([sql]) => sql.includes('AS foreign'))).toEqual([
    [expect.stringContaining('core.comments WHERE tenant_id IS DISTINCT FROM $1'), [tenant]],
    [expect.stringContaining('core.saved_views WHERE tenant_id IS DISTINCT FROM $1'), [tenant]],
    [expect.stringContaining('core.templates WHERE tenant_id <> $1'), [tenant]],
  ])
})

import { expect, test, vi } from 'vitest'
import type { SqlExecutor } from './pools.js'
import { verifyTenantMoveRows } from './tenant-move-verify.js'

const tenant = 'tnt_00000000000000000000000000'
const relation = { schema: 'core', name: 'tenant_user_references', scope: 'tenant', foreignKeys: [] } as const
const primary = { schema: 'core', name: 'users', scope: 'primary', foreignKeys: [] } as const

function reader(pages: readonly (readonly { digest: string }[])[], foreign = false, readable = true) {
  let page = 0
  return vi.fn<SqlExecutor['query']>().mockImplementation(async sql => {
    if (sql.includes(' AS unknown')) return [{ unknown: false }]
    if (sql.includes(' AS readable')) return [{ readable }]
    if (sql.includes(' AS foreign')) return [{ foreign }]
    if (sql.startsWith('FETCH ')) return pages[page++] ?? []
    return []
  })
}

test('streams all rows across bounded pages and projects canonical user references', async () => {
  const rows = Array.from({ length: 101 }, (_, index) => ({ digest: index.toString(16).padStart(64, '0') }))
  const source = reader([rows.slice(0, 100), rows.slice(100)])
  const target = reader([rows.slice(0, 100), rows.slice(100)])
  await expect(verifyTenantMoveRows({ query: source }, { query: target }, tenant, [relation, primary]))
    .resolves.toEqual({ 'core.tenant_user_references': 101 })
  expect(source.mock.calls.filter(([sql]) => sql.startsWith('DECLARE '))).toEqual([
    [expect.stringContaining('ROW(copy_row.tenant_id, copy_row.user_id, NULL::text)'), [tenant]],
  ])
  expect(target.mock.calls.filter(([sql]) => sql.startsWith('DECLARE '))).toEqual([
    [expect.stringContaining('pg_catalog.sha256'), [tenant]],
  ])
  expect(target.mock.calls.filter(([sql]) => sql.startsWith('FETCH ')).map(([sql]) => sql)).toEqual([
    'FETCH FORWARD 100 FROM wf_move_verification', 'FETCH FORWARD 100 FROM wf_move_verification', 'FETCH FORWARD 100 FROM wf_move_verification',
  ])
})

test.each([
  { name: 'changed rows', source: [[{ digest: '0'.repeat(64) }]], target: [[{ digest: '1'.repeat(64) }]], foreign: false },
  { name: 'missing rows', source: [[{ digest: '0'.repeat(64) }]], target: [[]], foreign: false },
  { name: 'unrelated rows', source: [[]], target: [[]], foreign: true },
])('rejects $name without returning data', async ({ source, target, foreign }) => {
  await expect(verifyTenantMoveRows({ query: reader(source) }, { query: reader(target, foreign) }, tenant, [relation]))
    .rejects.toMatchObject({ code: 'db.tenant_move_target_data_conflict' })
})
test('reports the unreadable relation before selecting data', async () => {
  const source = reader([], false, false)
  const target = reader([])
  await expect(verifyTenantMoveRows({ query: source }, { query: target }, tenant, [relation]))
    .rejects.toMatchObject({ code: 'db.tenant_move_relation_unreadable', details: { table: 'core.tenant_user_references' } })
  expect(source.mock.calls.some(([sql]) => sql.startsWith('DECLARE '))).toBe(false)
  expect(target.mock.calls.some(([sql]) => sql.startsWith('DECLARE '))).toBe(false)
})

test('verifies the scoped retry ledger using the same operation filter as the copy', async () => {
  const source = reader([])
  const target = reader([])
  const retryRecords = { ...relation, name: 'tenant_creation_requests' }
  await expect(verifyTenantMoveRows({ query: source }, { query: target }, tenant, [retryRecords]))
    .resolves.toEqual({ 'core.tenant_creation_requests': 0 })
  const cursor = source.mock.calls.find(([sql]) => sql.startsWith('DECLARE '))?.[0]
  expect(cursor).toContain("'form.create'")
  expect(cursor).not.toContain("'workspace.create'")
  expect(target.mock.calls.find(([sql]) => sql.includes(' AS foreign'))?.[0]).toContain('OR NOT (operation IN')
})

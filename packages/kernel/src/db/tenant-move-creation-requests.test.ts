import { expect, test, vi } from 'vitest'
import type { SqlExecutor } from './pools.js'
import { copyCreationRequests } from './tenant-move-creation-requests.js'

const tenant = 'tnt_00000000000000000000000000'
const layout = [{ name: 'tenant_id', type: 'text', generated: '', identity: '' }]

test('copies the content ledger without selecting management responses', async () => {
  const source = vi.fn<SqlExecutor['query']>().mockImplementation(async sql => {
    if (sql.includes(' AS unknown')) return [{ unknown: false }]
    if (sql.includes('pg_attribute')) return layout
    if (sql.includes('count(*)')) return [{ count: '0' }]
    return []
  })
  const target = vi.fn<SqlExecutor['query']>().mockImplementation(async sql => {
    if (sql.includes('pg_attribute')) return layout
    if (sql.includes(' AS foreign')) return [{ foreign: false }]
    if (sql.includes('count(*)')) return [{ count: '0' }]
    return []
  })
  await expect(copyCreationRequests({ query: source }, { query: target }, tenant)).resolves.toEqual({ tenant_creation_requests: 0 })
  const selected = source.mock.calls.find(([sql]) => sql.startsWith('DECLARE '))?.[0]
  expect(selected).toContain("'form.create'")
  expect(selected).toContain("'submission.create'")
  expect(selected).not.toContain("'apikey.create'")
  expect(selected).not.toContain("'scim.credential.create'")
  expect(target.mock.calls.find(([sql]) => sql.includes(' AS foreign'))?.[0]).toContain('OR NOT (operation IN')
})

test('fails before writing when the source has an unclassified operation', async () => {
  const source = vi.fn<SqlExecutor['query']>().mockImplementation(async sql => sql.includes(' AS unknown') ? [{ unknown: true }] : [])
  const target = vi.fn<SqlExecutor['query']>()
  await expect(copyCreationRequests({ query: source }, { query: target }, tenant))
    .rejects.toMatchObject({ code: 'db.tenant_move_source_data_conflict' })
  expect(target.mock.calls.some(([sql]) => sql.startsWith('INSERT '))).toBe(false)
})

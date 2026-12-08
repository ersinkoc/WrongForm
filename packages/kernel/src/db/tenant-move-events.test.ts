import { expect, test, vi } from 'vitest'
import type { SqlExecutor } from './pools.js'
import { copyEventState } from './tenant-move-events.js'

const tenant = 'tnt_00000000000000000000000000'
const layout = [{ name: 'id', type: 'text', generated: '', identity: '' }]

test.each([false, true])('copies scoped event state and verifies the target outbox index (mismatch: %s)', async mismatch => {
  const source = vi.fn<SqlExecutor['query']>().mockImplementation(async sql => sql.includes('pg_attribute') ? layout : [])
  const target = vi.fn<SqlExecutor['query']>().mockImplementation(async sql => {
    if (sql.includes('pg_attribute')) return layout
    if (sql.includes(' AS mismatch')) return [{ mismatch }]
    if (sql.includes(' AS foreign')) return [{ foreign: false }]
    if (sql.includes('count(*)')) return [{ count: '0' }]
    return []
  })
  const copy = copyEventState({ query: source }, { query: target }, tenant)
  if (mismatch) await expect(copy).rejects.toMatchObject({ code: 'db.tenant_move_target_data_conflict' })
  else await expect(copy).resolves.toEqual({ outbox: 0, event_deliveries: 0, event_consumptions: 0 })
  const cursors = source.mock.calls.filter(([sql]) => sql.includes('DECLARE '))
  expect(cursors.map(([sql]) => sql.match(/FROM core\.([a-z_]+)/u)?.[1]))
    .toEqual(['outbox', 'event_deliveries', 'event_consumptions'])
  for (const [sql, params] of cursors) {
    expect(sql).toContain('WHERE tenant_id = $1')
    expect(params).toEqual([tenant])
  }
  expect(target).toHaveBeenCalledWith(
    expect.stringContaining('FROM core.outbox_event_keys WHERE tenant_id IS DISTINCT FROM $1'), [tenant])
})

import { expect, test, vi } from 'vitest'
import type { SqlExecutor } from './pools.js'
import { copyRetentionHistory } from './tenant-move-retention.js'

test('limits the legal hold restoration setting to the legal hold copy', async () => {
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
  await expect(copyRetentionHistory({ query: source }, { query: target }, tenant))
    .resolves.toEqual({ legal_holds: 0, submission_retention_runs: 0 })
  expect(target.mock.calls.map(([sql]) => sql).filter(sql => /^(?:LOCK TABLE|SET LOCAL)/u.test(sql))).toEqual([
    'LOCK TABLE core.plans, core.tenants IN SHARE ROW EXCLUSIVE MODE',
    "SET LOCAL app.tenant_move_retention = 'on'",
    'LOCK TABLE core.legal_holds IN SHARE ROW EXCLUSIVE MODE',
    'SET LOCAL app.tenant_move_retention = DEFAULT',
    'LOCK TABLE core.submission_retention_runs IN SHARE ROW EXCLUSIVE MODE',
  ])
  expect(source.mock.calls.filter(([sql]) => sql.startsWith('DECLARE ')).map(([, params]) => params)).toEqual([[tenant], [tenant]])
})

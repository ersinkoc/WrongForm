import { expect, test, vi } from 'vitest'
import type { SqlExecutor } from './pools.js'
import { copyScriptContent } from './tenant-move-scripts.js'

test('copies script history with only its active-version constraint deferred', async () => {
  const tenant = 'tnt_00000000000000000000000000'
  const layout = [{ name: 'id', type: 'text', generated: '', identity: '' }]
  const source = vi.fn<SqlExecutor['query']>().mockImplementation(async sql => sql.includes('pg_attribute') ? layout : [])
  const target = vi.fn<SqlExecutor['query']>().mockImplementation(async sql => {
    if (sql.includes('pg_attribute')) return layout
    if (sql.includes('AS foreign')) return [{ foreign: false }]
    if (sql.includes('count(*)')) return [{ count: '0' }]
    return []
  })
  await expect(copyScriptContent({ query: source }, { query: target }, tenant))
    .resolves.toEqual({ tenant_scripts: 0, tenant_script_versions: 0 })
  const commands = target.mock.calls.map(([sql]) => sql).filter(sql => /^(?:LOCK TABLE|SET CONSTRAINTS)/u.test(sql))
  expect(commands).toEqual([
    'SET CONSTRAINTS core.tenant_scripts_active_version_fkey DEFERRED',
    'LOCK TABLE core.tenant_scripts IN SHARE ROW EXCLUSIVE MODE',
    'LOCK TABLE core.tenant_script_versions IN SHARE ROW EXCLUSIVE MODE',
    'SET CONSTRAINTS core.tenant_scripts_active_version_fkey IMMEDIATE',
  ])
  expect(source.mock.calls.filter(([sql]) => sql.startsWith('DECLARE ')).map(([, params]) => params)).toEqual([[tenant], [tenant]])
})

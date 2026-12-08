import { expect, test, vi } from 'vitest'
import type { SqlExecutor } from './pools.js'
import { copyDigitizationState } from './tenant-move-digitization.js'

test('copies job records before their image pages and keeps the provider ledger on the primary', async () => {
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
  await expect(copyDigitizationState({ query: source }, { query: target }, tenant))
    .resolves.toEqual({ ai_digitize_jobs: 0, ai_digitize_image_pages: 0 })
  const cursors = source.mock.calls.filter(([sql]) => sql.startsWith('DECLARE '))
  expect(cursors.map(([sql]) => sql.match(/FROM core\.([a-z_]+)/u)?.[1])).toEqual(['ai_digitize_jobs', 'ai_digitize_image_pages'])
  expect(cursors.map(([, params]) => params)).toEqual([[tenant], [tenant]])
})

import { expect, test, vi } from 'vitest'
import type { SqlExecutor } from './pools.js'
import { copyResponseContent } from './tenant-move-responses.js'

const tenant = 'tnt_00000000000000000000000000'
const layout = [{ name: 'id', type: 'text', generated: '', identity: '' }]

function fixture(mismatch?: 'submission_keys' | 'submission_event_keys') {
  const source = vi.fn<SqlExecutor['query']>().mockImplementation(async (sql) => sql.includes('pg_attribute') ? layout : [])
  const target = vi.fn<SqlExecutor['query']>().mockImplementation(async (sql) => {
    if (sql.includes('pg_attribute')) return layout
    if (sql.includes(' AS mismatch')) return [{ mismatch: mismatch !== undefined && sql.includes(`core.${mismatch} `) }]
    if (sql.includes(' AS foreign')) return [{ foreign: false }]
    if (sql.includes('count(*)')) return [{ count: '0' }]
    return []
  })
  return { copy: () => copyResponseContent({ query: source }, { query: target }, tenant), source, target }
}

test('copies rows in dependency order and compares the generated key indexes to the target data', async () => {
  const { copy, source, target } = fixture()
  const tables = ['respondent_sessions', 'respondent_drafts', 'respondent_verifications', 'form_submission_counters',
    'submissions', 'submission_events', 'submission_insights', 'submission_monthly_usage', 'payment_intents', 'payment_provider_events', 'payment_refunds']
  await expect(copy()).resolves.toEqual(Object.fromEntries(tables.map(table => [table, 0])))
  expect(source.mock.calls.filter(([sql]) => sql.includes('DECLARE ')).map(([sql]) => sql.match(/FROM core\.([a-z_]+)/u)?.[1]))
    .toEqual(tables)
  expect(target.mock.calls.filter(([sql]) => sql.includes(' AS mismatch'))).toEqual([
    [expect.stringContaining('FROM core.submission_keys WHERE tenant_id IS DISTINCT FROM $1'), [tenant]],
    [expect.stringContaining('FROM core.submission_event_keys WHERE tenant_id IS DISTINCT FROM $1'), [tenant]],
  ])
})

test.each(['submission_keys', 'submission_event_keys'] as const)('rejects an incorrect target %s index', async (index) => {
  await expect(fixture(index).copy()).rejects.toMatchObject({ code: 'db.tenant_move_target_data_conflict' })
})

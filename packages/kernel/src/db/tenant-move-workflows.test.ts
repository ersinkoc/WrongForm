import { expect, test, vi } from 'vitest'
import type { SqlExecutor } from './pools.js'
import { copyWorkflowContent } from './tenant-move-workflows.js'

const tenant = 'tnt_00000000000000000000000000'
const textColumn = { name: 'id', type: 'text', generated: '', identity: '' }
const identityColumn = { name: 'ordinal', type: 'bigint', generated: '', identity: 'a' }

function fixture(maximum: string, lastValue: string, called: boolean, conflictingInput = false) {
  let fetchInput = false
  const layout = (params: Parameters<SqlExecutor['query']>[1]) => params?.[0] === 'core.workflow_run_inputs' ? [identityColumn] : [textColumn]
  const source = vi.fn<SqlExecutor['query']>().mockImplementation(async (sql, params) => {
    if (sql.includes('pg_attribute')) return layout(params)
    if (sql.includes('DECLARE')) fetchInput = sql.includes('FROM core.workflow_run_inputs ')
    if (sql.includes('FETCH FORWARD') && fetchInput) {
      fetchInput = false
      return [{ payload: '(9007199254740993,fixture)' }]
    }
    return []
  })
  const target = vi.fn<SqlExecutor['query']>().mockImplementation(async (sql, params) => {
    if (sql.includes('pg_attribute')) return layout(params)
    if (sql.includes(' AS foreign')) return [{ foreign: false }]
    if (sql.includes(' AS conflict')) return [{ conflict: conflictingInput }]
    if (sql.includes('count(*)')) return [{ count: sql.includes('FROM core.workflow_run_inputs ') ? '1' : '0' }]
    if (sql.includes('max(ordinal)')) return [{ maximum, lastValue, called }]
    return []
  })
  return { copy: () => copyWorkflowContent({ query: source }, { query: target }, tenant), source, target }
}

test('preserves explicit input ordinals and validates the cycle before advancing the sequence', async () => {
  const { copy, source, target } = fixture('9007199254740993', '1', false)
  await expect(copy()).resolves.toMatchObject({ workflow_run_inputs: 1 })
  const declarations = source.mock.calls.filter(([sql]) => sql.includes('DECLARE '))
  expect(declarations.map(([sql]) => sql.match(/FROM core\.([a-z_]+)/u)?.[1]))
    .toEqual(['workflows', 'workflow_versions', 'workflow_runs', 'workflow_tasks', 'workflow_waits', 'workflow_run_inputs',
      'workflow_webhook_requests', 'workflow_classification_requests', 'submission_correction_requests'])
  expect(target).toHaveBeenCalledWith(
    expect.stringContaining('INSERT INTO core.workflow_run_inputs OVERRIDING SYSTEM VALUE'), [tenant, '["(9007199254740993,fixture)"]'])
  const statements = target.mock.calls.map(([sql]) => sql)
  expect(statements.indexOf('SET CONSTRAINTS core.workflow_current_version DEFERRED'))
    .toBeLessThan(statements.indexOf('LOCK TABLE core.workflows IN SHARE ROW EXCLUSIVE MODE'))
  expect(statements.indexOf('SET CONSTRAINTS core.workflow_current_version IMMEDIATE'))
    .toBeLessThan(statements.indexOf('ALTER TABLE core.workflow_run_inputs ALTER COLUMN ordinal RESTART WITH 9007199254740994'))
})

test.each([true, false])('keeps an existing sequence ahead of the largest copied input (called: %s)', async (called) => {
  const { copy, target } = fixture('100', '130', called)
  await expect(copy()).resolves.toMatchObject({ workflow_run_inputs: 1 })
  expect(target.mock.calls.some(([sql]) => sql.includes('RESTART WITH'))).toBe(false)
})

test('rejects conflicts and an exhausted input sequence without restarting it', async () => {
  const conflicting = fixture('100', '1', false, true)
  await expect(conflicting.copy()).rejects.toMatchObject({ code: 'db.tenant_move_target_data_conflict' })
  expect(conflicting.target.mock.calls.some(([sql]) => sql.includes('max(ordinal)'))).toBe(false)
  const exhausted = fixture('9223372036854775807', '1', false)
  await expect(exhausted.copy()).rejects.toMatchObject({ code: 'db.tenant_move_workflow_ordinal_exhausted' })
  expect(exhausted.target.mock.calls.some(([sql]) => sql.includes('RESTART WITH'))).toBe(false)
})

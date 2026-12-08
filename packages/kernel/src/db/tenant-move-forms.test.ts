import { expect, test, vi } from 'vitest'
import type { SqlExecutor } from './pools.js'
import { copyFormContent } from './tenant-move-forms.js'

const tenant = 'tnt_00000000000000000000000000'
const layout = [{ name: 'id', type: 'text', generated: '', identity: '' }]

function fixture({ drift = false, foreign = false, missingWorkspace = false, conflict = false } = {}) {
  const source = vi.fn<SqlExecutor['query']>().mockImplementation(async (sql) => {
    if (sql.includes('pg_attribute')) return layout
    if (sql.includes('FETCH FORWARD')) return []
    if (sql.includes('count(*)')) return [{ count: missingWorkspace ? '1' : '0' }]
    return []
  })
  const target = vi.fn<SqlExecutor['query']>().mockImplementation(async (sql) => {
    if (sql.includes('pg_attribute')) return drift ? [] : layout
    if (sql.includes('IS DISTINCT FROM $1')) return [{ foreign }]
    if (sql.includes('count(*)')) return [{ count: conflict ? '1' : '0' }]
    return []
  })
  const copy = () => copyFormContent({ query: source }, { query: target }, tenant)
  return { copy, source, target }
}

test('prepares tenant-scoped cursors and copies form data in dependency order', async () => {
  const { copy, source, target } = fixture()
  await expect(copy()).resolves.toMatchObject({ workspaces: 0, forms: 0, access_links: 0 })
  const declarations = source.mock.calls.filter(([sql]) => sql.includes('DECLARE '))
  expect(declarations[0]).toEqual([expect.stringContaining('WITH RECURSIVE tree'), [tenant]])
  expect(declarations.map(([sql]) => sql.match(/FROM core\.([a-z_]+)/u)?.[1]))
    .toEqual(['workspaces', 'themes', 'blocks', 'block_versions', 'forms', 'form_versions', 'form_transactions',
      'form_ops', 'form_pruned_op_ids', 'access_links'])
  expect(target.mock.calls.filter(([sql]) => sql.startsWith('LOCK TABLE'))).toHaveLength(declarations.length)
})

test.each([
  { options: { drift: true }, code: 'db.tenant_move_inventory_mismatch' },
  { options: { foreign: true }, code: 'db.tenant_move_target_data_conflict' },
  { options: { missingWorkspace: true }, code: 'db.tenant_move_source_data_conflict' },
  { options: { conflict: true }, code: 'db.tenant_move_target_data_conflict' },
])('rejects a stale or unsafe snapshot with $code', async ({ options, code }) => {
  await expect(fixture(options).copy()).rejects.toMatchObject({ code })
})

test.each([
  { form: 'new', code: undefined },
  { form: 'existing', code: undefined },
  { form: 'missing link', code: 'db.tenant_move_source_data_conflict' },
  { form: 'different link', code: 'db.tenant_move_target_data_conflict' },
  { form: 'different form', code: 'db.tenant_move_target_data_conflict' },
])('uses the original public link only for newly inserted forms ($form)', async ({ form, code }) => {
  let fetchForm = false
  const source = vi.fn<SqlExecutor['query']>().mockImplementation(async (sql) => {
    if (sql.includes('pg_attribute')) return layout
    if (sql.includes('DECLARE ')) fetchForm = sql.includes('FROM core.forms ')
    if (sql.includes('FETCH FORWARD') && fetchForm) {
      fetchForm = false
      return [{ payload: '(form)' }]
    }
    if (sql.includes('SELECT link::text')) return form === 'missing link' ? [] : [{ payload: '(link)' }]
    if (sql.includes('count(*)')) return [{ count: '0' }]
    return []
  })
  const target = vi.fn<SqlExecutor['query']>().mockImplementation(async (sql) => {
    if (sql.includes('pg_attribute')) return layout
    if (sql.includes(' AS foreign')) return [{ foreign: false }]
    if (sql.includes('INSERT INTO core.forms')) return form === 'existing' ? [] : [{ id: 'form' }]
    if (sql.includes('UPDATE core.access_links')) return form === 'different link' ? [] : [{ id: 'link' }]
    if (sql.includes(' AS conflict')) return [{ conflict: form === 'different form' }]
    if (sql.includes('count(*)')) return [{ count: sql.includes('FROM core.forms ') ? '1' : '0' }]
    return []
  })
  const result = copyFormContent({ query: source }, { query: target }, tenant)
  if (code) await expect(result).rejects.toMatchObject({ code })
  else await expect(result).resolves.toMatchObject({ forms: 1 })
  const linkUpdates = target.mock.calls.filter(([sql]) => sql.includes('UPDATE core.access_links'))
  if (form === 'existing' || form === 'missing link') expect(linkUpdates).toEqual([])
  else expect(linkUpdates).toEqual([[expect.stringContaining('stored.form_id = ANY($3::text[])'), [tenant, '["(link)"]', ['form']]]])
})

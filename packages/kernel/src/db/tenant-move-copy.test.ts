import { expect, test, vi } from 'vitest'
import { copyPluginStorageTable } from './tenant-move-copy.js'
import type { SqlExecutor } from './pools.js'

const tenant = 'tnt_00000000000000000000000000'
const payload = JSON.stringify([{ key: 'sample', value: '{"exact":9007199254740993}', expires_at: null }])

function fixture(conflict: boolean, count: string, foreign: boolean) {
  const source = vi.fn<SqlExecutor['query']>()
    .mockResolvedValueOnce([{ payload, lastKey: 'sample', size: 1 }])
    .mockResolvedValueOnce([{ payload: '[]', lastKey: null, size: 0 }])
  const target = vi.fn<SqlExecutor['query']>()
    .mockResolvedValueOnce([])
    .mockResolvedValueOnce([])
    .mockResolvedValueOnce([{ conflict }])
    .mockResolvedValueOnce([{ count }])
  const authority = vi.fn<SqlExecutor['query']>().mockResolvedValue([{ foreign }])
  const copy = () => copyPluginStorageTable({ query: source }, { query: target }, { query: authority }, tenant, 'antiabuse')
  return { copy, source, target, authority }
}

test('scopes every source page and target write and preserves the PostgreSQL JSON text', async () => {
  const { copy, source, target, authority } = fixture(false, '1', false)
  await expect(copy()).resolves.toBe(1)
  expect(source).toHaveBeenNthCalledWith(1, expect.stringContaining('WHERE tenant_id = $1'), [tenant, null, 100])
  expect(source).toHaveBeenNthCalledWith(2, expect.stringContaining('COLLATE "C"'), [tenant, 'sample', 100])
  expect(target).toHaveBeenNthCalledWith(2, expect.stringContaining('ON CONFLICT (tenant_id, key) DO NOTHING'), [tenant, payload])
  expect(authority).toHaveBeenCalledWith(expect.stringContaining('tenant_id IS DISTINCT FROM $1'), [tenant])
})

test.each([
  { conflict: true, count: '1', foreign: false },
  { conflict: false, count: '2', foreign: false },
  { conflict: false, count: '1', foreign: true },
])('rejects divergent contents or a foreign tenant in the target', async ({ conflict, count, foreign }) => {
  const { copy, source } = fixture(conflict, count, foreign)
  await expect(copy()).rejects.toMatchObject({ code: 'db.tenant_move_target_data_conflict' })
  if (foreign) expect(source).not.toHaveBeenCalled()
})

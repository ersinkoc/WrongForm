import { expect, test, vi } from 'vitest'
import type { SqlExecutor } from '../db/pools.js'
import { newId } from '../ids.js'
import { generateResponseDataKey, ResponseKeyRing } from './envelope.js'
import { TenantResponseKeyStore } from './response-key-store.js'

const tenantId = newId('tnt')
const keys = new ResponseKeyRing(1, [{ version: 1, key: Buffer.alloc(32, 81) }])
const stored = generateResponseDataKey()
const wrapped = keys.wrap({ tenantId, version: 1 }, stored)
const row = { version: 1, ...wrapped }

test('opens an existing active key and rechecks after waiting for the tenant lock', async () => {
  const store = new TenantResponseKeyStore(keys)
  const query = vi.fn<SqlExecutor['query']>().mockResolvedValueOnce([row])
    .mockResolvedValueOnce([]).mockResolvedValueOnce([]).mockResolvedValueOnce([row])
  await expect(store.current({ query }, tenantId)).resolves.toEqual({ version: 1, key: stored })
  await expect(store.current({ query }, tenantId)).resolves.toEqual({ version: 1, key: stored })
  expect(query.mock.calls[2]?.[0]).toContain('pg_advisory_xact_lock')
  expect(query.mock.calls.map(([, parameters]) => parameters)).toEqual([[tenantId], [tenantId], [tenantId], [tenantId]])
})

test('creates a new wrapped key and supports an exact historical read', async () => {
  const store = new TenantResponseKeyStore(keys)
  const query = vi.fn<SqlExecutor['query']>().mockResolvedValueOnce([]).mockResolvedValueOnce([])
    .mockResolvedValueOnce([]).mockResolvedValueOnce([{ latest: 0 }]).mockResolvedValueOnce([])
    .mockResolvedValueOnce([row])
  const created = await store.current({ query }, tenantId)
  expect(created.version).toBe(1)
  expect(created.key).not.toEqual(stored)
  expect(query.mock.calls[4]?.[1]).toEqual([tenantId, 1, expect.any(Uint8Array), 'master:v1'])
  await expect(store.forVersion({ query }, tenantId, 1)).resolves.toEqual({ version: 1, key: stored })
  expect(query.mock.calls[5]?.[1]).toEqual([tenantId, 1])
})

test('fails closed on missing or invalid keys and sequence exhaustion', async () => {
  const store = new TenantResponseKeyStore(keys)
  const query = vi.fn<SqlExecutor['query']>().mockResolvedValueOnce([]).mockResolvedValueOnce([{ version: -1 }])
    .mockResolvedValueOnce([]).mockResolvedValueOnce([]).mockResolvedValueOnce([{ latest: 2_147_483_647 }])
  await expect(store.forVersion({ query }, tenantId, 1)).rejects.toMatchObject({ code: 'encryption.key_unavailable' })
  await expect(store.current({ query }, tenantId)).rejects.toMatchObject({ code: 'encryption.key_unavailable' })
  await expect(store.rotate({ query }, tenantId)).rejects.toMatchObject({ code: 'encryption.version_exhausted' })
  expect(query.mock.calls[3]?.[0]).toContain('SET retired_at')
})

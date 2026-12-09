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

test('requires a committed key without provisioning one when creation is disabled', async () => {
  const store = new TenantResponseKeyStore(keys)
  const query = vi.fn<SqlExecutor['query']>().mockResolvedValueOnce([]).mockResolvedValueOnce([row])
  await expect(store.current({ query }, tenantId, { create: false })).rejects.toMatchObject({ code: 'encryption.key_unavailable' })
  expect(query).toHaveBeenCalledTimes(1)
  await expect(store.current({ query }, tenantId, { create: false })).resolves.toEqual({ version: 1, key: stored })
  expect(query).toHaveBeenCalledTimes(2)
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
    .mockResolvedValueOnce([]).mockResolvedValueOnce([{ latest: 2_147_483_647 }])
  await expect(store.forVersion({ query }, tenantId, 1)).rejects.toMatchObject({ code: 'encryption.key_unavailable' })
  await expect(store.current({ query }, tenantId)).rejects.toMatchObject({ code: 'encryption.key_unavailable' })
  await expect(store.rotate({ query }, tenantId)).rejects.toMatchObject({ code: 'encryption.version_exhausted' })
  expect(query.mock.calls.map(([statement]) => statement).join(' ')).not.toContain('SET retired_at')
})

test('validates the expected active key before changing any rotation state', async () => {
  const store = new TenantResponseKeyStore(keys)
  const missing = vi.fn<SqlExecutor['query']>().mockResolvedValueOnce([]).mockResolvedValueOnce([])
  await expect(store.rotate({ query: missing }, tenantId, 1)).rejects.toMatchObject({ code: 'conflict.response_key_version' })
  expect(missing).toHaveBeenCalledTimes(2)

  const outdated = vi.fn<SqlExecutor['query']>().mockResolvedValueOnce([]).mockResolvedValueOnce([row])
  await expect(store.rotate({ query: outdated }, tenantId, 2)).rejects.toMatchObject({ code: 'conflict.response_key_version' })
  expect(outdated).toHaveBeenCalledTimes(2)

  const differentMaster = new TenantResponseKeyStore(new ResponseKeyRing(1, [{ version: 1, key: Buffer.alloc(32, 82) }]))
  const different = vi.fn<SqlExecutor['query']>().mockResolvedValueOnce([]).mockResolvedValueOnce([row])
  await expect(differentMaster.rotate({ query: different }, tenantId, 1)).rejects.toMatchObject({ code: 'encryption.invalid_ciphertext' })
  expect(different).toHaveBeenCalledTimes(2)

  const query = vi.fn<SqlExecutor['query']>().mockResolvedValueOnce([]).mockResolvedValueOnce([row])
    .mockResolvedValueOnce([{ latest: 1 }]).mockResolvedValueOnce([]).mockResolvedValueOnce([])
  const rotated = await store.rotate({ query }, tenantId, 1)
  expect(rotated.version).toBe(2)
  expect(query.mock.calls[0]?.[0]).toContain('pg_advisory_xact_lock')
  expect(query.mock.calls[3]?.[0]).toContain('SET retired_at')
  expect(query.mock.calls[4]?.[1]).toEqual([tenantId, 2, expect.any(Uint8Array), 'master:v1'])
  rotated.key.fill(0)
})

test('probes only an existing active key and clears the decoded bytes', async () => {
  const decoded = new Uint8Array(32).fill(83)
  const store = new TenantResponseKeyStore({ wrap() { throw new Error('A check cannot create a key') }, unwrap: () => decoded })
  const query = vi.fn<SqlExecutor['query']>().mockResolvedValueOnce([]).mockResolvedValueOnce([row])
  await expect(store.checkCurrent({ query }, tenantId)).resolves.toEqual({ status: 'uninitialized' })
  await expect(store.checkCurrent({ query }, tenantId)).resolves.toEqual({ status: 'ready', version: 1 })
  expect(decoded).toEqual(new Uint8Array(32))
  expect(query.mock.calls.map(([, parameters]) => parameters)).toEqual([[tenantId], [tenantId]])
})

test('returns a safe unavailable status for encryption errors and propagates other failures', async () => {
  const query = vi.fn<SqlExecutor['query']>().mockResolvedValue([row])
  const mismatch = new TenantResponseKeyStore(new ResponseKeyRing(1, [{ version: 1, key: Buffer.alloc(32, 82) }]))
  await expect(mismatch.checkCurrent({ query }, tenantId)).resolves.toEqual({ status: 'unavailable' })
  const failedQuery = new Error('Database connection lost')
  query.mockRejectedValueOnce(failedQuery)
  await expect(mismatch.checkCurrent({ query }, tenantId)).rejects.toBe(failedQuery)
  const unexpected = new Error('Unexpected provider error')
  const broken = new TenantResponseKeyStore({ wrap: () => wrapped, unwrap() { throw unexpected } })
  await expect(broken.checkCurrent({ query }, tenantId)).rejects.toBe(unexpected)
})

test('initializes the first key through the tenant lock and clears key bytes on either result', async () => {
  const decoded = new Uint8Array(32).fill(84)
  let newKey: Uint8Array | undefined
  const store = new TenantResponseKeyStore({
    wrap(_address, key) { newKey = key; return wrapped },
    unwrap: () => decoded,
  })
  const query = vi.fn<SqlExecutor['query']>().mockResolvedValueOnce([]).mockResolvedValueOnce([])
    .mockResolvedValueOnce([{ latest: 0 }]).mockResolvedValueOnce([])
    .mockResolvedValueOnce([]).mockResolvedValueOnce([row])
  await expect(store.initialize({ query }, tenantId)).resolves.toEqual({ version: 1, created: true })
  expect(Array.from(newKey ?? [])).toEqual(Array.from(new Uint8Array(32)))
  await expect(store.initialize({ query }, tenantId)).resolves.toEqual({ version: 1, created: false })
  expect(decoded).toEqual(new Uint8Array(32))
  expect(query.mock.calls[0]?.[0]).toContain('pg_advisory_xact_lock')
  expect(query.mock.calls[4]?.[0]).toContain('pg_advisory_xact_lock')
  expect(query.mock.calls.filter(([statement]) => statement.includes('INSERT INTO core.encryption_keys'))).toHaveLength(1)
})

import { randomBytes } from 'node:crypto'
import { expect, test, vi } from 'vitest'
import type { DatabasePools, SqlRow } from '../db/pools.js'
import { activateInstallationKey, currentKey, installationKeys, loadInstallationKeys, lookupKey } from './installation-keys.js'

function storedKeys(ready = true) {
  const rows = new Map<string, SqlRow>()
  const database: Pick<DatabasePools, 'withPlatform'> = {
    withPlatform: (_operation, run) => run({
      async query(text, parameters = []) {
        if (text.includes('to_regclass')) return [{ ready }]
        if (text.includes('SELECT name')) return [...rows.values()]
        if (text.includes('INSERT')) {
          const [, , name, ciphertext, version] = parameters
          rows.set(String(name), { name, ciphertext, key_version: version })
        }
        return []
      },
    }),
  }
  return { rows, database }
}

test('uses one key for every purpose until it is replaced', () => {
  const key = randomBytes(32)
  const keys = installationKeys(key)
  expect(keys).toMatchObject({ version: 1, current: key, lookup: key })
  expect(installationKeys(keys)).toBe(keys)
  expect([currentKey(key), lookupKey(key), currentKey(keys), lookupKey(keys)]).toEqual([key, key, key, key])
})

test('keeps the first key for lookups through repeated replacements', async () => {
  const [first, second, third] = [randomBytes(32), randomBytes(32), randomBytes(32)]
  const { database, rows } = storedKeys()
  const verify = vi.fn(async () => {})
  expect(await activateInstallationKey(database, first, second, verify)).toMatchObject({ activated: true, keys: { version: 2 } })
  expect(await activateInstallationKey(database, first, second, verify)).toMatchObject({ activated: false, keys: { version: 2 } })
  expect(verify).toHaveBeenCalledTimes(1)
  await activateInstallationKey(database, second, third, verify)
  const keys = await loadInstallationKeys(database, third)
  expect(keys.version).toBe(3)
  expect(Buffer.from(currentKey(keys))).toEqual(third)
  expect(Buffer.from(lookupKey(keys))).toEqual(first)
  for (const replaced of [first, second]) {
    await expect(loadInstallationKeys(database, replaced)).rejects.toMatchObject({ code: 'secret.master_key_mismatch' })
    await expect(activateInstallationKey(database, third, replaced, verify)).rejects.toMatchObject({ code: 'validation.master_key_reused' })
  }
  rows.set('installation-key:v2', { ...rows.get('installation-key:v2'), key_version: 2 })
  await expect(loadInstallationKeys(database, third)).rejects.toMatchObject({ code: 'secret.invalid_ciphertext' })
  rows.set('installation-key:v2', { name: 'installation-key:v2' })
  await expect(loadInstallationKeys(database, third)).rejects.toMatchObject({ code: 'secret.invalid_ciphertext' })
  await expect(activateInstallationKey(database, third, randomBytes(32), verify)).rejects.toMatchObject({ code: 'secret.invalid_ciphertext' })
})

test('starts a new installation before its tables exist', async () => {
  const key = randomBytes(32)
  expect(await loadInstallationKeys(storedKeys(false).database, key)).toMatchObject({ version: 1, current: key, lookup: key })
})

test('refuses keys with another length and keeps the stored state when verification fails', async () => {
  const { database, rows } = storedKeys()
  const key = randomBytes(32)
  expect(() => activateInstallationKey(database, key, randomBytes(16), async () => {})).toThrow(expect.objectContaining({ code: 'secret.invalid_key_ring' }))
  await expect(activateInstallationKey(database, key, randomBytes(32), async () => { throw new Error('unverified') })).rejects.toThrow('unverified')
  expect(rows.size).toBe(0)
})

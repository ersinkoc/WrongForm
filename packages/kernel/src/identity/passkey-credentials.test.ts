import { expect, test, vi } from 'vitest'
import type { SqlExecutor } from '../db/pools.js'
import { newId } from '../ids.js'
import { findPasskeyCredential, listPasskeyAuthenticatorIds, listPasskeyCredentials, recordPasskeyUse,
  registerPasskeyCredential, revokePasskeyCredential } from './passkey-credentials.js'

const owner = { userId: newId('usr'), rpId: 'forms.example.test' }
const material = { ...owner, credentialId: 'passkey_id', publicKey: new Uint8Array([5, 6, 7]), counter: 1 }
const key = { ...material, id: newId('pky') }
const row = { id: key.id, label: 'Laptop', createdAt: new Date('2026-01-01T00:00:00Z'), lastUsedAt: null }

test('stores verified material while listing only the owning account’s public summaries', async () => {
  const query = vi.fn<SqlExecutor['query']>().mockResolvedValueOnce([row]).mockResolvedValueOnce([])
    .mockResolvedValueOnce([row]).mockResolvedValueOnce([{ credential_id: material.credentialId }])
    .mockResolvedValueOnce([key]).mockResolvedValueOnce([])
  await expect(registerPasskeyCredential({ query }, { ...material, label: ' Laptop ' })).resolves.toEqual(row)
  expect(query.mock.calls[0]?.[1]).toEqual([expect.stringMatching(/^pky_/), owner.userId, owner.rpId,
    material.credentialId, material.publicKey, 1, 'Laptop'])
  expect(query.mock.calls[1]?.[1]).toContain('auth.passkey.registered')
  await expect(listPasskeyCredentials({ query }, owner)).resolves.toEqual([row])
  await expect(listPasskeyAuthenticatorIds({ query }, owner)).resolves.toEqual([material.credentialId])
  const address = { rpId: owner.rpId, credentialId: material.credentialId }
  await expect(findPasskeyCredential({ query }, address)).resolves.toEqual(key)
  await expect(findPasskeyCredential({ query }, address)).resolves.toBeNull()
  await expect(registerPasskeyCredential({ query }, { ...material, publicKey: new Uint8Array(), label: 'Invalid' })).rejects.toThrow()
})

test('rejects duplicate or stale state and records a metadata-only revocation', async () => {
  const query = vi.fn<SqlExecutor['query']>().mockResolvedValueOnce([]).mockResolvedValueOnce([])
    .mockResolvedValueOnce([{ id: key.id }]).mockResolvedValueOnce([{ id: key.id }])
    .mockResolvedValueOnce([]).mockResolvedValueOnce([])
  await expect(registerPasskeyCredential({ query }, { ...material, label: 'Laptop' })).rejects.toMatchObject({ code: 'conflict.passkey_registered' })
  await expect(recordPasskeyUse({ query }, key, 1)).resolves.toBe(false)
  await expect(recordPasskeyUse({ query }, key, 2)).resolves.toBe(false)
  await expect(recordPasskeyUse({ query }, { ...key, counter: 0 }, 0)).resolves.toBe(true)
  await expect(revokePasskeyCredential({ query }, { ...owner, id: key.id })).resolves.toBe(true)
  expect(query.mock.calls[4]?.[1]).toContain('auth.passkey.revoked')
  await expect(revokePasskeyCredential({ query }, { ...owner, id: key.id })).resolves.toBe(false)
  await expect(recordPasskeyUse({ query }, key, 4_294_967_296)).rejects.toThrow()
})

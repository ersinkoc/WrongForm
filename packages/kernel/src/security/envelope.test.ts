import { v } from '@oxog/vld'
import { expect, test } from 'vitest'
import { newId } from '../ids.js'
import type { SqlExecutor } from '../db/pools.js'
import { decryptRespondentDraftValues, decryptRespondentResumeRecipient, decryptResponseValues, decryptVerifiedRespondentContact, encryptRespondentDraftValues, encryptRespondentResumeRecipient, encryptResponseValues, encryptVerifiedRespondentContact, generateResponseDataKey, ResponseKeyRing } from './envelope.js'

const address = { tenantId: newId('tnt'), submissionId: newId('sub'), version: 3 }
const values = { name: 'İş akışı', answers: ['one', 'two'], amount: 0 }
const first = { version: 1, key: Buffer.alloc(32, 74) }
const second = { version: 2, key: Buffer.alloc(32, 90) }

test('protects UTF-8 response values with a fresh nonce and authenticated scope', () => {
  const key = generateResponseDataKey()
  expect(key).toHaveLength(32)
  expect(generateResponseDataKey()).not.toEqual(key)
  const encrypted = encryptResponseValues(key, address, values)
  expect(Buffer.from(encrypted).includes(Buffer.from(values.name))).toBe(false)
  expect(encryptResponseValues(key, address, values)).not.toEqual(encrypted)
  expect(decryptResponseValues(key, address, encrypted)).toEqual(values)
  expect(decryptResponseValues(key, address, encryptResponseValues(key, address, {}))).toEqual({})
  for (const mismatch of [{ ...address, tenantId: newId('tnt') }, { ...address, submissionId: newId('sub') }, { ...address, version: 4 }]) {
    expect(() => decryptResponseValues(key, mismatch, encrypted)).toThrow(expect.objectContaining({ code: 'encryption.invalid_ciphertext' }))
  }
  expect(() => decryptResponseValues(generateResponseDataKey(), address, encrypted)).toThrow(expect.objectContaining({ code: 'encryption.invalid_ciphertext' }))
  const changed = Buffer.from(encrypted)
  changed.fill(0, 13, 29)
  expect(() => decryptResponseValues(key, address, changed)).toThrow(expect.objectContaining({ code: 'encryption.invalid_ciphertext' }))
  expect(() => decryptResponseValues(key, address, encrypted.subarray(0, 12))).toThrow(expect.objectContaining({ code: 'encryption.invalid_ciphertext' }))
  expect(() => encryptResponseValues(new Uint8Array(1), address, values)).toThrow(expect.objectContaining({ code: 'encryption.invalid_key' }))
  expect(() => encryptResponseValues(key, { ...address, version: 0 }, values)).toThrow(expect.objectContaining({ code: 'encryption.invalid_scope' }))
  expect(() => encryptResponseValues(key, address, { invalid: NaN })).toThrow(expect.objectContaining({ code: 'encryption.invalid_values' }))
})

test('authenticates draft values only for their session, publication, tenant and key version', () => {
  const key = generateResponseDataKey()
  const draft = { tenantId: address.tenantId, sessionId: newId('rs'), formVersionId: newId('fv'), version: address.version }
  const encrypted = encryptRespondentDraftValues(key, draft, values)
  expect(Buffer.from(encrypted).includes(Buffer.from(values.name))).toBe(false)
  expect(decryptRespondentDraftValues(key, draft, encrypted)).toEqual(values)
  for (const mismatch of [{ ...draft, tenantId: newId('tnt') }, { ...draft, sessionId: newId('rs') },
    { ...draft, formVersionId: newId('fv') }, { ...draft, version: 4 }]) {
    expect(() => decryptRespondentDraftValues(key, mismatch, encrypted)).toThrow(expect.objectContaining({ code: 'encryption.invalid_ciphertext' }))
  }
  expect(() => decryptResponseValues(key, address, encrypted)).toThrow(expect.objectContaining({ code: 'encryption.invalid_ciphertext' }))
  expect(() => encryptRespondentDraftValues(key, { ...draft, sessionId: '' }, values))
    .toThrow(expect.objectContaining({ code: 'encryption.invalid_scope' }))
})

test('loads older decorated keys, rotates their wrapping and enforces the wrapping scope', () => {
  const key = generateResponseDataKey()
  const keyScope = { tenantId: address.tenantId, version: address.version }
  const old = new ResponseKeyRing(1, [first]).wrap(keyScope, key)
  expect(old.kekRef).toBe('master:v1')
  const rotated = new ResponseKeyRing(2, [first, second])
  expect(rotated.unwrap(keyScope, old)).toEqual(key)
  const after = rotated.wrap(keyScope, rotated.unwrap(keyScope, old))
  expect(after.kekRef).toBe('master:v2')
  expect(new ResponseKeyRing(2, [second]).unwrap(keyScope, after)).toEqual(key)
  expect(() => new ResponseKeyRing(2, [second]).unwrap(keyScope, old)).toThrow(expect.objectContaining({ code: 'encryption.key_unavailable' }))
  expect(() => rotated.unwrap({ ...keyScope, version: 4 }, after)).toThrow(expect.objectContaining({ code: 'encryption.invalid_ciphertext' }))
  expect(() => rotated.unwrap({ ...keyScope, tenantId: newId('tnt') }, after)).toThrow(expect.objectContaining({ code: 'encryption.invalid_ciphertext' }))
  expect(() => rotated.unwrap(keyScope, { ...after, kekRef: 'byok:unconfigured' })).toThrow(expect.objectContaining({ code: 'encryption.key_unavailable' }))
  expect(() => new ResponseKeyRing(2, [first])).toThrow(expect.objectContaining({ code: 'encryption.invalid_key_ring' }))
  expect(() => new ResponseKeyRing(1, [first, first])).toThrow(expect.objectContaining({ code: 'encryption.invalid_key_ring' }))
})

test('binds a verified contact to the channel and keeps its envelope separate from a draft', () => {
  const key = generateResponseDataKey()
  const contact = { tenantId: address.tenantId, sessionId: newId('rs'), formVersionId: newId('fv'), version: address.version, channel: 'email' } as const
  const value = 'private@example.test'
  const encrypted = encryptVerifiedRespondentContact(key, contact, value)
  expect(Buffer.from(encrypted).includes(Buffer.from(value))).toBe(false)
  expect(decryptVerifiedRespondentContact(key, contact, encrypted)).toBe(value)
  for (const mismatch of [{ ...contact, channel: 'phone' as const }, { ...contact, tenantId: newId('tnt') },
    { ...contact, sessionId: newId('rs') }, { ...contact, formVersionId: newId('fv') }]) {
    expect(() => decryptVerifiedRespondentContact(key, mismatch, encrypted)).toThrow(expect.objectContaining({ code: 'encryption.invalid_ciphertext' }))
  }
  expect(() => decryptRespondentDraftValues(key, contact, encrypted)).toThrow(expect.objectContaining({ code: 'encryption.invalid_ciphertext' }))
})

test('protects the resume recipient for its own session, publication, tenant and key version', () => {
  const key = generateResponseDataKey()
  const draft = { tenantId: address.tenantId, sessionId: newId('rs'), formVersionId: newId('fv'), version: address.version }
  const email = 'resume@example.test'
  const ciphertext = encryptRespondentResumeRecipient(key, draft, email)
  expect(Buffer.from(ciphertext).includes(Buffer.from(email))).toBe(false)
  expect(decryptRespondentResumeRecipient(key, draft, ciphertext)).toBe(email)
  for (const mismatch of [{ ...draft, tenantId: newId('tnt') }, { ...draft, sessionId: newId('rs') },
    { ...draft, formVersionId: newId('fv') }, { ...draft, version: 4 }]) {
    expect(() => decryptRespondentResumeRecipient(key, mismatch, ciphertext)).toThrow(expect.objectContaining({ code: 'encryption.invalid_ciphertext' }))
  }
  expect(() => decryptVerifiedRespondentContact(key, { ...draft, channel: 'email' }, ciphertext))
    .toThrow(expect.objectContaining({ code: 'encryption.invalid_ciphertext' }))
})

test('delegates existing response key envelopes and clears the provider’s temporary wrapping key', async () => {
  const ring = new ResponseKeyRing(2, [first, second])
  const scope = { tenantId: address.tenantId, version: 3 }
  const dek = generateResponseDataKey()
  const old = new ResponseKeyRing(1, [first]).wrap(scope, dek)
  const configSchema = v.strictObject({ key: v.custom<Uint8Array>(value => value instanceof Uint8Array && value.length === 32),
    legacyScope: v.strictObject({ tenantId: v.string(), version: v.number() }) })
  const copies: Uint8Array[] = []
  const tx: SqlExecutor = { query() { throw new Error('No database query expected') } }
  const provider = {
    configSchema,
    async wrap(key: Uint8Array, config: unknown, ref: string) {
      const { key: wrapping, legacyScope } = configSchema.parse(config)
      expect(ref).toBe('master:v2')
      expect(legacyScope).toEqual(scope)
      expect(wrapping).not.toEqual(second.key)
      copies.push(wrapping)
      return ring.wrap(legacyScope, key).wrappedKey
    },
    async unwrap(wrappedKey: Uint8Array, config: unknown, ref: string) {
      const { key: wrapping, legacyScope } = configSchema.parse(config)
      copies.push(wrapping)
      return ring.unwrap(legacyScope, { kekRef: ref, wrappedKey })
    },
  }
  const delegated = ring.withProvider(provider)
  const copied = await delegated.wrap(scope, dek, tx)
  expect(ring.unwrap(scope, copied)).toEqual(dek)
  await expect(delegated.unwrap(scope, old, tx)).resolves.toEqual(dek)
  await expect(delegated.unwrap({ ...scope, version: 4 }, copied, tx)).rejects.toMatchObject({ code: 'kms.unavailable' })
  await expect(delegated.unwrap(scope, { ...copied, kekRef: 'master:v3' }, tx)).rejects.toMatchObject({ code: 'encryption.key_unavailable' })
  expect(copies).toHaveLength(3)
  expect(copies.every(key => key.every(byte => byte === 0))).toBe(true)
  const broken = ring.withProvider({ ...provider, async wrap() { throw new Error('Private provider error') } })
  await expect(broken.wrap(scope, dek, tx)).rejects.toMatchObject({ code: 'kms.unavailable', message: 'The response key provider is unavailable' })
  const malformed = ring.withProvider({ ...provider, async wrap() { return new Uint8Array([1, 0]) } })
  await expect(malformed.wrap(scope, dek, tx)).rejects.toMatchObject({ code: 'kms.unavailable' })
})

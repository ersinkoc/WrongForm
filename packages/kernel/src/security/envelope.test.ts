import { expect, test } from 'vitest'
import { newId } from '../ids.js'
import { decryptRespondentDraftValues, decryptResponseValues, decryptVerifiedRespondentContact, encryptRespondentDraftValues, encryptResponseValues, encryptVerifiedRespondentContact, generateResponseDataKey, ResponseKeyRing } from './envelope.js'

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

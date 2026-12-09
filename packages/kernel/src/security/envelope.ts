import { createSecretKey, hkdfSync, randomBytes } from 'node:crypto'
import type { KeyObject } from 'node:crypto'
import { v } from '@oxog/vld'
import type { KmsProviderDef } from '@wrongform/plugin-sdk'
import { formValuesSchema } from '@wrongform/schema'
import type { FormValues } from '@wrongform/schema'
import { tenantIdSchema } from '../db/tenant.js'
import { WfError } from '../errors.js'
import { aesGcmFormat, aesGcmKeySize, decryptAesGcm, encryptAesGcm, isAesGcmCiphertext } from './authenticated-bytes.js'
import type { MasterKey } from './secrets.js'
import type { ResponseKeyProtector } from './response-key-store.js'

const version = v.number().int().min(1).max(2_147_483_647)
const keyScope = v.object({ tenantId: tenantIdSchema, version })
const responseScope = keyScope.extend({ submissionId: v.string().regex(/^sub_[0-9A-HJKMNP-TV-Z]{1,26}$/u) })
const draftScope = keyScope.extend({
  sessionId: v.string().regex(/^rs_[0-9A-HJKMNP-TV-Z]{26}$/u),
  formVersionId: v.string().regex(/^fv_[0-9A-HJKMNP-TV-Z]{26}$/u),
})
const draftValues = v.record(v.json<unknown>())
const verifiedContactScope = draftScope.extend({ channel: v.enum(['email', 'phone']) })
const verifiedContact = v.string().min(1)
const masterRef = /^master:v([1-9][0-9]{0,9})$/u

export interface WrappedResponseKey {
  readonly kekRef: string
  readonly wrappedKey: Uint8Array
}

export type DataKeyScope = v.infer<typeof keyScope>
type ResponseScope = v.infer<typeof responseScope>
type DraftScope = v.infer<typeof draftScope>
type ContactScope = v.infer<typeof verifiedContactScope>

function checkedScope<Scope>(schema: v.Schema<Scope, unknown, unknown>, input: unknown): Scope {
  const parsed = schema.safeParse(input)
  if (!parsed.success) throw new WfError('encryption.invalid_scope', 'The response encryption scope is invalid')
  return parsed.data
}

export function checkDataKey(input: Uint8Array): void {
  if (!(input instanceof Uint8Array) || input.length !== aesGcmKeySize) {
    throw new WfError('encryption.invalid_key', 'The response data key must contain 32 bytes')
  }
}

function dataKey(input: Uint8Array): KeyObject {
  checkDataKey(input)
  return createSecretKey(input)
}

function open(key: KeyObject, aad: Uint8Array, ciphertext: Uint8Array): Buffer {
  const invalid = new WfError('encryption.invalid_ciphertext', 'The response ciphertext cannot be authenticated')
  if (!isAesGcmCiphertext(ciphertext)) throw invalid
  try { return decryptAesGcm(key, aad, ciphertext) }
  catch { throw invalid }
}

function keyAad(scope: DataKeyScope, masterVersion: number): Buffer {
  return Buffer.from(JSON.stringify(['wrongform.response-data-key', aesGcmFormat, scope.tenantId, scope.version, masterVersion]))
}

function responseAad(address: ResponseScope): Buffer {
  const { tenantId, submissionId, version } = checkedScope(responseScope, address)
  return Buffer.from(JSON.stringify(['wrongform.response-values', aesGcmFormat, tenantId, submissionId, version]))
}

function draftAad(address: DraftScope): Buffer {
  const { tenantId, sessionId, formVersionId, version } = checkedScope(draftScope, address)
  return Buffer.from(JSON.stringify(['wrongform.respondent-draft', aesGcmFormat, tenantId, sessionId, formVersionId, version]))
}

function resumeRecipientAad(address: DraftScope): Buffer {
  const { tenantId, sessionId, formVersionId, version } = checkedScope(draftScope, address)
  return Buffer.from(JSON.stringify(['wrongform.respondent-resume-recipient', aesGcmFormat, tenantId, sessionId, formVersionId, version]))
}

function verifiedContactAad(address: ContactScope): Buffer {
  const { tenantId, sessionId, formVersionId, version, channel } = checkedScope(verifiedContactScope, address)
  return Buffer.from(JSON.stringify(['wrongform.respondent-verified-contact', aesGcmFormat, tenantId, sessionId, formVersionId, channel, version]))
}

export function generateResponseDataKey(): Uint8Array { return randomBytes(aesGcmKeySize) }

export class ResponseKeyRing {
  readonly #keys = new Map<number, KeyObject>()
  readonly #active: KeyObject

  constructor(private readonly activeVersion: number, input: readonly MasterKey[]) {
    for (const master of input) {
      if (!version.safeParse(master.version).success || !(master.key instanceof Uint8Array)
        || master.key.length !== aesGcmKeySize || this.#keys.has(master.version)) {
        throw new WfError('encryption.invalid_key_ring', 'Master keys must have distinct versions and contain 32 bytes')
      }
      const derived = hkdfSync('sha256', master.key, 'wrongform', `wrongform.response-key-wrap.v${master.version}`, aesGcmKeySize)
      this.#keys.set(master.version, createSecretKey(Buffer.from(derived)))
    }
    const active = this.#keys.get(activeVersion)
    if (!active) throw new WfError('encryption.invalid_key_ring', 'The active response key encryption version is missing')
    this.#active = active
  }

  wrap(scope: DataKeyScope, key: Uint8Array): WrappedResponseKey {
    checkDataKey(key)
    const address = checkedScope(keyScope, scope)
    return { kekRef: `master:v${this.activeVersion}`, wrappedKey: encryptAesGcm(this.#active, keyAad(address, this.activeVersion), key) }
  }

  unwrap(scope: DataKeyScope, wrapped: WrappedResponseKey): Uint8Array {
    const address = checkedScope(keyScope, scope)
    const { revision, key } = this.#wrappingKey(wrapped.kekRef)
    const decoded = open(key, keyAad(address, revision), wrapped.wrappedKey)
    checkDataKey(decoded)
    return decoded
  }

  withProvider(provider: Pick<KmsProviderDef, 'configSchema' | 'wrap' | 'unwrap'>): ResponseKeyProtector {
    return {
      wrap: async (scope, key) => {
        checkDataKey(key)
        const address = checkedScope(keyScope, scope)
        const kekRef = `master:v${this.activeVersion}`
        const wrappedKey = await this.#withProviderKey(provider, address, this.#active, config => provider.wrap(key, config, kekRef))
        if (!(wrappedKey instanceof Uint8Array) || !isAesGcmCiphertext(wrappedKey, aesGcmKeySize)) {
          throw new WfError('kms.unavailable', 'The response key provider is unavailable')
        }
        return { kekRef, wrappedKey }
      },
      unwrap: async (scope, wrapped) => {
        const address = checkedScope(keyScope, scope)
        const { key } = this.#wrappingKey(wrapped.kekRef)
        return this.#withProviderKey(provider, address, key, config => provider.unwrap(wrapped.wrappedKey, config, wrapped.kekRef))
      },
    }
  }

  #wrappingKey(reference: string) {
    const revision = Number(masterRef.exec(reference)?.[1])
    const key = this.#keys.get(revision)
    if (!key) throw new WfError('encryption.key_unavailable', 'The response key encryption version is unavailable')
    return { revision, key }
  }

  async #withProviderKey<T>(provider: Pick<KmsProviderDef, 'configSchema'>, legacyScope: DataKeyScope, wrappingKey: KeyObject,
    use: (config: unknown) => Promise<T>): Promise<T> {
    const key = wrappingKey.export()
    try { return await use(provider.configSchema.parse({ key, legacyScope })) }
    catch { throw new WfError('kms.unavailable', 'The response key provider is unavailable') }
    finally { key.fill(0) }
  }
}

export function encryptResponseValues(key: Uint8Array, address: ResponseScope, values: FormValues): Uint8Array {
  return encryptValues(key, responseAad(address), formValuesSchema, values)
}

export function decryptResponseValues(key: Uint8Array, address: ResponseScope, ciphertext: Uint8Array): FormValues {
  return decryptValues(key, responseAad(address), formValuesSchema, ciphertext)
}

export function encryptRespondentDraftValues(key: Uint8Array, address: DraftScope, values: Readonly<Record<string, unknown>>): Uint8Array {
  return encryptValues(key, draftAad(address), draftValues, values)
}

export function decryptRespondentDraftValues(key: Uint8Array, address: DraftScope, ciphertext: Uint8Array): Record<string, unknown> {
  return decryptValues(key, draftAad(address), draftValues, ciphertext)
}

const resumeRecipient = v.email().max(254)

export function encryptRespondentResumeRecipient(key: Uint8Array, address: DraftScope, email: string): Uint8Array {
  return encryptValues(key, resumeRecipientAad(address), resumeRecipient, email)
}

export function decryptRespondentResumeRecipient(key: Uint8Array, address: DraftScope, ciphertext: Uint8Array): string {
  return decryptValues(key, resumeRecipientAad(address), resumeRecipient, ciphertext)
}

export function encryptVerifiedRespondentContact(key: Uint8Array, address: ContactScope, value: string): Uint8Array {
  return encryptValues(key, verifiedContactAad(address), verifiedContact, value)
}

export function decryptVerifiedRespondentContact(key: Uint8Array, address: ContactScope, ciphertext: Uint8Array): string {
  return decryptValues(key, verifiedContactAad(address), verifiedContact, ciphertext)
}

function encryptValues<Value>(key: Uint8Array, aad: Uint8Array, schema: v.Schema<Value, unknown, unknown>, values: unknown): Uint8Array {
  const checked = schema.safeParse(values)
  if (!checked.success) throw new WfError('encryption.invalid_values', 'The sensitive response values are invalid')
  return encryptAesGcm(dataKey(key), aad, Buffer.from(JSON.stringify(checked.data)))
}

function decryptValues<Value>(key: Uint8Array, aad: Uint8Array, schema: v.Schema<Value, unknown, unknown>, ciphertext: Uint8Array): Value {
  const decoded = open(dataKey(key), aad, ciphertext)
  let value: unknown
  try { value = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(decoded)) }
  catch { throw new WfError('encryption.invalid_values', 'The sensitive response values are invalid') }
  finally { decoded.fill(0) }
  const checked = schema.safeParse(value)
  if (!checked.success) throw new WfError('encryption.invalid_values', 'The sensitive response values are invalid')
  return checked.data
}

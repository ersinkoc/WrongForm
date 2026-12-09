import { decryptVerifiedRespondentContact, encryptVerifiedRespondentContact, WfError } from '@wrongform/kernel'
import type { SqlExecutor, TenantResponseKeyStore } from '@wrongform/kernel'
import { v } from '@oxog/vld'
import type { RespondentVerified, VerificationChannel } from '../../api/schemas/respondent.js'
import type { PreparedRespondent } from './session-start.js'

const ciphertext = v.strictObject({ keyVersion: v.number().int().positive(), ciphertext: v.string().regex(/^[A-Za-z0-9_-]+$/u) })
export const verifiedContactValue = v.union([v.string(), ciphertext])
export const storedVerifiedContacts = v.object({ email: verifiedContactValue.exactOptional(), phone: verifiedContactValue.exactOptional() })
export type StoredVerifiedContacts = v.infer<typeof storedVerifiedContacts>
export type ContactKeys = Pick<TenantResponseKeyStore, 'current' | 'forVersion'>
export type VerifiedContactScope = { readonly tenantId: string; readonly sessionId: string; readonly formVersionId: string }
const channels = ['email', 'phone'] as const

export function contactScope({ link, form, session }: PreparedRespondent): VerifiedContactScope {
  return { tenantId: link.tenantId, sessionId: session.id, formVersionId: form.versionId }
}

export function verifiedContactKeys(schema: PreparedRespondent['form']['schema'], contacts: StoredVerifiedContacts) {
  return channels.flatMap(channel => {
    const nodeKey = schema.settings.verification?.[channel]?.nodeKey
    return nodeKey !== undefined && contacts[channel] !== undefined ? [nodeKey] : []
  })
}

export function publicVerifiedContacts(contacts: StoredVerifiedContacts): RespondentVerified {
  return Object.fromEntries(channels.flatMap(channel => {
    const value = contacts[channel]
    return typeof value === 'string' ? [[channel, value]] : []
  }))
}

export async function sealVerifiedContact(tx: SqlExecutor, scope: VerifiedContactScope, channel: VerificationChannel, value: string,
  keys?: ContactKeys, keyOptions?: { readonly create: false }): Promise<v.infer<typeof ciphertext>> {
  if (!keys) throw new WfError('encryption.key_unavailable', 'The verified contact encryption key is unavailable')
  const { key, version } = await keys.current(tx, scope.tenantId, keyOptions)
  try {
    const encrypted = encryptVerifiedRespondentContact(key, { ...scope, channel, version }, value)
    return { keyVersion: version, ciphertext: Buffer.from(encrypted).toString('base64url') }
  } finally { key.fill(0) }
}

export async function openVerifiedContact(tx: SqlExecutor, scope: VerifiedContactScope, channel: VerificationChannel,
  stored: StoredVerifiedContacts[VerificationChannel], keys?: Pick<ContactKeys, 'forVersion'>) {
  if (stored === undefined || typeof stored === 'string') return stored
  if (!keys) throw new WfError('encryption.key_unavailable', 'The verified contact encryption key is unavailable')
  const { key } = await keys.forVersion(tx, scope.tenantId, stored.keyVersion)
  try { return decryptVerifiedRespondentContact(key, { ...scope, channel, version: stored.keyVersion }, Buffer.from(stored.ciphertext, 'base64url')) }
  finally { key.fill(0) }
}

export async function openVerifiedContacts(tx: SqlExecutor, scope: VerifiedContactScope, contacts: StoredVerifiedContacts,
  keys?: Pick<ContactKeys, 'forVersion'>): Promise<RespondentVerified> {
  const result: Partial<Record<VerificationChannel, string>> = {}
  for (const channel of channels) {
    const value = await openVerifiedContact(tx, scope, channel, contacts[channel], keys)
    if (value !== undefined) result[channel] = value
  }
  return result
}

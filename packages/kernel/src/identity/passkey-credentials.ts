import { v } from '@oxog/vld'
import type { SqlExecutor } from '../db/pools.js'
import { WfError } from '../errors.js'
import { newId } from '../ids.js'
import { writeIdentityAudit } from './audit.js'

const counter = v.number().int().min(0).max(4_294_967_295)
const credentialId = v.string().regex(/^[A-Za-z0-9_-]{1,1368}$/u)
const rpId = v.string().min(1).max(253)
const keyId = v.string().regex(/^pky_[0-9A-HJKMNP-TV-Z]{26}$/u)
const ownerScope = v.strictObject({ userId: v.string().regex(/^usr_[0-9A-HJKMNP-TV-Z]{26}$/u), rpId })
const label = v.string().trim().min(1).max(80).refine(value => !value.includes('\0'), 'Expected a passkey label.')
const summary = v.strictObject({ id: keyId, label, createdAt: v.date(), lastUsedAt: v.date().nullable() })
const authenticationScope = v.strictObject({ rpId, credentialId })
const material = v.strictObject({
  ...authenticationScope.shape, counter,
  publicKey: v.instanceof(Uint8Array).refine(key => key.length > 0 && key.length <= 8192, 'Expected WebAuthn public key bytes.'),
})
const registration = material.extend({ userId: ownerScope.shape.userId, label })
const stored = material.extend({ id: keyId, userId: ownerScope.shape.userId })
type OwnerScope = v.infer<typeof ownerScope>
type AuthenticationScope = v.infer<typeof authenticationScope>
type Credential = v.infer<typeof stored>
const summaryColumns = 'id, label, created_at AS "createdAt", last_used_at AS "lastUsedAt"'

export async function registerPasskeyCredential(tx: SqlExecutor, input: v.infer<typeof registration>) {
  const { userId, rpId, credentialId, publicKey, counter, label } = registration.parse(input)
  const [record] = await tx.query(`
    INSERT INTO core.passkey_credentials (id, user_id, rp_id, credential_id, public_key, counter, label)
    VALUES ($1,$2,$3,$4,$5::bytea,$6,$7)
    ON CONFLICT (rp_id, credential_id) DO NOTHING RETURNING ${summaryColumns}
  `, [newId('pky'), userId, rpId, credentialId, publicKey, counter, label])
  if (!record) throw new WfError('conflict.passkey_registered', 'This passkey has already been registered')
  const entry = summary.parse(record)
  await writeIdentityAudit(tx, { actorUserId: userId, subject: { type: 'passkey', id: entry.id }, action: 'auth.passkey.registered', data: {} })
  return entry
}

export async function listPasskeyCredentials(tx: SqlExecutor, input: OwnerScope) {
  const { userId, rpId } = ownerScope.parse(input)
  const records = await tx.query(`
    SELECT ${summaryColumns} FROM core.passkey_credentials
    WHERE user_id = $1 AND rp_id = $2 AND revoked_at IS NULL
    ORDER BY created_at, id
  `, [userId, rpId])
  return records.map(record => summary.parse(record))
}

export async function listPasskeyAuthenticatorIds(tx: SqlExecutor, input: OwnerScope) {
  const { userId, rpId } = ownerScope.parse(input)
  const records = await tx.query(`
    SELECT credential_id FROM core.passkey_credentials
    WHERE user_id = $1 AND rp_id = $2 AND revoked_at IS NULL
    ORDER BY created_at, id
  `, [userId, rpId])
  return records.map(record => credentialId.parse(record.credential_id))
}

export async function findPasskeyCredential(tx: SqlExecutor, input: AuthenticationScope, registeredBefore?: Date): Promise<Credential | null> {
  const { rpId, credentialId } = authenticationScope.parse(input)
  const [record] = await tx.query(`
    SELECT p.id, p.user_id AS "userId", p.rp_id AS "rpId", p.credential_id AS "credentialId",
      p.public_key AS "publicKey", p.counter::float8 AS counter
    FROM core.passkey_credentials p JOIN core.users u ON u.id = p.user_id AND u.status = 'active'
    WHERE p.rp_id = $1 AND p.credential_id = $2 AND p.revoked_at IS NULL
      AND ($3::timestamptz IS NULL OR p.created_at <= $3)
  `, [rpId, credentialId, registeredBefore ?? null])
  return record ? stored.parse(record) : null
}

export async function recordPasskeyUse(tx: SqlExecutor, credential: Credential, nextCounter: number): Promise<boolean> {
  const next = counter.parse(nextCounter)
  if (next <= credential.counter && (next !== 0 || credential.counter !== 0)) return false
  const [updated] = await tx.query(`
    UPDATE core.passkey_credentials SET counter = $5, last_used_at = statement_timestamp()
    WHERE id = $1 AND user_id = $2 AND rp_id = $3 AND counter = $4 AND revoked_at IS NULL
    RETURNING id
  `, [credential.id, credential.userId, credential.rpId, credential.counter, next])
  return updated !== undefined
}

export async function revokePasskeyCredential(tx: SqlExecutor, input: OwnerScope & { readonly id: string }): Promise<boolean> {
  const { userId, rpId, id } = ownerScope.extend({ id: keyId }).parse(input)
  const [revoked] = await tx.query(`
    UPDATE core.passkey_credentials SET revoked_at = statement_timestamp()
    WHERE id = $1 AND user_id = $2 AND rp_id = $3 AND revoked_at IS NULL RETURNING id
  `, [id, userId, rpId])
  if (!revoked) return false
  await writeIdentityAudit(tx, { actorUserId: userId, subject: { type: 'passkey', id }, action: 'auth.passkey.revoked', data: {} })
  return true
}

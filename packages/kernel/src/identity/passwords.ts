import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto'
import { v } from '@oxog/vld'
import type { PasswordVerifier } from '@wrongform/plugin-sdk'
import type { DatabasePools, SqlExecutor } from '../db/pools.js'
import { WfError } from '../errors.js'
import { isCommonPassword, normalizePasswordForComparison as normalize } from './common-passwords.js'

const passwordSchema = v.string().min(1).max(1_024)
export const minimumLocalPasswordLength = 8
export const newLocalPasswordSchema = v.string().min(minimumLocalPasswordLength).max(1_024)
  .refine(password => [...password].length >= minimumLocalPasswordLength, 'The password must have at least eight characters')
export const passwordCredentialsSchema = v.strictObject({
  email: v.string().trim().toLowerCase().max(254).email(),
  password: passwordSchema,
})
export const changePasswordSchema = v.strictObject({
  currentPassword: passwordSchema, newPassword: passwordSchema, revokeOtherSessions: v.boolean().exactOptional(),
})
export const createPasswordSchema = changePasswordSchema.omit({ currentPassword: true })
export const accountPasswordStatusSchema = v.strictObject({
  available: v.boolean(), minLength: v.number().int().min(minimumLocalPasswordLength).max(1_024), canCreate: v.literal(true).exactOptional(),
})
const policyRow = v.strictObject({ minLength: accountPasswordStatusSchema.shape.minLength, requiresBreachList: v.boolean() })
const passwordWriteRow = policyRow.extend({ changed: v.boolean() })
const passwordHash = /^scrypt\$(v[12])\$([A-Za-z0-9_-]{21}[AQgw])\$([A-Za-z0-9_-]{42}[AEIMQUYcgkosw048])$/u
const parameters = Object.freeze({ N: 32_768, r: 8, maxmem: 64 * 1024 ** 2 })

function deriveKey(password: string, salt: Uint8Array, parallelism: 1 | 2 | 3): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    scrypt(password, salt, 32, { ...parameters, p: parallelism }, (error, key) => {
      if (error) reject(error)
      else resolve(key)
    })
  })
}

export async function hashPassword(password: string): Promise<string> {
  if (!passwordSchema.safeParse(password).success) throw new WfError('validation.password', 'Invalid password length')
  const salt = randomBytes(16)
  const key = await deriveKey(password, salt, 3)
  return `scrypt$v2$${salt.toString('base64url')}$${key.toString('base64url')}`
}

export async function verifyPasswordHash(password: string, encoded: string | null): Promise<boolean> {
  if (!passwordSchema.safeParse(password).success) return false
  const match = encoded === null ? null : passwordHash.exec(encoded)
  const [, version, encodedSalt, encodedKey] = match ?? []
  const salt = encodedSalt ? Buffer.from(encodedSalt, 'base64url') : Buffer.alloc(16)
  const expected = encodedKey ? Buffer.from(encodedKey, 'base64url') : Buffer.alloc(32)
  const actual = await deriveKey(password, salt, version === 'v1' ? 1 : 3)
  if (version === 'v1') await deriveKey(password, salt, 2)
  const equal = timingSafeEqual(actual, expected)
  return match !== null && equal
}

const accountPasswordPolicy = `
    SELECT GREATEST($2::int, max((t.security_policy #>> '{passwordPolicy,minLength}')::int)) AS "minLength",
      COALESCE(bool_or((t.security_policy #>> '{passwordPolicy,disallowBreached}')::boolean), false) AS "requiresBreachList"
    FROM core.memberships m JOIN core.tenants t ON t.id = m.tenant_id AND t.status = 'active'
    WHERE m.user_id = $1 AND m.status = 'active'
`

export async function readAccountPasswordPolicy(sql: SqlExecutor, userId: string) {
  const [policy] = await sql.query(accountPasswordPolicy, [userId, minimumLocalPasswordLength])
  return policyRow.parse(policy)
}

export function assertPasswordAllowed(password: string, email: string): void {
  const candidate = normalize(password)
  const localPart = email.slice(0, email.lastIndexOf('@'))
  if (['WrongForm', 'Wrong Form', email, localPart].some(word => normalize(word) === candidate)) {
    throw new WfError('validation.password_context', 'Choose a password different from the application name and your sign-in address')
  }
  if (isCommonPassword(password)) throw new WfError('validation.password_common', 'Choose a password that is not commonly used')
}

// The caller authenticates the operation and locks the active account before writing.
export async function writeLocalPassword(sql: SqlExecutor, { userId, password, email, replaces }: {
  readonly userId: string; readonly password: string; readonly email: string; readonly replaces: 'existing' | 'none'
}): Promise<void> {
  assertPasswordAllowed(password, email)
  const hash = await hashPassword(password)
  const length = [...password].length
  const [row] = await sql.query(`
    WITH policy AS MATERIALIZED (${accountPasswordPolicy}), changed AS (
      UPDATE core.users u SET password_hash = $3 FROM policy
      WHERE u.id = $1 AND u.status = 'active' AND (u.password_hash IS NOT NULL) = $5::boolean
        AND NOT policy."requiresBreachList" AND $4::int >= policy."minLength"
      RETURNING u.id
    )
    SELECT policy.*, EXISTS (SELECT 1 FROM changed) AS changed FROM policy
  `, [userId, minimumLocalPasswordLength, hash, length, replaces === 'existing'])
  const { minLength, requiresBreachList, changed } = passwordWriteRow.parse(row)
  if (requiresBreachList) throw new WfError('validation.password_policy_unavailable', 'The required local password list is unavailable')
  if (length < minLength) throw new WfError('validation.password_too_short', 'The new password is shorter than the required minimum')
  if (!changed) throw new WfError('auth.unauthenticated', 'Authentication is required')
}

export function createPasswordVerifier(db: Pick<DatabasePools, 'withPlatform'>): PasswordVerifier {
  return {
    async verify(credentials) {
      const input = passwordCredentialsSchema.safeParse(credentials)
      if (!input.success) return null
      const { email, password } = input.data
      const row = await db.withPlatform('identity', async sql => {
        const [record] = await sql.query(`
          SELECT id, password_hash FROM core.users WHERE email OPERATOR(core.=) $1::core.citext AND status = 'active'
        `, [email])
        return record
      })
      const stored = typeof row?.password_hash === 'string' ? row.password_hash : null
      const matches = await verifyPasswordHash(password, stored)
      if (!matches || stored === null || typeof row?.id !== 'string') return null
      const { id } = row
      if (!stored.startsWith('scrypt$v1$')) return id
      const upgraded = await hashPassword(password)
      const current = await db.withPlatform('identity', async sql => {
        const [updated] = await sql.query(`
          UPDATE core.users SET password_hash = $3 WHERE id = $1 AND status = 'active' AND password_hash = $2
          RETURNING password_hash
        `, [id, stored, upgraded])
        if (updated) return updated.password_hash
        const [latest] = await sql.query("SELECT password_hash FROM core.users WHERE id = $1 AND status = 'active'", [id])
        return latest?.password_hash
      })
      if (current === upgraded) return id
      const currentMatches = await verifyPasswordHash(password, typeof current === 'string' ? current : null)
      return currentMatches ? id : null
    },
  }
}

import { createHash, randomBytes } from 'node:crypto'
import { v } from '@oxog/vld'
import type { TotpProvider, TotpSessionProof } from '@wrongform/plugin-sdk'
import type { DatabasePools, SqlExecutor } from '../db/pools.js'
import { activeFederatedSessionScope, unscopedLoginMethod } from './federated-session-scope.js'
import { WfError } from '../errors.js'
import { newId } from '../ids.js'
import type { SecretKeyRing } from '../security/secrets.js'
import { writeIdentityAudit } from './audit.js'
import type { MfaStage } from './audit.js'
import { revokeAccountSessions } from './own-sessions.js'
import { managementSessionDeadline, managementSessionExpiry, maximumManagementSessionHours } from './session-expiry.js'
import { createSessionTokens } from './session-tokens.js'
import { sessionTtlSchema } from './sessions.js'
import { encodeBase32, matchTotpCounter } from './totp-code.js'

const setupTtlMs = 10 * 60_000
const seedSchema = v.strictObject({ ciphertext: v.string(), keyVersion: v.number().int().positive() })
const pendingFactor = v.strictObject({
  state: v.literal('pending'), seed: seedSchema, sessionId: v.string(), expiresAt: v.number().int(),
})
const activeFactor = v.strictObject({
  state: v.literal('active'), seed: seedSchema, lastCounter: v.number().int().min(0),
  recovery: v.array<string>(v.string().regex(/^[a-f0-9]{64}$/u)).max(10),
})
type Factor = v.infer<typeof pendingFactor> | v.infer<typeof activeFactor>
const factorSchema: v.Schema<Factor, unknown, unknown> = v.union([pendingFactor, activeFactor])
const candidateSchema = v.strictObject({ id: v.string(), user_id: v.string() })
const userSchema = v.strictObject({ email: v.string(), is_platform_admin: v.boolean() })
const sessionSchema = v.strictObject({ expires_at: v.date(), mfa_verified_at: v.date().nullable() })
const clockSchema = v.strictObject({ now: v.date() })

interface LockedSession {
  readonly id: string
  readonly userId: string
  readonly email: string
  readonly expiresAt: number
  readonly now: number
  readonly mfaVerified: boolean
  readonly isPlatformAdmin: boolean
}

export function totpSeedAddress(userId: string) {
  return { tenantId: null, owner: 'auth-totp', name: `seed:${userId}` } as const
}

function requireSession(): never {
  throw new WfError('auth.unauthenticated', 'Authentication is required')
}

function hashRecovery(code: string): string {
  return createHash('sha256').update(code).digest('hex')
}

async function readFactor(sql: SqlExecutor, userId: string): Promise<Factor | undefined> {
  const [stored] = await sql.query(`
    SELECT data FROM core.auth_identities WHERE user_id = $1 AND provider = 'totp' AND subject = $1
  `, [userId])
  if (!stored) return
  const factor = factorSchema.safeParse(stored.data)
  if (!factor.success) throw new WfError('db.invalid_totp', 'Invalid TOTP identity record')
  return factor.data
}

async function writeFactor(sql: SqlExecutor, userId: string, data: Factor): Promise<void> {
  const [written] = await sql.query(`
    INSERT INTO core.auth_identities (id, user_id, provider, subject, data)
    VALUES ($1, $2, 'totp', $2, $3::jsonb)
    ON CONFLICT (provider, subject) DO UPDATE SET data = EXCLUDED.data
    WHERE auth_identities.user_id = EXCLUDED.user_id
    RETURNING id
  `, [newId('aid'), userId, data])
  if (!written) throw new WfError('db.invalid_totp', 'Invalid TOTP identity owner')
}

function decryptSeed(secretKeys: SecretKeyRing, userId: string, seed: Factor['seed']): Buffer {
  return Buffer.from(secretKeys.decrypt(totpSeedAddress(userId), Buffer.from(seed.ciphertext, 'base64url'), seed.keyVersion), 'base64url')
}

export async function hasRecoveryTotp(sql: SqlExecutor, userId: string): Promise<boolean> {
  return (await readFactor(sql, userId))?.state === 'active'
}

async function consumeTotpCode(sql: SqlExecutor, secretKeys: SecretKeyRing, userId: string,
  active: v.infer<typeof activeFactor>, code: string, now: number): Promise<boolean> {
  const counter = matchTotpCounter(decryptSeed(secretKeys, userId, active.seed), code, now, active.lastCounter)
  if (counter === undefined) return false
  await writeFactor(sql, userId, { ...active, lastCounter: counter })
  return true
}

// Recovery has already locked this account in the transaction that consumes the proof.
export async function verifyRecoveryTotp(sql: SqlExecutor, secretKeys: SecretKeyRing, userId: string, code: string): Promise<boolean> {
  const active = await readFactor(sql, userId)
  if (active?.state !== 'active') return false
  const [clock] = await sql.query('SELECT clock_timestamp() AS now')
  return consumeTotpCode(sql, secretKeys, userId, active, code, clockSchema.parse(clock).now.getTime())
}

export interface IdentityTotpOptions {
  readonly masterKey: Uint8Array
  readonly secretKeys: SecretKeyRing
  readonly sessionTtlHours?: number
  readonly mfaRequiredForPlatformAdmins?: boolean
}

export function createIdentityTotp(db: Pick<DatabasePools, 'withPlatform'>, {
  masterKey, secretKeys, sessionTtlHours = 12, mfaRequiredForPlatformAdmins = true,
}: IdentityTotpOptions): TotpProvider {
  if (!sessionTtlSchema.safeParse(sessionTtlHours).success) throw new WfError('validation.session_config', 'Invalid management session configuration')
  const tokens = createSessionTokens(masterKey)
  const sessionIdleHours = Math.min(sessionTtlHours, maximumManagementSessionHours)

  function withSession<Result>(proof: TotpSessionProof, challengeId: string | undefined,
    run: (sql: SqlExecutor, session: LockedSession) => Promise<Result>): Promise<Result> {
    if (!tokens.valid(proof.token)) requireSession()
    if (!tokens.matchesCsrf(proof.token, proof.csrfToken)) throw new WfError('auth.csrf_invalid', 'The CSRF token is missing or invalid')
    const digest = tokens.digest(proof.token)
    return db.withPlatform('identity', async sql => {
      const [row] = await sql.query('SELECT id, user_id FROM core.sessions WHERE token_hash = $1 AND revoked_at IS NULL', [digest])
      const candidate = candidateSchema.safeParse(row)
      if (!candidate.success || (challengeId !== undefined && candidate.data.id !== challengeId)) requireSession()
      const { id, user_id: userId } = candidate.data
      // Factor changes take the account lock before locking or revoking its sessions.
      const [user] = await sql.query(`SELECT email::text, is_platform_admin FROM core.users WHERE id = $1 AND status = 'active' FOR UPDATE`, [userId])
      const account = userSchema.safeParse(user)
      if (!account.success) requireSession()
      const [locked] = await sql.query(`
        SELECT ${managementSessionExpiry} AS expires_at, mfa_verified_at FROM core.sessions s
        WHERE id = $1 AND user_id = $2 AND token_hash = $3 AND revoked_at IS NULL
          AND (${unscopedLoginMethod} OR $4::boolean AND ${activeFederatedSessionScope}) FOR UPDATE
      `, [id, userId, digest, challengeId !== undefined && !account.data.is_platform_admin])
      const session = sessionSchema.safeParse(locked)
      if (!session.success) requireSession()
      const [clock] = await sql.query('SELECT clock_timestamp() AS now')
      const now = clockSchema.parse(clock).now.getTime()
      const expiresAt = session.data.expires_at.getTime()
      if (expiresAt <= now) requireSession()
      return run(sql, {
        id, userId, email: account.data.email, expiresAt, now,
        mfaVerified: session.data.mfa_verified_at !== null, isPlatformAdmin: account.data.is_platform_admin,
      })
    })
  }

  async function withMfaAttempt<Result>(proof: TotpSessionProof, challengeId: string | undefined, stage: MfaStage,
    run: (sql: SqlExecutor, session: LockedSession) => Promise<Result | null>): Promise<Result> {
    const result = await withSession(proof, challengeId, async (sql, session) => {
      const accepted = await run(sql, session)
      if (accepted === null) {
        await writeIdentityAudit(sql, {
          actorUserId: session.userId, subject: { type: 'session', id: session.id },
          action: 'auth.mfa.failed', data: { stage },
        })
      }
      return accepted
    })
    if (result === null) throw new WfError('auth.invalid_mfa', 'Invalid or already used verification code')
    return result
  }

  function decrypt(userId: string, seed: Factor['seed']): Buffer {
    return decryptSeed(secretKeys, userId, seed)
  }

  async function rotate(sql: SqlExecutor, session: LockedSession, method: 'totp' | 'recovery-code'): Promise<TotpSessionProof> {
    const token = tokens.create()
    const [updated] = await sql.query(`
      UPDATE core.sessions s SET token_hash = $3, mfa_verified_at = statement_timestamp(), mfa_method = $5,
        expires_at = LEAST(statement_timestamp() + $4::double precision * interval '1 hour', ${managementSessionDeadline})
      WHERE id = $1 AND user_id = $2 AND revoked_at IS NULL AND ${managementSessionExpiry} > statement_timestamp()
      RETURNING id
    `, [session.id, session.userId, tokens.digest(token), sessionIdleHours, method])
    if (!updated) requireSession()
    return { token, csrfToken: tokens.csrf(token) }
  }

  return {
    async setup(proof) {
      return withSession(proof, undefined, async (sql, session) => {
        const current = await readFactor(sql, session.userId)
        if (current?.state === 'active') throw new WfError('conflict.totp_enrolled', 'TOTP is already enrolled')
        let seed: Buffer
        let expiresAt: number
        if (current?.state === 'pending' && current.sessionId === session.id && current.expiresAt > session.now) {
          seed = decrypt(session.userId, current.seed)
          expiresAt = current.expiresAt
        } else {
          seed = randomBytes(20)
          expiresAt = Math.min(session.expiresAt, session.now + setupTtlMs)
          const encrypted = secretKeys.encrypt(totpSeedAddress(session.userId), seed.toString('base64url'))
          await writeFactor(sql, session.userId, {
            state: 'pending', sessionId: session.id, expiresAt,
            seed: { ciphertext: Buffer.from(encrypted.ciphertext).toString('base64url'), keyVersion: encrypted.keyVersion },
          })
          await writeIdentityAudit(sql, {
            actorUserId: session.userId, subject: { type: 'session', id: session.id },
            action: 'auth.mfa.enrollment_started', data: { method: 'totp' },
          })
        }
        const secret = encodeBase32(seed)
        const uri = `otpauth://totp/WrongForm:${encodeURIComponent(session.email)}?secret=${secret}&issuer=WrongForm&algorithm=SHA1&digits=6&period=30`
        return { secret, uri, expiresAt: new Date(expiresAt).toISOString() }
      })
    },
    async confirm(proof, code) {
      return withMfaAttempt(proof, undefined, 'enrollment', async (sql, session) => {
        const pending = await readFactor(sql, session.userId)
        if (pending?.state !== 'pending' || pending.sessionId !== session.id || pending.expiresAt <= session.now) return null
        const counter = matchTotpCounter(decrypt(session.userId, pending.seed), code, session.now, -1)
        if (counter === undefined) return null
        const recoveryCodes = Array.from({ length: 10 }, () => randomBytes(16).toString('base64url'))
        await writeFactor(sql, session.userId, { state: 'active', seed: pending.seed, lastCounter: counter, recovery: recoveryCodes.map(hashRecovery) })
        const count = await revokeAccountSessions(sql, session.userId, session.id)
        const rotated = await rotate(sql, session, 'totp')
        await writeIdentityAudit(sql, {
          actorUserId: session.userId, subject: { type: 'session', id: session.id }, action: 'auth.mfa.enrolled', data: { method: 'totp' },
        })
        if (count > 0) {
          await writeIdentityAudit(sql, {
            actorUserId: session.userId, subject: { type: 'user', id: session.userId },
            action: 'auth.sessions.revoked', data: { reason: 'mfa-enrollment', count },
          })
        }
        return { ...rotated, recoveryCodes }
      })
    },
    async verify(proof, challengeId, response) {
      return withMfaAttempt(proof, challengeId, 'verification', async (sql, session) => {
        const active = await readFactor(sql, session.userId)
        if (active?.state !== 'active' || session.mfaVerified) return null
        const method = /^\d{6}$/u.test(response) ? 'totp' : 'recovery-code'
        if (method === 'totp') {
          if (!await consumeTotpCode(sql, secretKeys, session.userId, active, response, session.now)) return null
        } else {
          const digest = hashRecovery(response)
          if (!active.recovery.includes(digest)) return null
          await writeFactor(sql, session.userId, { ...active, recovery: active.recovery.filter(code => code !== digest) })
        }
        const rotated = await rotate(sql, session, method)
        await writeIdentityAudit(sql, {
          actorUserId: session.userId, subject: { type: 'session', id: session.id }, action: 'auth.mfa.verified', data: { method },
        })
        return rotated
      })
    },
    async remove(proof, code) {
      await withMfaAttempt(proof, undefined, 'removal', async (sql, session) => {
        if (!session.mfaVerified) requireSession()
        if (mfaRequiredForPlatformAdmins && session.isPlatformAdmin) {
          throw new WfError('auth.forbidden', 'Platform administrators must keep a second factor')
        }
        const active = await readFactor(sql, session.userId)
        if (active?.state !== 'active' ||
          matchTotpCounter(decrypt(session.userId, active.seed), code, session.now, active.lastCounter) === undefined) return null
        await sql.query(`DELETE FROM core.auth_identities WHERE user_id = $1 AND provider = 'totp' AND subject = $1`, [session.userId])
        const revokedSessions = await revokeAccountSessions(sql, session.userId, null)
        await writeIdentityAudit(sql, {
          actorUserId: session.userId, subject: { type: 'session', id: session.id },
          action: 'auth.mfa.removed', data: { method: 'totp', revokedSessions },
        })
        return true
      })
    },
  }
}

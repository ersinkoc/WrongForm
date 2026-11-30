import { createHash, createHmac, createSecretKey, hkdfSync, randomBytes } from 'node:crypto'
import { v } from '@oxog/vld'
import type { DatabasePools } from '../db/pools.js'
import { WfError } from '../errors.js'
import { newId } from '../ids.js'

const tokenSchema = v.string().regex(/^[A-Za-z0-9_-]{42}[AEIMQUYcgkosw048]$/u)
const ttlSchema = v.number().int().positive().max(Number.MAX_SAFE_INTEGER)
const sessionRow = v.strictObject({
  id: v.string(), user_id: v.string(), active_tenant_id: v.string().nullable(),
  mfa_verified_at: v.date().nullable(), expires_at: v.date(),
  locale: v.string(), mfa_required: v.boolean(), is_platform_admin: v.boolean(),
})

export interface AdminSession {
  readonly id: string
  readonly userId: string
  readonly tenantId: string | null
  readonly mfaVerifiedAt: Date | null
  readonly mfaPending: boolean
  readonly isPlatformAdmin: boolean
  readonly locale: string
  readonly expiresAt: Date
  readonly csrfToken: string
}

export interface IssuedAdminSession extends AdminSession {
  readonly token: string
}

interface SessionIssueOptions {
  readonly mfaSatisfied: boolean
  readonly ip?: string | null
  readonly userAgent?: string | null
}

export interface IdentitySessions {
  issue(userId: string, options: SessionIssueOptions): Promise<IssuedAdminSession>
  verify(token: string): Promise<AdminSession | null>
  revoke(token: string): Promise<boolean>
}

export interface IdentitySessionOptions {
  readonly masterKey: Uint8Array
  readonly sessionTtlHours?: number
  readonly mfaRequiredForPlatformAdmins?: boolean
}

const resultColumns = `s.id, s.user_id, s.active_tenant_id, s.mfa_verified_at, s.expires_at,
                       u.locale, u.is_platform_admin, u.mfa_required`
const hasTotp = `EXISTS (SELECT 1 FROM core.auth_identities a WHERE a.user_id = u.id AND a.provider = 'totp')`

function digest(token: string): string {
  return createHash('sha256').update(token).digest('hex')
}

function readSession(row: unknown, csrfToken: string): AdminSession {
  const parsed = sessionRow.safeParse(row)
  if (!parsed.success) throw new WfError('db.invalid_session', 'Invalid management session returned from the database')
  const session = parsed.data
  return {
    id: session.id, userId: session.user_id, tenantId: session.active_tenant_id, locale: session.locale,
    mfaVerifiedAt: session.mfa_verified_at, mfaPending: session.mfa_required && session.mfa_verified_at === null,
    isPlatformAdmin: session.is_platform_admin, expiresAt: session.expires_at, csrfToken,
  }
}

export function createIdentitySessions(database: Pick<DatabasePools, 'withPlatform'>, {
  masterKey, sessionTtlHours = 12, mfaRequiredForPlatformAdmins = true,
}: IdentitySessionOptions): IdentitySessions {
  if (masterKey.byteLength !== 32 || !ttlSchema.safeParse(sessionTtlHours).success) {
    throw new WfError('validation.session_config', 'Invalid management session configuration')
  }
  const csrfKey = createSecretKey(Buffer.from(hkdfSync('sha256', masterKey, '', 'wrongform/session-csrf/v1', 32)))
  const csrf = (token: string) => createHmac('sha256', csrfKey).update(token).digest('base64url')

  return {
    async issue(userId, { mfaSatisfied, ip = null, userAgent = null }) {
      const token = randomBytes(32).toString('base64url')
      return database.withPlatform('identity', async sql => {
        const [row] = await sql.query(`
          WITH subject AS MATERIALIZED (
            SELECT u.id, u.locale, u.is_platform_admin, (($7::boolean AND u.is_platform_admin) OR ${hasTotp}) AS mfa_required
            FROM core.users u WHERE u.id = $2 AND u.status = 'active'
          ), issued AS (
            INSERT INTO core.sessions (id, user_id, token_hash, mfa_verified_at, ip, user_agent, expires_at)
            SELECT $1, id, $3, CASE WHEN $4::boolean THEN statement_timestamp() END, $5::inet, $6,
                   statement_timestamp() + $8::double precision * interval '1 hour'
            FROM subject
            RETURNING id, user_id, active_tenant_id, mfa_verified_at, expires_at
          )
          SELECT ${resultColumns} FROM issued s JOIN subject u ON u.id = s.user_id
        `, [newId('ses'), userId, digest(token), mfaSatisfied, ip, userAgent, mfaRequiredForPlatformAdmins, sessionTtlHours])
        if (!row) throw new WfError('auth.unauthenticated', 'Authentication is required')
        return { ...readSession(row, csrf(token)), token }
      })
    },
    async verify(token) {
      if (!tokenSchema.safeParse(token).success) return null
      return database.withPlatform('identity', async sql => {
        const [locked] = await sql.query(`
          SELECT id FROM core.sessions WHERE token_hash = $1 AND revoked_at IS NULL FOR UPDATE
        `, [digest(token)])
        if (!locked) return null
        if (typeof locked.id !== 'string') throw new WfError('db.invalid_session', 'Invalid management session returned from the database')
        // Read the clock and user state in a new statement after any lock wait.
        const [row] = await sql.query(`
          WITH db_time AS MATERIALIZED (SELECT statement_timestamp() AS at), subject AS MATERIALIZED (
            SELECT u.id, u.locale, u.is_platform_admin, (($3::boolean AND u.is_platform_admin) OR ${hasTotp}) AS mfa_required
            FROM core.users u JOIN core.sessions current_session ON current_session.user_id = u.id
            WHERE current_session.id = $1 AND u.status = 'active'
          )
          UPDATE core.sessions s
          SET expires_at = CASE
            WHEN s.mfa_verified_at IS NULL AND u.mfa_required THEN s.expires_at
            ELSE db_time.at + $2::double precision * interval '1 hour'
          END
          FROM subject u, db_time
          WHERE s.id = $1 AND s.user_id = u.id AND s.expires_at > db_time.at AND s.revoked_at IS NULL
          RETURNING ${resultColumns}
        `, [locked.id, sessionTtlHours, mfaRequiredForPlatformAdmins])
        return row ? readSession(row, csrf(token)) : null
      })
    },
    async revoke(token) {
      if (!tokenSchema.safeParse(token).success) return false
      return database.withPlatform('identity', async sql => {
        const [row] = await sql.query(`
          UPDATE core.sessions SET revoked_at = clock_timestamp()
          WHERE token_hash = $1 AND revoked_at IS NULL RETURNING id
        `, [digest(token)])
        return row !== undefined
      })
    },
  }
}

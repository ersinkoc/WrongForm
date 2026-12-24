import { v } from '@oxog/vld'
import type { MagicLinkSession } from '@wrongform/plugin-sdk'
import type { DatabasePools, SqlExecutor } from '../db/pools.js'
import { WfError } from '../errors.js'
import { newId } from '../ids.js'
import { readAccountProfile } from './account-profile.js'
import type { AccountProfile } from './account-profile.js'
import { writeIdentityAudit } from './audit.js'
import type { LoginMethod } from './audit.js'
import { createSessionTokens } from './session-tokens.js'
import { lockInstallationSecurity, requireRecentPlatformAdministrator, revokeInstallationSessions } from './installation-sessions.js'
import { resetAccountFactors } from './factor-reset.js'
import type { factorResetResultSchema, factorResetSchema } from './factor-reset.js'
import type { installationSessionTarget, revokedSessionsSchema } from './installation-sessions.js'
import { activeFederatedSessionScope, isFederatedLogin, unscopedLoginMethod } from './federated-session-scope.js'
import type { FederatedLoginMethod } from './federated-session-scope.js'
import { accountSessionId, ownSessionRow, ownSessionScope, ownSessionsPageInput, reauthenticationProofSchema, requireRecentAccountAuthentication, revokeAccountSessions,
  revokeActiveOwnSessions } from './own-sessions.js'
import type { ReauthenticationProof } from './own-sessions.js'
import { accountPasswordStatusSchema, changePasswordSchema, createPasswordSchema, readAccountPasswordPolicy, verifyPasswordHash, writeLocalPassword } from './passwords.js'
import { hasActiveTotp } from './session-policy.js'
import { managementSessionDeadline, managementSessionExpiry, maximumManagementSessionHours } from './session-expiry.js'

export const sessionTtlSchema = v.number().int().positive().max(Number.MAX_SAFE_INTEGER)
const verificationMethod = v.enum(['totp', 'passkey', 'recovery-code'])
const sessionRow = v.strictObject({
  id: v.string(), user_id: v.string(), active_tenant_id: v.string().nullable(),
  primary_method: v.enum(['password', 'magic-link', 'passkey', 'oidc', 'saml']).nullable(),
  mfa_verified_at: v.date().nullable(), mfa_method: verificationMethod.nullable(), expires_at: v.date(),
  locale: v.string(), mfa_required: v.boolean(), is_platform_admin: v.boolean(),
})

export interface AdminSession {
  readonly id: string
  readonly userId: string
  readonly tenantId: string | null
  readonly mfaVerifiedAt: Date | null
  readonly mfaMethod: v.infer<typeof verificationMethod> | null
  readonly mfaPending: boolean
  readonly isPlatformAdmin: boolean
  readonly locale: string
  readonly primaryMethod: LoginMethod | null
  readonly expiresAt: Date
  readonly csrfToken: string
}

export interface IssuedAdminSession extends AdminSession {
  readonly token: string
}

interface SessionIssueOptions {
  readonly mfaSatisfied: boolean
  readonly method?: Exclude<LoginMethod, FederatedLoginMethod>
  readonly ip?: string | null
  readonly userAgent?: string | null
}

interface FederatedSessionScope {
  readonly tenantId: string
  readonly providerId: string
  readonly providerRevision: string
}
const federatedProvider = v.strictObject({ providerId: v.string(), providerRevision: v.string() })

type SessionRequestInfo = Pick<SessionIssueOptions, 'ip' | 'userAgent'>
type SessionProof = Pick<IssuedAdminSession, 'token' | 'csrfToken'>

export interface IdentitySessions {
  issue(userId: string, options: SessionIssueOptions): Promise<IssuedAdminSession>
  issueAfterPasskey(tx: SqlExecutor, userId: string, options: SessionRequestInfo): Promise<IssuedAdminSession>
  issueAfterOidc(tx: SqlExecutor, userId: string, scope: FederatedSessionScope, options: SessionRequestInfo): Promise<IssuedAdminSession>
  issueAfterSaml(tx: SqlExecutor, userId: string, scope: FederatedSessionScope, options: SessionRequestInfo): Promise<IssuedAdminSession>
  completePasskeyMfa(tx: SqlExecutor, proof: SessionProof, userId: string, sessionId: string): Promise<SessionProof>
  recordLoginFailure(method: LoginMethod): Promise<void>
  redeemMagicLink(token: string, options: Omit<SessionIssueOptions, 'mfaSatisfied' | 'method'>):
    Promise<(IssuedAdminSession & Pick<MagicLinkSession, 'destination' | 'returnTo'>) | null>
  verify(token: string): Promise<AdminSession | null>
  totpEnrolled(token: string): Promise<boolean | null>
  totpStatus(token: string): Promise<{ readonly enrolled: boolean; readonly removable: boolean } | null>
  profile(userId: string): Promise<AccountProfile | null>
  passwordStatus(token: string): Promise<v.infer<typeof accountPasswordStatusSchema> | null>
  changePassword(proof: SessionProof, input: v.infer<typeof changePasswordSchema>): Promise<void>
  /** Adds the first local password to an account that was created without one. */
  createPassword(proof: SessionProof, input: v.infer<typeof createPasswordSchema>): Promise<void>
  listOwnSessions(token: string, page: v.infer<typeof ownSessionsPageInput>): Promise<readonly v.infer<typeof ownSessionRow>[]>
  revokeOwnSession(proof: SessionProof, id: string): Promise<void>
  revokeOwnSessions(proof: SessionProof): Promise<void>
  revokeInstallationSessions(proof: SessionProof, target: v.infer<typeof installationSessionTarget>): Promise<v.infer<typeof revokedSessionsSchema>>
  resetAccountFactors(proof: SessionProof, input: v.infer<typeof factorResetSchema>, requestId: string): Promise<v.infer<typeof factorResetResultSchema>>
  beginFederatedReauthentication(proof: SessionProof, method: FederatedLoginMethod):
    Promise<{ readonly scope: FederatedSessionScope; readonly proof: ReauthenticationProof }>
  completeFederatedReauthentication(method: FederatedLoginMethod, scope: FederatedSessionScope, proof: ReauthenticationProof,
    subject: string, authenticatedAt: Date, enforceNetwork?: (sql: SqlExecutor) => Promise<void>): Promise<SessionProof | null>
  switchTenant(proof: SessionProof, tenantId: string, enforcePolicy?: (tenantTx: SqlExecutor, session: AdminSession, identityTx: SqlExecutor) => Promise<void>): Promise<void>
  logout(proof: SessionProof): Promise<void>
  revoke(token: string): Promise<boolean>
}

export interface IdentitySessionOptions {
  readonly masterKey: Uint8Array
  readonly sessionTtlHours?: number
  readonly mfaRequiredForPlatformAdmins?: boolean
}

const resultColumns = `s.id, s.user_id, s.active_tenant_id, s.mfa_verified_at, s.mfa_method, s.expires_at, s.primary_method,
                       u.locale, u.is_platform_admin, u.mfa_required`
const factorStatus = v.strictObject({ enrolled: v.boolean() })

function readSession(row: unknown, csrfToken: string): AdminSession {
  const parsed = sessionRow.safeParse(row)
  if (!parsed.success) throw new WfError('db.invalid_session', 'Invalid management session returned from the database')
  const session = parsed.data
  return {
    id: session.id, userId: session.user_id, tenantId: session.active_tenant_id, locale: session.locale,
    primaryMethod: session.primary_method,
    mfaVerifiedAt: session.mfa_verified_at, mfaMethod: session.mfa_method, mfaPending: session.mfa_required && session.mfa_verified_at === null,
    isPlatformAdmin: session.is_platform_admin, expiresAt: session.expires_at, csrfToken,
  }
}

export function createIdentitySessions(database: Pick<DatabasePools, 'withPlatform' | 'withTenant'>, {
  masterKey, sessionTtlHours = 12, mfaRequiredForPlatformAdmins = true,
}: IdentitySessionOptions): IdentitySessions {
  if (!sessionTtlSchema.safeParse(sessionTtlHours).success) {
    throw new WfError('validation.session_config', 'Invalid management session configuration')
  }
  const { create, csrf, digest, valid, matchesCsrf } = createSessionTokens(masterKey)
  const sessionIdleHours = Math.min(sessionTtlHours, maximumManagementSessionHours)

  async function issueInTransaction(sql: SqlExecutor, userId: string, { mfaSatisfied, ip = null, userAgent = null, ...options }: SessionIssueOptions,
    scope?: FederatedSessionScope & { readonly method: FederatedLoginMethod }) {
    const method = scope?.method ?? options.method
    const token = create()
    // TOTP enrollment takes an exclusive account lock before changing the factor and revoking sessions.
    const [account] = await sql.query(`SELECT id FROM core.users WHERE id = $1 AND status = 'active' FOR KEY SHARE`, [userId])
    if (!account) throw new WfError('auth.unauthenticated', 'Authentication is required')
    const [row] = await sql.query(`
      WITH candidate_scope AS (
        SELECT $9::text AS primary_method, $10::text AS active_tenant_id, $2::text AS user_id,
          CASE WHEN $9 = 'oidc' THEN $11::text END AS oidc_provider_id,
          CASE WHEN $9 = 'oidc' THEN $12::bigint END AS oidc_provider_revision,
          CASE WHEN $9 = 'saml' THEN $11::text END AS saml_provider_id,
          CASE WHEN $9 = 'saml' THEN $12::bigint END AS saml_provider_revision
      ), subject AS MATERIALIZED (
        SELECT u.id, u.locale, u.is_platform_admin, (($7::boolean AND u.is_platform_admin) OR ${hasActiveTotp}) AS mfa_required
        FROM core.users u CROSS JOIN candidate_scope s WHERE u.id = $2 AND u.status = 'active'
          AND (${unscopedLoginMethod} OR NOT u.is_platform_admin AND ${activeFederatedSessionScope})
      ), issued AS (
        INSERT INTO core.sessions (id, user_id, token_hash, mfa_verified_at, ip, user_agent, created_at, expires_at, primary_method,
          active_tenant_id, oidc_provider_id, oidc_provider_revision, saml_provider_id, saml_provider_revision)
        SELECT $1, subject.id, $3, CASE WHEN $4::boolean THEN statement_timestamp() END, $5::inet, $6, statement_timestamp(),
               statement_timestamp() + $8::double precision * interval '1 hour', s.primary_method, s.active_tenant_id,
               s.oidc_provider_id, s.oidc_provider_revision, s.saml_provider_id, s.saml_provider_revision
        FROM subject CROSS JOIN candidate_scope s
        RETURNING id, user_id, active_tenant_id, mfa_verified_at, mfa_method, expires_at, primary_method
      )
      SELECT ${resultColumns} FROM issued s JOIN subject u ON u.id = s.user_id
    `, [newId('ses'), userId, digest(token), mfaSatisfied, ip, userAgent, mfaRequiredForPlatformAdmins, sessionIdleHours, method ?? null,
      scope?.tenantId ?? null, scope?.providerId ?? null, scope?.providerRevision ?? null])
    if (!row) throw new WfError('auth.unauthenticated', 'Authentication is required')
    const session = readSession(row, csrf(token))
    if (method) {
      await writeIdentityAudit(sql, {
        actorUserId: session.userId, subject: { type: 'session', id: session.id },
        action: 'auth.login.accepted', data: { method, mfaPending: session.mfaPending },
      })
    }
    return { ...session, token }
  }

  async function verifyInTransaction(sql: SqlExecutor, token: string): Promise<AdminSession | null> {
    const [locked] = await sql.query(`
      SELECT id FROM core.sessions WHERE token_hash = $1 AND revoked_at IS NULL FOR UPDATE
    `, [digest(token)])
    if (!locked) return null
    if (typeof locked.id !== 'string') throw new WfError('db.invalid_session', 'Invalid management session returned from the database')
    // Read the clock and user state in a new statement after any lock wait.
    const [row] = await sql.query(`
      WITH db_time AS MATERIALIZED (SELECT statement_timestamp() AS at), subject AS MATERIALIZED (
        SELECT u.id, u.locale, u.is_platform_admin, (($3::boolean AND u.is_platform_admin) OR ${hasActiveTotp}) AS mfa_required
        FROM core.users u JOIN core.sessions s ON s.user_id = u.id
        WHERE s.id = $1 AND u.status = 'active'
          AND (${unscopedLoginMethod} OR NOT u.is_platform_admin AND ${activeFederatedSessionScope})
      )
      UPDATE core.sessions s
      SET expires_at = CASE
        WHEN s.mfa_verified_at IS NULL AND u.mfa_required THEN ${managementSessionExpiry}
        ELSE LEAST(db_time.at + $2::double precision * interval '1 hour', ${managementSessionDeadline})
      END
      FROM subject u, db_time
      WHERE s.id = $1 AND s.user_id = u.id AND ${managementSessionExpiry} > db_time.at AND s.revoked_at IS NULL
      RETURNING ${resultColumns}
    `, [locked.id, sessionIdleHours, mfaRequiredForPlatformAdmins])
    return row ? readSession(row, csrf(token)) : null
  }

  async function withSessionProof<Result>({ token, csrfToken }: SessionProof,
    run: (sql: SqlExecutor, session: AdminSession) => Promise<Result>, lock?: 'account' | 'installation') {
    if (!valid(token)) throw new WfError('auth.unauthenticated', 'Authentication is required')
    if (!matchesCsrf(token, csrfToken)) throw new WfError('auth.csrf_invalid', 'The CSRF token is missing or invalid')
    return database.withPlatform('identity', async sql => {
      if (lock === 'installation') await lockInstallationSecurity(sql)
      if (lock) {
        const [account] = await sql.query(`
          SELECT u.id FROM core.users u JOIN core.sessions s ON s.user_id = u.id
          WHERE s.token_hash = $1 AND s.revoked_at IS NULL AND u.status = 'active' FOR UPDATE OF u
        `, [digest(token)])
        if (!account) throw new WfError('auth.unauthenticated', 'Authentication is required')
      }
      const session = await verifyInTransaction(sql, token)
      if (!session) throw new WfError('auth.unauthenticated', 'Authentication is required')
      return run(sql, session)
    })
  }

  async function storeAccountPassword(sql: SqlExecutor, { id, userId }: AdminSession, { revokeOtherSessions, ...password }:
    Omit<Parameters<typeof writeLocalPassword>[1], 'userId'> & { readonly revokeOtherSessions: boolean | undefined }) {
    const subject = { type: 'user', id: userId } as const
    await writeLocalPassword(sql, { userId, ...password })
    await writeIdentityAudit(sql, { actorUserId: userId, subject, data: {},
      action: password.replaces === 'existing' ? 'auth.password.changed' : 'auth.password.created' })
    if (!revokeOtherSessions) return
    const count = await revokeAccountSessions(sql, userId, id)
    if (count > 0) await writeIdentityAudit(sql, {
      actorUserId: userId, subject, action: 'auth.sessions.revoked', data: { reason: 'password-change', count },
    })
  }

  function recordLoginFailure(method: LoginMethod) {
    return database.withPlatform('identity', sql => writeIdentityAudit(sql, {
      action: 'auth.login.failed', subject: { type: 'session', id: null }, data: { method },
    }))
  }

  async function totpStatus(token: string) {
    if (!valid(token)) return null
    return database.withPlatform('identity', async sql => {
      const session = await verifyInTransaction(sql, token)
      if (!session || session.mfaPending || isFederatedLogin(session.primaryMethod)) return null
      const [row] = await sql.query(`
        SELECT ${hasActiveTotp} AS enrolled FROM core.users u WHERE u.id = $1 AND u.status = 'active'
      `, [session.userId])
      if (!row) return null
      const { enrolled } = factorStatus.parse(row)
      return { enrolled, removable: enrolled && !(mfaRequiredForPlatformAdmins && session.isPlatformAdmin) }
    })
  }

  return {
    issueAfterPasskey(tx, userId, options) {
      return issueInTransaction(tx, userId, { ...options, mfaSatisfied: false, method: 'passkey' })
    },
    issueAfterOidc(tx, userId, scope, options) {
      return issueInTransaction(tx, userId, { ...options, mfaSatisfied: false }, { ...scope, method: 'oidc' })
    },
    issueAfterSaml(tx, userId, scope, options) {
      return issueInTransaction(tx, userId, { ...options, mfaSatisfied: false }, { ...scope, method: 'saml' })
    },
    async completePasskeyMfa(tx, proof, userId, sessionId) {
      if (!valid(proof.token) || !matchesCsrf(proof.token, proof.csrfToken)) {
        throw new WfError('auth.csrf_invalid', 'The CSRF token is missing or invalid')
      }
      const token = create()
      const [updated] = await tx.query(`
        UPDATE core.sessions s SET token_hash = $4, mfa_verified_at = statement_timestamp(), mfa_method = 'passkey',
          expires_at = LEAST(statement_timestamp() + $5::double precision * interval '1 hour', ${managementSessionDeadline})
        WHERE id = $1 AND user_id = $2 AND token_hash = $3 AND primary_method IN ('password','magic-link')
          AND revoked_at IS NULL AND mfa_verified_at IS NULL AND ${managementSessionExpiry} > statement_timestamp()
        RETURNING id
      `, [sessionId, userId, digest(proof.token), digest(token), sessionIdleHours])
      if (!updated) throw new WfError('auth.invalid_mfa', 'The current session did not accept the second factor')
      await writeIdentityAudit(tx, {
        actorUserId: userId, subject: { type: 'session', id: sessionId }, action: 'auth.mfa.verified', data: { method: 'passkey' },
      })
      return { token, csrfToken: csrf(token) }
    },
    issue(userId, options) {
      return database.withPlatform('identity', sql => issueInTransaction(sql, userId, options))
    },
    recordLoginFailure,
    async redeemMagicLink(token, options) {
      if (!valid(token)) return null
      const hash = digest(token)
      const issued = await database.withPlatform('identity', async sql => {
        const [locked] = await sql.query(`
          SELECT user_id FROM core.magic_login_tokens WHERE token_hash = $1 AND consumed_at IS NULL FOR UPDATE
        `, [hash])
        if (!locked) return null
        // A waiter must check expiry against a new statement timestamp after the lock is granted.
        const [claimed] = await sql.query(`
          UPDATE core.magic_login_tokens SET consumed_at = statement_timestamp()
          WHERE token_hash = $1 AND consumed_at IS NULL AND expires_at > statement_timestamp()
            AND COALESCE(issued_at + interval '10 minutes', expires_at - interval '5 minutes') > statement_timestamp()
          RETURNING user_id, platform_destination, return_to
        `, [hash])
        if (typeof claimed?.user_id !== 'string') return null
        const session = await issueInTransaction(sql, claimed.user_id, { ...options, mfaSatisfied: false, method: 'magic-link' })
        return { ...session, ...(claimed.platform_destination === true && { destination: 'platform' as const }),
          ...(typeof claimed.return_to === 'string' && { returnTo: claimed.return_to }) }
      }).catch((error: unknown) => {
        if (error instanceof WfError && error.code === 'auth.unauthenticated') return null
        throw error
      })
      if (!issued) await recordLoginFailure('magic-link')
      return issued
    },
    async verify(token) {
      if (!valid(token)) return null
      return database.withPlatform('identity', sql => verifyInTransaction(sql, token))
    },
    async totpEnrolled(token) {
      return (await totpStatus(token))?.enrolled ?? null
    },
    totpStatus,
    profile(userId) {
      return database.withPlatform('identity', sql => readAccountProfile(sql, userId))
    },
    async passwordStatus(token) {
      if (!valid(token)) return null
      return database.withPlatform('identity', async sql => {
        const session = await verifyInTransaction(sql, token)
        if (!session || session.mfaPending || isFederatedLogin(session.primaryMethod)) return null
        const [account] = await sql.query('SELECT password_hash IS NOT NULL AS "hasPassword" FROM core.users WHERE id = $1 AND status = \'active\'', [session.userId])
        if (!account) return null
        const { minLength, requiresBreachList } = await readAccountPasswordPolicy(sql, session.userId)
        const hasPassword = account.hasPassword === true
        return { minLength, available: hasPassword && !requiresBreachList, ...(!hasPassword && !requiresBreachList && { canCreate: true as const }) }
      })
    },
    changePassword(proof, input) {
      const { currentPassword, newPassword, revokeOtherSessions } = changePasswordSchema.parse(input)
      return withSessionProof(proof, async (sql, session) => {
        if (session.mfaPending || isFederatedLogin(session.primaryMethod)) throw new WfError('auth.unauthenticated', 'Authentication is required')
        const [account] = await sql.query("SELECT password_hash, email::text AS email FROM core.users WHERE id = $1 AND status = 'active'", [session.userId])
        const passwordHash = typeof account?.password_hash === 'string' ? account.password_hash : null
        if (!await verifyPasswordHash(currentPassword, passwordHash)) {
          throw new WfError('validation.current_password', 'The current password is incorrect')
        }
        if (typeof account?.email !== 'string') throw new WfError('auth.unauthenticated', 'Authentication is required')
        await storeAccountPassword(sql, session, { password: newPassword, email: account.email, replaces: 'existing', revokeOtherSessions })
      }, 'account')
    },
    createPassword(proof, input) {
      const { newPassword, revokeOtherSessions } = createPasswordSchema.parse(input)
      return withSessionProof(proof, async (sql, session) => {
        if (session.mfaPending || isFederatedLogin(session.primaryMethod)) throw new WfError('auth.unauthenticated', 'Authentication is required')
        await requireRecentAccountAuthentication(sql, session.id)
        const [account] = await sql.query(`SELECT password_hash IS NOT NULL AS "hasPassword", email::text AS email
          FROM core.users WHERE id = $1 AND status = 'active'`, [session.userId])
        if (typeof account?.email !== 'string') throw new WfError('auth.unauthenticated', 'Authentication is required')
        if (account.hasPassword !== false) throw new WfError('conflict.password_exists', 'This account already has a password')
        await storeAccountPassword(sql, session, { password: newPassword, email: account.email, replaces: 'none', revokeOtherSessions })
      }, 'account')
    },
    async listOwnSessions(token, page) {
      if (!valid(token)) throw new WfError('auth.unauthenticated', 'Authentication is required')
      const { limit, after } = ownSessionsPageInput.parse(page)
      return database.withPlatform('identity', async sql => {
        const session = await verifyInTransaction(sql, token)
        if (!session || session.mfaPending) throw new WfError('auth.unauthenticated', 'Authentication is required')
        return v.array(ownSessionRow).parse(await sql.query(`
          SELECT s.id, s.primary_method AS method, host(s.ip) AS ip, left(s.user_agent, 512) AS "userAgent",
            s.created_at AS "createdAt", ${managementSessionExpiry} AS "expiresAt", s.id = $2 AS "current"
          FROM core.sessions s WHERE ${ownSessionScope} AND ($3::text IS NULL OR s.id < $3)
          ORDER BY s.id DESC LIMIT $4
        `, [session.userId, session.id, after, limit + 1]))
      })
    },
    revokeOwnSession(proof, id) {
      const target = accountSessionId.parse(id)
      return withSessionProof(proof, async (sql, session) => {
        if (session.mfaPending) throw new WfError('auth.unauthenticated', 'Authentication is required')
        if (session.id === target) throw new WfError('conflict.current_session', 'Sign out to close the current session')
        await requireRecentAccountAuthentication(sql, session.id)
        const [revoked] = await sql.query(`
          UPDATE core.sessions s SET revoked_at = clock_timestamp()
          WHERE ${ownSessionScope} AND s.id = $3 RETURNING s.id
        `, [session.userId, session.id, target])
        if (revoked) await writeIdentityAudit(sql, {
          actorUserId: session.userId, subject: { type: 'session', id: target },
          action: 'auth.session.revoked', data: { reason: 'account' },
        })
      }, 'account')
    },
    revokeOwnSessions(proof) {
      return withSessionProof(proof, async (sql, session) => {
        if (session.mfaPending) throw new WfError('auth.unauthenticated', 'Authentication is required')
        await requireRecentAccountAuthentication(sql, session.id)
        const count = await revokeActiveOwnSessions(sql, session.userId, session.id)
        await writeIdentityAudit(sql, {
          actorUserId: session.userId, subject: { type: 'user', id: session.userId },
          action: 'auth.sessions.revoked', data: { reason: 'account', count },
        })
      }, 'account')
    },
    revokeInstallationSessions(proof, target) {
      return withSessionProof(proof, (sql, session) => revokeInstallationSessions(sql, session, target), 'installation')
    },
    resetAccountFactors(proof, input, requestId) {
      return withSessionProof(proof, async (sql, session) => {
        await requireRecentPlatformAdministrator(sql, session)
        return resetAccountFactors(sql, input, { requestId, administratorId: session.userId })
      }, 'installation')
    },
    beginFederatedReauthentication(proof, method) {
      return withSessionProof(proof, async (sql, session) => {
        if (session.mfaPending || !session.tenantId || session.primaryMethod !== method) {
          throw new WfError('auth.forbidden', 'This sign-in provider cannot verify the current session')
        }
        const [row] = await sql.query(`
          SELECT COALESCE(oidc_provider_id, saml_provider_id) AS "providerId",
                 COALESCE(oidc_provider_revision, saml_provider_revision)::text AS "providerRevision"
          FROM core.sessions WHERE id = $1 AND user_id = $2 AND active_tenant_id = $3
        `, [session.id, session.userId, session.tenantId])
        return { scope: { tenantId: session.tenantId, ...federatedProvider.parse(row) },
          proof: { sessionId: session.id, tokenHash: digest(proof.token) } }
      })
    },
    completeFederatedReauthentication(method, scope, proof, subject, authenticatedAt, enforceNetwork) {
      const { sessionId, tokenHash } = reauthenticationProofSchema.parse(proof)
      const at = v.date().parse(authenticatedAt).toISOString()
      return database.withPlatform('identity', async sql => {
        await enforceNetwork?.(sql)
        const [account] = await sql.query(`
          SELECT u.id FROM core.users u JOIN core.sessions s ON s.user_id = u.id
          WHERE s.id = $1 AND s.token_hash = $2 AND s.revoked_at IS NULL
            AND u.status = 'active' AND NOT u.is_platform_admin FOR UPDATE OF u
        `, [sessionId, tokenHash])
        if (typeof account?.id !== 'string') return null
        const token = create()
        const [updated] = await sql.query(`
          UPDATE core.sessions s SET token_hash = $9, federated_verified_at = $8::timestamptz
          FROM core.users u
          WHERE s.id = $1 AND s.token_hash = $2 AND s.user_id = $3 AND u.id = s.user_id
            AND s.revoked_at IS NULL AND ${managementSessionExpiry} > statement_timestamp()
            AND s.primary_method = $4 AND s.active_tenant_id = $5
            AND COALESCE(s.oidc_provider_id, s.saml_provider_id) = $6
            AND COALESCE(s.oidc_provider_revision, s.saml_provider_revision) = $7::bigint
            AND $8::timestamptz > statement_timestamp() - interval '5 minutes 1 second'
            AND $8::timestamptz <= statement_timestamp()
            AND (s.mfa_verified_at IS NOT NULL OR NOT ${hasActiveTotp})
            AND ${activeFederatedSessionScope}
            AND EXISTS (SELECT 1 FROM core.auth_identities a
              WHERE a.provider = $4 AND a.subject = $10 AND a.user_id = s.user_id)
          RETURNING s.id
        `, [sessionId, tokenHash, account.id, method, scope.tenantId, scope.providerId, scope.providerRevision, at, digest(token), subject])
        if (!updated) return null
        await writeIdentityAudit(sql, {
          actorUserId: account.id, subject: { type: 'session', id: sessionId },
          action: 'auth.session.reauthenticated', data: { method },
        })
        return { token, csrfToken: csrf(token) }
      })
    },
    switchTenant(proof, tenantId, enforcePolicy) {
      return withSessionProof(proof, async (sql, session) => {
        if (session.mfaPending) throw new WfError('auth.unauthenticated', 'Authentication is required')
        if (isFederatedLogin(session.primaryMethod)) {
          if (session.tenantId !== tenantId) throw new WfError('auth.forbidden', 'The target tenant is unavailable')
          if (enforcePolicy) await database.withTenant(tenantId, tx => enforcePolicy(tx, session, sql))
          return
        }
        await database.withTenant(tenantId, async tenantSql => {
          const [membership] = await tenantSql.query(`
            SELECT m.id FROM core.memberships m JOIN core.tenants t ON t.id = m.tenant_id
            WHERE m.tenant_id = $1 AND m.user_id = $2 AND m.status = 'active' AND t.status = 'active'
            FOR SHARE OF m, t
          `, [tenantId, session.userId])
          if (!membership) throw new WfError('auth.forbidden', 'The target tenant is unavailable')
          await enforcePolicy?.(tenantSql, session, sql)
          const [updated] = await sql.query(`
            UPDATE core.sessions s SET active_tenant_id = $1
            WHERE s.id = $2 AND s.user_id = $3 AND s.revoked_at IS NULL AND ${managementSessionExpiry} > statement_timestamp()
              AND EXISTS (SELECT 1 FROM core.users u WHERE u.id = s.user_id AND u.status = 'active')
            RETURNING s.id
          `, [tenantId, session.id, session.userId])
          if (!updated) throw new WfError('auth.unauthenticated', 'Authentication is required')
        })
        await writeIdentityAudit(sql, {
          actorUserId: session.userId, subject: { type: 'session', id: session.id },
          action: 'auth.session.tenant_selected', data: { tenantId },
        })
      })
    },
    logout(proof) {
      return withSessionProof(proof, async (sql, session) => {
        await sql.query('UPDATE core.sessions SET revoked_at = clock_timestamp() WHERE id = $1', [session.id])
        await writeIdentityAudit(sql, {
          actorUserId: session.userId, subject: { type: 'session', id: session.id },
          action: 'auth.session.revoked', data: { reason: 'logout' },
        })
      })
    },
    async revoke(token) {
      if (!valid(token)) return false
      return database.withPlatform('identity', async sql => {
        const [row] = await sql.query(`
          UPDATE core.sessions SET revoked_at = clock_timestamp()
          WHERE token_hash = $1 AND revoked_at IS NULL RETURNING id
        `, [digest(token)])
        if (!row) return false
        if (typeof row.id !== 'string') throw new WfError('db.invalid_session', 'Invalid management session returned from the database')
        await writeIdentityAudit(sql, {
          subject: { type: 'session', id: row.id }, action: 'auth.session.revoked', data: { reason: 'system' },
        })
        return true
      })
    },
  }
}

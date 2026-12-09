import { v } from '@oxog/vld'
import type { SqlExecutor } from '../db/pools.js'
import { WfError } from '../errors.js'
import { activeFederatedSessionScope, unscopedLoginMethod } from './federated-session-scope.js'
import { managementSessionExpiry } from './session-expiry.js'

export const accountSessionId = v.string().regex(/^ses_[0-9A-HJKMNP-TV-Z]{26}$/u)
export const reauthenticationProofSchema = v.strictObject({
  sessionId: accountSessionId, tokenHash: v.string().regex(/^[0-9a-f]{64}$/u),
})
export type ReauthenticationProof = v.infer<typeof reauthenticationProofSchema>
export const ownSessionsPageInput = v.strictObject({
  limit: v.number().int().min(1).max(200), after: accountSessionId.nullable(),
})
export const ownSessionRow = v.strictObject({
  id: accountSessionId, current: v.boolean(),
  method: v.enum(['password', 'magic-link', 'passkey', 'oidc', 'saml']).nullable(),
  ip: v.string().nullable(), userAgent: v.string().max(512).nullable(), createdAt: v.date(), expiresAt: v.date(),
})

const revokedCountSchema = v.strictObject({ count: v.number().int().min(0) })

export async function revokeAccountSessions(sql: SqlExecutor, userId: string, except: string | null): Promise<number> {
  const [revoked] = await sql.query(`
    WITH changed AS (
      UPDATE core.sessions SET revoked_at = clock_timestamp()
      WHERE user_id = $1 AND ($2::text IS NULL OR id <> $2) AND revoked_at IS NULL
      RETURNING id
    )
    SELECT count(*)::int AS count FROM changed
  `, [userId, except])
  return revokedCountSchema.parse(revoked).count
}

// Target alias s. Account scope is checked even when an ID comes from a link or cursor.
export const ownSessionScope = `s.user_id = $1 AND s.revoked_at IS NULL AND ${managementSessionExpiry} > statement_timestamp()
  AND (${unscopedLoginMethod} OR ${activeFederatedSessionScope})
  AND EXISTS (
    SELECT 1 FROM core.sessions source WHERE source.id = $2 AND source.user_id = s.user_id AND (
      COALESCE(source.primary_method, '') NOT IN ('oidc','saml') OR
      (source.primary_method = s.primary_method AND source.active_tenant_id = s.active_tenant_id
        AND source.oidc_provider_id IS NOT DISTINCT FROM s.oidc_provider_id
        AND source.oidc_provider_revision IS NOT DISTINCT FROM s.oidc_provider_revision
        AND source.saml_provider_id IS NOT DISTINCT FROM s.saml_provider_id
        AND source.saml_provider_revision IS NOT DISTINCT FROM s.saml_provider_revision)
    )
  )`

export async function requireRecentAccountAuthentication(sql: SqlExecutor, sessionId: string): Promise<void> {
  const [recent] = await sql.query(`
    SELECT id FROM core.sessions
    WHERE id = $1 AND GREATEST(
      CASE WHEN primary_method IN ('password','magic-link','passkey') THEN created_at END,
      CASE WHEN mfa_method IS NOT NULL THEN mfa_verified_at END,
      federated_verified_at
    ) > statement_timestamp() - interval '10 minutes'
  `, [sessionId])
  if (!recent) throw new WfError('auth.session_reauthentication_required', 'Sign in again before ending sessions')
}

export async function revokeActiveOwnSessions(sql: SqlExecutor, userId: string, sessionId: string): Promise<number> {
  const [revoked] = await sql.query(`
    WITH changed AS (
      UPDATE core.sessions s SET revoked_at = clock_timestamp()
      WHERE ${ownSessionScope}
      RETURNING s.id
    )
    SELECT count(*)::int AS count FROM changed
  `, [userId, sessionId])
  return revokedCountSchema.parse(revoked).count
}

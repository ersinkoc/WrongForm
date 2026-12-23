import { v } from '@oxog/vld'
import type { SqlExecutor } from '../db/pools.js'
import { WfError } from '../errors.js'
import { writeIdentityAudit } from './audit.js'
import { requireRecentAccountAuthentication } from './own-sessions.js'
import { passwordCredentialsSchema } from './passwords.js'
import { managementSessionExpiry } from './session-expiry.js'
import type { AdminSession } from './sessions.js'

export const installationSessionTarget = v.union([
  v.strictObject({ scope: v.literal('user'), email: passwordCredentialsSchema.shape.email }),
  v.strictObject({ scope: v.literal('all') }),
])
export const revokedSessionsSchema = v.strictObject({ count: v.number().int().min(0) })
const accountRow = v.strictObject({ id: v.string() })

// Two administrators must not wait for each other's session. The second one starts after the first commits.
export async function lockInstallationSecurity(sql: SqlExecutor): Promise<void> {
  await sql.query('SELECT pg_catalog.pg_advisory_xact_lock($1::integer, $2::integer)', [0x57465352, 1])
}

export async function requireRecentPlatformAdministrator(sql: SqlExecutor, administrator: AdminSession): Promise<void> {
  if (!administrator.isPlatformAdmin || administrator.mfaPending || administrator.mfaVerifiedAt === null) {
    throw new WfError('auth.forbidden', 'Platform administration requires a verified second factor')
  }
  await requireRecentAccountAuthentication(sql, administrator.id)
}

export async function revokeInstallationSessions(sql: SqlExecutor, administrator: AdminSession,
  input: v.infer<typeof installationSessionTarget>): Promise<v.infer<typeof revokedSessionsSchema>> {
  const target = installationSessionTarget.parse(input)
  await requireRecentPlatformAdministrator(sql, administrator)
  let userId: string | null = null
  if (target.scope === 'user') {
    const [account] = await sql.query('SELECT id FROM core.users WHERE email OPERATOR(core.=) $1::core.citext FOR UPDATE', [target.email])
    if (!account) throw new WfError('account.not_found', 'No account uses this email address')
    userId = accountRow.parse(account).id
  } else {
    // Sign-in holds a key share lock on the account, so a session being issued commits before the update below reads it.
    await sql.query('SELECT count(*) FROM (SELECT id FROM core.users ORDER BY id FOR UPDATE) locked')
  }
  // The administrator keeps the current session to continue the incident response.
  const [revoked] = await sql.query(`
    WITH eligible AS MATERIALIZED (
      SELECT s.id FROM core.sessions s
      WHERE s.id <> $1 AND ($2::text IS NULL OR s.user_id = $2) AND s.revoked_at IS NULL
        AND ${managementSessionExpiry} > statement_timestamp()
      ORDER BY s.id FOR UPDATE OF s
    ), changed AS (
      UPDATE core.sessions s SET revoked_at = clock_timestamp()
      FROM eligible e WHERE s.id = e.id AND s.revoked_at IS NULL
      RETURNING s.id
    )
    SELECT count(*)::int AS count FROM changed
  `, [administrator.id, userId])
  const { count } = revokedSessionsSchema.parse(revoked)
  await writeIdentityAudit(sql, {
    actorUserId: administrator.userId, subject: { type: 'user', id: userId },
    action: 'auth.sessions.revoked', data: { reason: 'platform-admin', count },
  })
  return { count }
}

import { v } from '@oxog/vld'
import type { DatabasePools, SqlExecutor } from '../db/pools.js'
import { WfError } from '../errors.js'
import { EventCatalog } from '../events/catalog.js'
import { bindOutbox } from '../events/outbox.js'
import { newId } from '../ids.js'
import { writeIdentityAudit } from './audit.js'
import { lockInstallationSecurity } from './installation-sessions.js'
import { revokeAccountSessions } from './own-sessions.js'
import { passwordCredentialsSchema } from './passwords.js'

// Fixed choices keep identity details out of the permanent audit record.
export const identityVerificationSchema = v.enum(['in-person', 'video-call', 'known-phone'])
export const factorResetSchema = v.strictObject({ email: passwordCredentialsSchema.shape.email, verification: identityVerificationSchema })
export const factorResetResultSchema = v.strictObject({
  authenticator: v.boolean(), passkeys: v.number().int().min(0), sessions: v.number().int().min(0),
})
const accountRow = v.strictObject({ id: v.string(), platformAdmin: v.boolean() })
const countRow = v.strictObject({ count: v.number().int().min(0) })
type FactorResetResult = v.infer<typeof factorResetResultSchema>

interface ResetOrigin {
  readonly requestId: string
  // Absent when the operator runs the installation CLI, which may also recover platform administrators.
  readonly administratorId?: string
}

// The caller holds the installation security lock.
export async function resetAccountFactors(sql: SqlExecutor, input: v.infer<typeof factorResetSchema>,
  { requestId, administratorId }: ResetOrigin): Promise<FactorResetResult> {
  const { email, verification } = factorResetSchema.parse(input)
  const [row] = await sql.query(`SELECT id, is_platform_admin AS "platformAdmin" FROM core.users
    WHERE email OPERATOR(core.=) $1::core.citext AND status = 'active' FOR UPDATE`, [email])
  if (!row) throw new WfError('account.not_found', 'No active account uses this email address')
  const account = accountRow.parse(row)
  if (administratorId !== undefined && account.platformAdmin) {
    throw new WfError('conflict.platform_admin_factors', 'Reset a platform administrator with the installation CLI')
  }
  const totp = await sql.query("DELETE FROM core.auth_identities WHERE user_id = $1 AND provider = 'totp' RETURNING user_id", [account.id])
  const [revoked] = await sql.query(`
    WITH changed AS (
      UPDATE core.passkey_credentials SET revoked_at = statement_timestamp() WHERE user_id = $1 AND revoked_at IS NULL RETURNING id
    )
    SELECT count(*)::int AS count FROM changed
  `, [account.id])
  const { count: passkeys } = countRow.parse(revoked)
  const sessions = await revokeAccountSessions(sql, account.id, null)
  const authenticator = totp.length > 0
  const subject = { type: 'user', id: account.id } as const
  await writeIdentityAudit(sql, {
    ...(administratorId !== undefined && { actorUserId: administratorId }), subject,
    action: 'auth.factors.reset', data: { verification, authenticator, passkeys, revokedSessions: sessions },
  })
  const actor = administratorId === undefined ? { kind: 'system' as const } : { kind: 'user' as const, id: administratorId }
  await bindOutbox(sql, new EventCatalog(), { tenantId: null, actor, now: new Date(), requestId }).emit('account.factors_reset', {}, { subject })
  return { authenticator, passkeys, sessions }
}

export function resetAccountFactorsInDatabase(database: Pick<DatabasePools, 'withPlatform'>, input: v.infer<typeof factorResetSchema>) {
  return database.withPlatform('identity', async sql => {
    await lockInstallationSecurity(sql)
    return resetAccountFactors(sql, input, { requestId: newId('req') })
  })
}

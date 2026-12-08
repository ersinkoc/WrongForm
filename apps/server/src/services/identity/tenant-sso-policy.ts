import { v } from '@oxog/vld'
import { isFederatedLogin, tenantSecurityPolicySchema, WfError } from '@wrongform/kernel'
import type { AdminSession, DatabasePools, SqlExecutor } from '@wrongform/kernel'
import { ownsVerifiedEmailDomain } from './federated-account.js'
import { tenantMfaSatisfied, tenantRequiresMfa } from './tenant-mfa-policy.js'

type Session = Pick<AdminSession, 'id' | 'userId' | 'primaryMethod'> & Partial<Pick<AdminSession, 'mfaMethod'>>
const accessPolicyRow = v.strictObject({
  email: v.string(),
  requiresSso: v.boolean(),
  sessionExpired: v.boolean(),
  idleMinutes: v.number().int().positive().nullable(),
  role: v.string(),
  requirement: tenantSecurityPolicySchema.shape.mfa,
  methods: tenantSecurityPolicySchema.shape.allowedMfaMethods,
})

async function touchTenantActivity(tx: SqlExecutor, tenantId: string, session: Session, idleMinutes: number) {
  const [result] = await tx.query(`
    INSERT INTO core.tenant_session_activity AS activity (tenant_id, session_id, last_active_at)
    SELECT $1, id, CASE WHEN EXTRACT(EPOCH FROM (clock_timestamp() - created_at)) < $4::numeric * 60
      THEN clock_timestamp() ELSE created_at END
    FROM core.sessions WHERE id = $2 AND user_id = $3 AND revoked_at IS NULL
    ON CONFLICT (tenant_id, session_id) DO UPDATE
    SET last_active_at = GREATEST(activity.last_active_at, clock_timestamp())
    WHERE EXTRACT(EPOCH FROM (clock_timestamp() - activity.last_active_at)) < $4::numeric * 60
    RETURNING EXTRACT(EPOCH FROM (clock_timestamp() - last_active_at)) < $4::numeric * 60 AS active
  `, [tenantId, session.id, session.userId, idleMinutes])
  return result?.active === true
}

export function createTenantSessionPolicy(database: Pick<DatabasePools, 'withPlatform'>, platformTtlHours = 12) {
  const installationHours = tenantSecurityPolicySchema.shape.sessionTtlHours.parse(platformTtlHours)
  async function enforceWithin(tx: SqlExecutor, tenantId: string, session: Session) {
    const local = !isFederatedLogin(session.primaryMethod)
    const [account] = await tx.query(`
      SELECT u.email::text AS email, COALESCE(t.security_policy->'enforceSso' = 'true'::jsonb, false) AS "requiresSso",
        r.key AS role, COALESCE(t.security_policy->'mfa', '"optional"'::jsonb) AS requirement,
        COALESCE(t.security_policy->'allowedMfaMethods', '["totp","passkey"]'::jsonb) AS methods,
        COALESCE(duration.hours < $5::numeric AND
          (s.created_at IS NULL OR EXTRACT(EPOCH FROM (statement_timestamp() - s.created_at)) >= duration.hours * 3600),
          false) AS "sessionExpired", (t.security_policy->>'idleTimeoutMinutes')::float8 AS "idleMinutes"
      FROM core.tenants t JOIN core.memberships m ON m.tenant_id = t.id
      JOIN core.users u ON u.id = m.user_id JOIN core.roles r ON r.tenant_id = m.tenant_id AND r.id = m.role_id
      LEFT JOIN core.sessions s ON s.id = $4 AND s.user_id = u.id
      CROSS JOIN LATERAL (SELECT CASE WHEN t.security_policy->'sessionTtlInherited' IS DISTINCT FROM 'true'::jsonb
        AND jsonb_typeof(t.security_policy->'sessionTtlHours') = 'number'
        THEN (t.security_policy->>'sessionTtlHours')::numeric END AS hours) duration
      WHERE t.id = $1 AND m.user_id = $2 AND t.status = 'active' AND m.status = 'active' AND u.status = 'active'
        AND r.archived_at IS NULL
        AND (($3 AND t.security_policy->'enforceSso' = 'true'::jsonb) OR t.security_policy->'mfa' <> '"optional"'::jsonb
          OR duration.hours < $5::numeric OR t.security_policy ? 'idleTimeoutMinutes')
    `, [tenantId, session.userId, local, session.id, installationHours])
    if (!account) return
    const { email, requiresSso, role, requirement, methods, sessionExpired, idleMinutes } = accessPolicyRow.parse(account)
    if (local && requiresSso && await ownsVerifiedEmailDomain(tx, tenantId, email)) {
      throw new WfError('auth.tenant_sso_required', 'Sign in with your organization’s work account')
    }
    if (sessionExpired) throw new WfError('auth.tenant_session_expired', 'Sign in again to continue to this organization')
    if (tenantRequiresMfa(requirement, role) && !tenantMfaSatisfied(methods, session)) {
      throw new WfError('auth.tenant_mfa_required', 'Verify with a sign-in method allowed by your organization')
    }
    if (idleMinutes !== null && !await touchTenantActivity(tx, tenantId, session, idleMinutes)) {
      throw new WfError('auth.tenant_session_expired', 'Sign in again to continue to this organization')
    }
  }

  return {
    enforceWithin,
    enforce(tenantId: string, session: Session) {
      return database.withPlatform('identity', tx => enforceWithin(tx, tenantId, session))
    },
  }
}

export const createTenantSsoPolicy = createTenantSessionPolicy

export type TenantSessionPolicy = ReturnType<typeof createTenantSessionPolicy>

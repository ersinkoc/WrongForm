import { v } from '@oxog/vld'
import { isFederatedLogin, tenantSecurityPolicySchema, WfError } from '@wrongform/kernel'
import type { AdminSession, DatabasePools, SqlExecutor } from '@wrongform/kernel'
import { ownsVerifiedEmailDomain } from './federated-account.js'

type Session = Pick<AdminSession, 'userId' | 'primaryMethod'> & Partial<Pick<AdminSession, 'mfaMethod'>>
const accessPolicyRow = v.strictObject({
  email: v.string(),
  requiresSso: v.boolean(),
  role: v.string(),
  requirement: tenantSecurityPolicySchema.shape.mfa,
  methods: tenantSecurityPolicySchema.shape.allowedMfaMethods,
})

export function createTenantSessionPolicy(database: Pick<DatabasePools, 'withPlatform'>) {
  async function enforceWithin(tx: SqlExecutor, tenantId: string, session: Session) {
    const local = !isFederatedLogin(session.primaryMethod)
    const [account] = await tx.query(`
      SELECT u.email::text AS email, COALESCE(t.security_policy->'enforceSso' = 'true'::jsonb, false) AS "requiresSso",
        r.key AS role, COALESCE(t.security_policy->'mfa', '"optional"'::jsonb) AS requirement,
        COALESCE(t.security_policy->'allowedMfaMethods', '["totp","passkey"]'::jsonb) AS methods
      FROM core.tenants t JOIN core.memberships m ON m.tenant_id = t.id
      JOIN core.users u ON u.id = m.user_id JOIN core.roles r ON r.tenant_id = m.tenant_id AND r.id = m.role_id
      WHERE t.id = $1 AND m.user_id = $2 AND t.status = 'active' AND m.status = 'active' AND u.status = 'active'
        AND r.archived_at IS NULL
        AND (($3 AND t.security_policy->'enforceSso' = 'true'::jsonb) OR t.security_policy->'mfa' <> '"optional"'::jsonb)
    `, [tenantId, session.userId, local])
    if (!account) return
    const { email, requiresSso, role, requirement, methods } = accessPolicyRow.parse(account)
    if (local && requiresSso && await ownsVerifiedEmailDomain(tx, tenantId, email)) {
      throw new WfError('auth.tenant_sso_required', 'Sign in with your organization’s work account')
    }
    const covered = requirement === 'required' || (typeof requirement === 'object' && requirement.requiredForRoles.includes(role))
    if (covered && !methods.some(method => method === session.mfaMethod || (method === 'passkey' && session.primaryMethod === 'passkey'))) {
      throw new WfError('auth.tenant_mfa_required', 'Verify with a sign-in method allowed by your organization')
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

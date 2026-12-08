import { isFederatedLogin, WfError } from '@wrongform/kernel'
import type { AdminSession, DatabasePools, SqlExecutor } from '@wrongform/kernel'
import { ownsVerifiedEmailDomain } from './federated-account.js'

type Session = Pick<AdminSession, 'userId' | 'primaryMethod'>

export function createTenantSsoPolicy(database: Pick<DatabasePools, 'withPlatform'>) {
  async function enforceWithin(tx: SqlExecutor, tenantId: string, session: Session) {
    if (isFederatedLogin(session.primaryMethod)) return
    const [account] = await tx.query(`
      SELECT u.email::text AS email
      FROM core.tenants t JOIN core.memberships m ON m.tenant_id = t.id
      JOIN core.users u ON u.id = m.user_id
      WHERE t.id = $1 AND m.user_id = $2 AND t.status = 'active' AND m.status = 'active' AND u.status = 'active'
        AND t.security_policy->'enforceSso' = 'true'::jsonb
    `, [tenantId, session.userId])
    if (typeof account?.email === 'string' && await ownsVerifiedEmailDomain(tx, tenantId, account.email)) {
      throw new WfError('auth.tenant_sso_required', 'Sign in with your organization’s work account')
    }
  }
  return {
    enforceWithin,
    enforce(tenantId: string, session: Session) {
      return isFederatedLogin(session.primaryMethod) ? Promise.resolve()
        : database.withPlatform('identity', tx => enforceWithin(tx, tenantId, session))
    },
  }
}

export type TenantSsoPolicy = ReturnType<typeof createTenantSsoPolicy>

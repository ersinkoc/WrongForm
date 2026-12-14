import { v } from '@oxog/vld'
import type { SqlExecutor } from '../db/pools.js'
import { hasActiveTotp, tenantRequiresMfa } from './session-policy.js'
import { tenantSecurityPolicySchema } from './tenant-security-policy.js'

const tenantMfa = v.strictObject({
  role: v.string(), requirement: tenantSecurityPolicySchema.shape.mfa,
  methods: tenantSecurityPolicySchema.shape.allowedMfaMethods,
})
const accountMfa = v.strictObject({ required: v.boolean(), tenants: v.array(tenantMfa) })
export type RecoveryFactor = v.infer<typeof tenantMfa>['methods'][number]

export async function recoveryMfaSatisfied(sql: SqlExecutor, userId: string, method: 'email' | 'passkey',
  factors: readonly RecoveryFactor[], mfaRequiredForPlatformAdmins: boolean): Promise<boolean> {
  const [row] = await sql.query(`
    SELECT (($2::boolean AND u.is_platform_admin) OR ${hasActiveTotp}) AS required,
      COALESCE((SELECT jsonb_agg(jsonb_build_object('role', r.key, 'requirement', t.security_policy->'mfa',
        'methods', COALESCE(t.security_policy->'allowedMfaMethods', '["totp","passkey"]'::jsonb)))
        FROM core.memberships m JOIN core.tenants t ON t.id = m.tenant_id AND t.status = 'active'
        JOIN core.roles r ON r.tenant_id = m.tenant_id AND r.id = m.role_id AND r.archived_at IS NULL
        WHERE m.user_id = u.id AND m.status = 'active' AND t.security_policy->'mfa' <> '"optional"'::jsonb), '[]'::jsonb) AS tenants
    FROM core.users u WHERE u.id = $1 AND u.status = 'active' AND u.password_hash IS NOT NULL
  `, [userId, mfaRequiredForPlatformAdmins])
  if (!row) return false
  const { required, tenants } = accountMfa.parse(row)
  const independentFactors = method === 'passkey' ? factors.filter(factor => factor !== 'passkey') : factors
  return (!required || independentFactors.length > 0) && tenants.every(({ role, requirement, methods }) =>
    !tenantRequiresMfa(requirement, role) || methods.some(factor => independentFactors.includes(factor)))
}

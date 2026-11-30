import { v } from '@oxog/vld'
import type { SqlExecutor } from '../db/pools.js'
import { WfError } from '../errors.js'

const user = v.strictObject({
  id: v.string(), email: v.string(), name: v.string(), locale: v.string(), isPlatformAdmin: v.boolean(),
})
const membership = v.strictObject({ tenantId: v.string(), tenantSlug: v.string(), tenantName: v.string(), roleId: v.string() })
export const accountProfileSchema = v.strictObject({ user, memberships: v.array(membership) })
export type AccountProfile = v.infer<typeof accountProfileSchema>

export async function readAccountProfile(sql: SqlExecutor, userId: string): Promise<AccountProfile | null> {
  const [row] = await sql.query(`
    SELECT jsonb_build_object('id', u.id, 'email', u.email::text, 'name', u.name,
                              'locale', u.locale, 'isPlatformAdmin', u.is_platform_admin) AS "user",
           COALESCE((
             SELECT jsonb_agg(jsonb_build_object('tenantId', m.tenant_id, 'tenantSlug', t.slug,
                                                 'tenantName', t.name, 'roleId', m.role_id) ORDER BY t.slug)
             FROM core.memberships m JOIN core.tenants t ON t.id = m.tenant_id
             WHERE m.user_id = u.id AND m.status = 'active' AND t.status = 'active'
           ), '[]'::jsonb) AS memberships
    FROM core.users u WHERE u.id = $1 AND u.status = 'active'
  `, [userId])
  if (!row) return null
  const parsed = accountProfileSchema.safeParse(row)
  if (!parsed.success) throw new WfError('db.invalid_profile', 'Invalid account profile returned from the database')
  return parsed.data
}

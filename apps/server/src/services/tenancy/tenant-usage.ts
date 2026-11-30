import { v } from '@oxog/vld'
import { WfError } from '@wrongform/kernel'
import type { SqlExecutor } from '@wrongform/kernel'
import { planIdSchema } from '../../api/schemas/platform-tenancy.js'
import { storedLimits } from './platform-records.js'

const memberQuotaRow = v.strictObject({
  planId: planIdSchema, limits: storedLimits, used: v.string().regex(/^\d+$/u).transform(value => BigInt(value)),
})
type MemberSeats = 'active' | 'reserved'

export async function readMemberQuota(sql: SqlExecutor, tenantId: string, seats: MemberSeats, excluding?: string) {
  const [row] = await sql.query(`
    SELECT p.id AS "planId", p.limits, (
      SELECT count(*)::text FROM core.memberships
      WHERE tenant_id = $1 AND (status = 'active' OR ($2::boolean AND status = 'invited'
        AND id IS DISTINCT FROM $3::text AND invite_expires_at > statement_timestamp()))
    ) AS used
    FROM core.plans p JOIN core.tenants t ON t.plan_id = p.id WHERE t.id = $1
  `, [tenantId, seats === 'reserved', excluding ?? null])
  if (!row) throw new WfError('tenant.not_found', 'The tenant was not found')
  return memberQuotaRow.parse(row)
}

export async function requireMemberCapacity(sql: SqlExecutor, tenantId: string, seats: MemberSeats, excluding?: string) {
  const { limits, used } = await readMemberQuota(sql, tenantId, seats, excluding)
  if (limits.members !== null && used >= BigInt(limits.members)) {
    throw new WfError('quota.members', 'The tenant has no member seat available')
  }
}

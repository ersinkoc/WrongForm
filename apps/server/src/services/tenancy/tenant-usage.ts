import { v } from '@oxog/vld'
import { WfError } from '@wrongform/kernel'
import type { SqlExecutor } from '@wrongform/kernel'
import { planIdSchema } from '../../api/schemas/platform-tenancy.js'
import { storedLimits } from './platform-records.js'

const memberQuotaRow = v.strictObject({
  planId: planIdSchema, planName: v.string(), limits: storedLimits, used: v.string().regex(/^\d+$/u).transform(value => BigInt(value)),
})
type MemberSeats = 'active' | 'reserved'
const acceptedCountSchema = v.number().int().positive().max(Number.MAX_SAFE_INTEGER)
const formCountSchema = v.number().int().min(0).max(Number.MAX_SAFE_INTEGER)
const storageBytes = v.string().regex(/^\d+$/u).transform(value => BigInt(value))
const storageUsageRow = v.strictObject({ retained: storageBytes, reserved: storageBytes })

export async function readMemberQuota(sql: SqlExecutor, tenantId: string, seats: MemberSeats, excluding?: string) {
  const [row] = await sql.query(`
    SELECT p.id AS "planId", p.name AS "planName", p.limits, (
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

async function readPlanLimits(authority: SqlExecutor, tenantId: string) {
  const [plan] = await authority.query(`
    SELECT p.limits FROM core.tenants t JOIN core.plans p ON p.id = t.plan_id WHERE t.id = $1
  `, [tenantId])
  if (!plan) throw new WfError('tenant.not_found', 'The organization was not found')
  return storedLimits.parse(plan.limits)
}

export async function readFormUsage(sql: SqlExecutor, tenantId: string) {
  const [row] = await sql.query('SELECT count(*)::float8 AS count FROM core.forms WHERE tenant_id = $1 AND deleted_at IS NULL', [tenantId])
  return formCountSchema.parse(row?.count)
}

export async function reserveFormCapacity(sql: SqlExecutor, authority: SqlExecutor, tenantId: string) {
  await sql.query("SELECT pg_advisory_xact_lock(hashtextextended('wrongform:form-capacity:' || $1::text, 0))", [tenantId])
  const { forms } = await readPlanLimits(authority, tenantId)
  return forms === null || (await readFormUsage(sql, tenantId)) < forms
}

export async function lockStorageCapacity(sql: SqlExecutor, tenantId: string) {
  await sql.query("SELECT pg_advisory_xact_lock(hashtextextended('wrongform:storage-capacity:' || $1::text, 0))", [tenantId])
}

export async function readStorageUsage(sql: SqlExecutor, tenantId: string) {
  const [row] = await sql.query(`
    SELECT COALESCE((SELECT retained_bytes FROM core.file_storage_usage WHERE tenant_id = $1), 0)::text AS retained,
      (SELECT COALESCE(sum(u.length), 0)::text FROM core.uploads u
       JOIN core.files f ON f.tenant_id = u.tenant_id AND f.id = u.file_id
       WHERE u.tenant_id = $1 AND u.expires_at > statement_timestamp() AND f.status = 'uploading') AS reserved
  `, [tenantId])
  return storageUsageRow.parse(row)
}

export async function requireStorageCapacity(sql: SqlExecutor, authority: SqlExecutor, tenantId: string, size: number) {
  await lockStorageCapacity(sql, tenantId)
  const { storageBytes: limit } = await readPlanLimits(authority, tenantId)
  if (limit === null) return
  const { retained, reserved } = await readStorageUsage(sql, tenantId)
  if (retained + reserved + BigInt(size) > BigInt(limit)) throw new WfError('quota.storage', 'The organization has reached its storage limit')
}

export async function readMonthlySubmissionUsage(sql: SqlExecutor, tenantId: string, now: Date) {
  const [row] = await sql.query(`
    SELECT accepted_count::float8 AS count FROM core.submission_monthly_usage
    WHERE tenant_id = $1 AND period = $2
  `, [tenantId, now.toISOString().slice(0, 7)])
  return row ? acceptedCountSchema.parse(row.count) : undefined
}

export async function enforceMonthlySubmissionLimit(sql: SqlExecutor, authority: SqlExecutor, tenantId: string, now: Date) {
  const { submissionsPerMonth } = await readPlanLimits(authority, tenantId)
  if (submissionsPerMonth === null) return

  // The submission insert holds the monthly counter's write lock until commit.
  const count = await readMonthlySubmissionUsage(sql, tenantId, now)
  if (count === undefined) throw new WfError('db.invalid_submission_usage', 'The submission usage counter was not found')
  if (count > submissionsPerMonth) throw new WfError('quota.submissions', 'The organization has reached its monthly response limit')
}

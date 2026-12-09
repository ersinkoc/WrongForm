import { digestOpaqueToken, tenantIdSchema, WfError } from '@wrongform/kernel'
import type { SqlExecutor } from '@wrongform/kernel'

function routingDigest(token: string): string {
  return digestOpaqueToken('wrongform.response.tracking-route.v1:' + token)
}

export async function registerTrackingLocation(authority: SqlExecutor, tenantId: string, token: string): Promise<void> {
  const digest = routingDigest(token)
  const [created] = await authority.query(`INSERT INTO core.response_tracking_locations (route_digest, tenant_id)
    VALUES ($1, $2) ON CONFLICT DO NOTHING RETURNING tenant_id`, [digest, tenantId])
  if (created) return
  const [existing] = await authority.query(`SELECT tenant_id FROM core.response_tracking_locations
    WHERE route_digest = $1 AND tenant_id = $2`, [digest, tenantId])
  if (!existing) throw new WfError('db.tenant_target_unavailable', 'The organization’s database is temporarily unavailable')
}

export async function locateTrackingTenant(sql: SqlExecutor, token: string, digest: string, tenantScope: string | null, routed: boolean): Promise<string | undefined> {
  const rows = routed ? await sql.query(`
    SELECT t.id FROM core.response_tracking_locations l
    JOIN core.tenants t ON t.id = l.tenant_id AND t.status = 'active' AND t.db_target <> 'shared'
    WHERE l.route_digest = $3 AND ($2::text IS NULL OR t.id = $2)
    UNION
    SELECT t.id FROM core.submissions s JOIN core.tenants t ON t.id = s.tenant_id AND t.status = 'active'
    WHERE s.tracking_token_hash = $1 AND ($2::text IS NULL OR t.id = $2)
      AND (t.db_target <> 'shared' OR (s.deleted_at IS NULL AND s.anonymized_at IS NULL))
  `, [digest, tenantScope, routingDigest(token)]) : await sql.query(`
    SELECT tenant_id AS id FROM core.submissions WHERE tracking_token_hash = $1
      AND ($2::text IS NULL OR tenant_id = $2) AND deleted_at IS NULL AND anonymized_at IS NULL
  `, [digest, tenantScope])
  if (rows.length === 1) return tenantIdSchema.safeParse(rows[0]?.id).data
}

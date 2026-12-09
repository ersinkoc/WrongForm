import { v } from '@oxog/vld'
import { digestOpaqueToken, tenantIdSchema, WfError } from '@wrongform/kernel'
import type { SqlExecutor } from '@wrongform/kernel'

const placement = v.strictObject({ tenantId: tenantIdSchema, target: v.string() })

function routingDigest(token: string): string {
  return digestOpaqueToken('wrongform.response.edit-route.v1:' + token)
}

export async function registerEditLocation(authority: SqlExecutor, tenantId: string, token: string): Promise<void> {
  const digest = routingDigest(token)
  const [created] = await authority.query(`INSERT INTO core.response_edit_locations (route_digest, tenant_id)
    VALUES ($1, $2) ON CONFLICT DO NOTHING RETURNING tenant_id`, [digest, tenantId])
  if (created) return
  const [existing] = await authority.query(`SELECT tenant_id FROM core.response_edit_locations
    WHERE route_digest = $1 AND tenant_id = $2`, [digest, tenantId])
  if (!existing) throw new WfError('db.tenant_target_unavailable', 'The organization’s database is temporarily unavailable')
}

export async function locateEditPlacement(sql: SqlExecutor, token: string, digest: string, tenantScope: string | null, routed: boolean) {
  const rows = await sql.query(`
    WITH matches AS (
      SELECT tenant_id FROM core.response_edit_locations WHERE route_digest = $3 AND $4::boolean
      UNION
      SELECT tenant_id FROM core.submissions WHERE edit_token_hash = $1
      UNION
      SELECT tenant_id FROM core.submission_correction_requests WHERE token_digest = $1
    )
    SELECT t.id AS "tenantId", t.db_target AS target FROM matches
    JOIN core.tenants t ON t.id = matches.tenant_id AND t.status = 'active'
    WHERE ($2::text IS NULL OR t.id = $2) AND ($4::boolean OR t.db_target = 'shared')
  `, [digest, tenantScope, routingDigest(token), routed])
  return rows.length === 1 ? placement.safeParse(rows[0]).data : undefined
}

export type EditPlacement = v.infer<typeof placement>

import { v } from '@oxog/vld'
import { digestOpaqueToken, WfError } from '@wrongform/kernel'
import type { SqlExecutor } from '@wrongform/kernel'

const tokenRow = v.strictObject({ id: v.string(), tokenHash: v.string().regex(/^[0-9a-f]{64}$/u) })

export function accessLinkRouteDigest(tokenHash: string): string {
  return digestOpaqueToken('wrongform.access-link.route.v1:' + tokenHash)
}

export async function registerAccessLinkLocations(target: SqlExecutor, authority: SqlExecutor, tenantId: string,
  formId: string, ids: readonly string[]): Promise<void> {
  if (target === authority) return
  const rows = await target.query(`SELECT id, token_hash AS "tokenHash" FROM core.access_links
    WHERE tenant_id = $1 AND form_id = $2 AND id = ANY($3::text[])`, [tenantId, formId, ids])
  if (rows.length !== ids.length) throw new WfError('links.not_found', 'The link was not found')
  const tokens = rows.map(row => tokenRow.parse(row))
  const linkIds = tokens.map(({ id }) => id)
  const digests = tokens.map(({ tokenHash }) => accessLinkRouteDigest(tokenHash))
  const inserted = await authority.query(`INSERT INTO core.access_link_locations (tenant_id, link_id, route_digest)
    SELECT $1, link_id, route_digest FROM unnest($2::text[], $3::text[]) AS links(link_id, route_digest)
    ON CONFLICT DO NOTHING RETURNING link_id`, [tenantId, linkIds, digests])
  if (inserted.length === ids.length) return
  const located = await authority.query(`SELECT l.link_id FROM core.access_link_locations l
    JOIN unnest($2::text[], $3::text[]) AS links(link_id, route_digest)
      ON links.link_id = l.link_id AND links.route_digest = l.route_digest
    WHERE l.tenant_id = $1`, [tenantId, linkIds, digests])
  if (located.length !== ids.length) throw new WfError('db.tenant_target_unavailable', 'The organization’s database is temporarily unavailable')
}

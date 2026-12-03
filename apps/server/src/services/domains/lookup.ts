import { v } from '@oxog/vld'
import type { DatabasePools } from '@wrongform/kernel'
import { normalizeDomainHostname } from './hostname.js'

const verifiedDomain = v.strictObject({ tenantId: v.string(), tenantSlug: v.string() })

export async function resolveVerifiedDomain(database: Pick<DatabasePools, 'withPlatform'>, input: string) {
  const hostname = normalizeDomainHostname(input)
  if (!hostname) return
  const [row] = await database.withPlatform('tenancy', tx => tx.query(`
    SELECT t.id AS "tenantId", t.slug AS "tenantSlug"
    FROM core.tenant_domains d JOIN core.tenants t ON t.id = d.tenant_id
    WHERE d.hostname = $1 AND d.archived_at IS NULL AND d.verified_at IS NOT NULL AND t.status = 'active'
  `, [hostname]))
  if (row) return verifiedDomain.parse(row)
}

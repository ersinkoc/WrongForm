import { readTenantSecurityPolicy, WfError } from '@wrongform/kernel'
import type { DatabasePools, SqlExecutor } from '@wrongform/kernel'
import { createIpAddressMatcher, normalizeAddress } from '../../http/client-ip.js'

export function createTenantNetworkPolicy(database: Pick<DatabasePools, 'withTenant'>, platformTtlHours: number) {
  async function enforceWithin(tx: SqlExecutor, tenantId: string, clientIp: string | null) {
    const settings = await readTenantSecurityPolicy(tx, tenantId, platformTtlHours)
    if (!settings) throw new WfError('tenant.suspended', 'The organization is unavailable')
    const ranges = settings.policy.ipAllowlist ?? []
    if (!ranges.length) return
    const address = clientIp === null ? null : normalizeAddress(clientIp)
    if (!address || !createIpAddressMatcher(ranges)(address)) {
      throw new WfError('auth.tenant_network_denied', 'Use an approved network to access this organization')
    }
  }
  return {
    enforceWithin,
    enforce: (tenantId: string, clientIp: string | null) =>
      database.withTenant(tenantId, tx => enforceWithin(tx, tenantId, clientIp)),
  }
}

export type TenantNetworkPolicy = ReturnType<typeof createTenantNetworkPolicy>

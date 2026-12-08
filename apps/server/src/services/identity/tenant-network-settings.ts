import { v } from '@oxog/vld'
import { readTenantSecurityPolicy, tenantIpAllowlistSchema, WfError, writeTenantNetworkPolicy } from '@wrongform/kernel'
import type { SqlExecutor } from '@wrongform/kernel'
import { jsonBodyRoute, jsonResponse } from '../../http/json.js'
import type { HttpRoute } from '../../http/route.js'
import { checkRevision, etagHeader, ifMatch, recordTag } from '../tenancy/record-revision.js'
import { tenantManagement } from '../tenancy/tenant-management.js'
import type { TenantManagementKernel } from '../tenancy/tenant-management.js'
import { clientMatchesNetwork } from './tenant-network.js'

const path = '/api/v1/tenant/network-policy'
const schema = v.strictObject({ ipAllowlist: tenantIpAllowlistSchema })
const response = { description: 'Organization network policy', schema, headers: etagHeader }

export function createTenantNetworkSettingsRoutes(kernel: TenantManagementKernel, platformTtlHours: number): readonly HttpRoute[] {
  const { read, mutate } = tenantManagement(kernel, 'tenant:manage', 'session')
  async function current(tx: SqlExecutor, tenantId: string) {
    const record = await readTenantSecurityPolicy(tx, tenantId, platformTtlHours)
    if (!record) throw new WfError('tenant.not_found', 'The organization was not found')
    return record
  }
  function tag(tenantId: string, revision: string) {
    return recordTag(['tenant-network-policy', tenantId, revision])
  }
  function render(tenantId: string, { revision, policy }: Awaited<ReturnType<typeof current>>) {
    return jsonResponse({ ipAllowlist: policy.ipAllowlist ?? [] }, 200, { 'Cache-Control': 'no-store', ETag: tag(tenantId, revision) })
  }
  function checkCurrentNetwork(ranges: readonly string[], clientIp: string | null) {
    if (!clientMatchesNetwork(ranges, clientIp)) {
      throw new WfError('auth.tenant_network_denied', 'Use an approved network to access this organization')
    }
  }
  return [{
    path, method: 'get', operationId: 'readTenantNetworkPolicy', summary: 'Read organization network policy',
    authentication: 'required', responses: { 200: response },
    async handler({ clientIp }) {
      return read(async (tx, { tenantId }) => {
        const settings = await current(tx, tenantId)
        checkCurrentNetwork(settings.policy.ipAllowlist ?? [], clientIp)
        return render(tenantId, settings)
      })
    },
  }, jsonBodyRoute({
    path, method: 'put', operationId: 'updateTenantNetworkPolicy', summary: 'Update organization network policy',
    authentication: 'required', parameters: [ifMatch], body: schema, maxBodyBytes: 16_384, responses: { 200: response },
  }, async ({ request, clientIp }, { ipAllowlist }) => {
    return mutate(async (tx, { tenantId, actor }) => {
      const currentPolicy = await current(tx, tenantId)
      const previous = currentPolicy.policy.ipAllowlist ?? []
      checkCurrentNetwork(previous, clientIp)
      checkRevision(request, tag(tenantId, currentPolicy.revision))
      if (!clientMatchesNetwork(ipAllowlist, clientIp)) {
        throw new WfError('validation.tenant_network_self_lockout', 'Include your current network to keep access to this organization')
      }
      if (previous.length === ipAllowlist.length && previous.every((range, index) => range === ipAllowlist[index])) {
        return render(tenantId, currentPolicy)
      }
      const updated = await writeTenantNetworkPolicy(tx, { tenantId, actorId: actor.id }, currentPolicy.revision, ipAllowlist, platformTtlHours)
      return render(tenantId, updated)
    })
  })]
}

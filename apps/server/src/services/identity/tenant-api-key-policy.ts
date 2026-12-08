import { v } from '@oxog/vld'
import { readTenantSecurityPolicy, tenantApiKeyAgeSchema, WfError, writeTenantApiKeyAge } from '@wrongform/kernel'
import type { SqlExecutor } from '@wrongform/kernel'
import { jsonBodyRoute, jsonResponse } from '../../http/json.js'
import type { HttpRoute } from '../../http/route.js'
import { checkRevision, etagHeader, ifMatch, recordTag } from '../tenancy/record-revision.js'
import { tenantManagement } from '../tenancy/tenant-management.js'
import type { TenantManagementKernel } from '../tenancy/tenant-management.js'
import { clientMatchesNetwork } from './tenant-network.js'

const path = '/api/v1/tenant/api-key-policy'
const schema = v.strictObject({ maxDays: tenantApiKeyAgeSchema })
const response = { description: 'Organization API key age limit', schema, headers: etagHeader }

export function createTenantApiKeyPolicyRoutes(kernel: TenantManagementKernel, platformTtlHours: number): readonly HttpRoute[] {
  const { read, mutate } = tenantManagement(kernel, 'tenant:manage', 'session')
  async function current(tx: SqlExecutor, tenantId: string, clientIp: string | null) {
    const settings = await readTenantSecurityPolicy(tx, tenantId, platformTtlHours)
    if (!settings) throw new WfError('tenant.not_found', 'The organization was not found')
    if (!clientMatchesNetwork(settings.policy.ipAllowlist ?? [], clientIp)) {
      throw new WfError('auth.tenant_network_denied', 'Use an approved network to access this organization')
    }
    return settings
  }
  function tag(tenantId: string, revision: string) {
    return recordTag(['tenant-api-key-policy', tenantId, revision])
  }
  function render(tenantId: string, settings: Awaited<ReturnType<typeof current>>) {
    return jsonResponse({ maxDays: settings.policy.apiKeyMaxDays ?? null }, 200, {
      'Cache-Control': 'no-store', ETag: tag(tenantId, settings.revision),
    })
  }
  return [{
    path, method: 'get', operationId: 'readTenantApiKeyPolicy', summary: 'Read organization API key age limit',
    authentication: 'required', responses: { 200: response },
    async handler({ clientIp }) {
      return read(async (tx, { tenantId }) => render(tenantId, await current(tx, tenantId, clientIp)))
    },
  }, jsonBodyRoute({
    path, method: 'put', operationId: 'updateTenantApiKeyPolicy', summary: 'Update organization API key age limit',
    authentication: 'required', parameters: [ifMatch], body: schema, maxBodyBytes: 512, responses: { 200: response },
  }, async ({ request, clientIp }, { maxDays }) =>
    mutate(async (tx, { tenantId, actor }) => {
      const settings = await current(tx, tenantId, clientIp)
      checkRevision(request, tag(tenantId, settings.revision))
      if ((settings.policy.apiKeyMaxDays ?? null) === maxDays) return render(tenantId, settings)
      return render(tenantId, await writeTenantApiKeyAge(tx, { tenantId, actorId: actor.id }, settings.revision, maxDays, platformTtlHours))
    }),
  )]
}

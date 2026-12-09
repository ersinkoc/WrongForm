import { v } from '@oxog/vld'
import { readTenantSecurityPolicy, tenantPasswordMinimumSchema, WfError, writeTenantPasswordMinimum } from '@wrongform/kernel'
import type { SqlExecutor } from '@wrongform/kernel'
import { jsonBodyRoute, jsonResponse } from '../../http/json.js'
import type { HttpRoute } from '../../http/route.js'
import { checkRevision, etagHeader, ifMatch, recordTag } from '../tenancy/record-revision.js'
import { tenantManagement } from '../tenancy/tenant-management.js'
import type { TenantManagementKernel } from '../tenancy/tenant-management.js'
import { clientMatchesNetwork } from './tenant-network.js'

const path = '/api/v1/tenant/password-policy'
const schema = v.strictObject({ minLength: tenantPasswordMinimumSchema, legacyBreachRequirement: v.literal(true).exactOptional() })
const input = v.strictObject({ minLength: tenantPasswordMinimumSchema, clearLegacyBreachRequirement: v.literal(true).exactOptional() })
const response = { description: 'Organization minimum length for new passwords', schema, headers: etagHeader }

export function createTenantPasswordPolicyRoutes(kernel: TenantManagementKernel, platformTtlHours: number): readonly HttpRoute[] {
  const { read, mutate } = tenantManagement(kernel, 'tenant:manage', 'session')
  async function current(tx: SqlExecutor, tenantId: string, clientIp: string | null) {
    const settings = await readTenantSecurityPolicy(tx, tenantId, platformTtlHours)
    if (!settings) throw new WfError('tenant.not_found', 'The organization was not found')
    if (!clientMatchesNetwork(settings.policy.ipAllowlist ?? [], clientIp)) {
      throw new WfError('auth.tenant_network_denied', 'Use an approved network to access this organization')
    }
    return settings
  }
  const tag = (tenantId: string, revision: string) => recordTag(['tenant-password-policy', tenantId, revision])
  function render(tenantId: string, { revision, policy }: Awaited<ReturnType<typeof current>>) {
    const { minLength, disallowBreached } = policy.passwordPolicy
    return jsonResponse({ minLength, ...(disallowBreached && { legacyBreachRequirement: true }) }, 200, {
      'Cache-Control': 'no-store', ETag: tag(tenantId, revision),
    })
  }
  return [{
    path, method: 'get', operationId: 'readTenantPasswordPolicy', summary: 'Read the organization minimum length for new passwords',
    authentication: 'required', responses: { 200: response },
    async handler({ clientIp }) {
      return read(async (tx, { tenantId }) => render(tenantId, await current(tx, tenantId, clientIp)))
    },
  }, jsonBodyRoute({
    path, method: 'put', operationId: 'updateTenantPasswordPolicy', summary: 'Update the organization minimum length for new passwords',
    authentication: 'required', parameters: [ifMatch], body: input, maxBodyBytes: 512, responses: { 200: response },
  }, ({ request, clientIp }, { minLength, clearLegacyBreachRequirement }) => mutate(async (tx, { tenantId, actor }) => {
    const settings = await current(tx, tenantId, clientIp)
    checkRevision(request, tag(tenantId, settings.revision))
    const { passwordPolicy } = settings.policy
    if (passwordPolicy.minLength === minLength && !(clearLegacyBreachRequirement && passwordPolicy.disallowBreached)) return render(tenantId, settings)
    const updated = await writeTenantPasswordMinimum(tx, { tenantId, actorId: actor.id }, settings.revision, minLength, platformTtlHours, clearLegacyBreachRequirement)
    return render(tenantId, updated)
  }))]
}

import { v } from '@oxog/vld'
import { readTenantSecurityPolicy, tenantSecurityPolicySchema, tenantSessionIdleSchema, WfError, writeTenantSessionIdle, writeTenantSessionTtl } from '@wrongform/kernel'
import type { SqlExecutor } from '@wrongform/kernel'
import { jsonBodyRoute, jsonResponse } from '../../http/json.js'
import type { HttpRoute } from '../../http/route.js'
import { checkRevision, etagHeader, ifMatch, recordTag } from '../tenancy/record-revision.js'
import { tenantManagement } from '../tenancy/tenant-management.js'
import type { TenantManagementKernel } from '../tenancy/tenant-management.js'
import { clientMatchesNetwork } from './tenant-network.js'

const path = '/api/v1/tenant/session-policy'
const duration = tenantSecurityPolicySchema.shape.sessionTtlHours
const input = v.strictObject({ hours: duration.nullable() })
const schema = input.extend({ installationHours: duration })
const response = { description: 'Organization session duration', schema, headers: etagHeader }
const idlePath = '/api/v1/tenant/session-policy/idle'
const idleSchema = v.strictObject({ minutes: tenantSessionIdleSchema })
const idleResponse = { description: 'Organization session inactivity limit', schema: idleSchema, headers: etagHeader }

export function createTenantSessionSettingsRoutes(kernel: TenantManagementKernel, installationHours: number): readonly HttpRoute[] {
  const { read, mutate } = tenantManagement(kernel, 'tenant:manage', 'session')

  async function current(tx: SqlExecutor, tenantId: string, clientIp: string | null) {
    const settings = await readTenantSecurityPolicy(tx, tenantId, installationHours)
    if (!settings) throw new WfError('tenant.not_found', 'The organization was not found')
    if (!clientMatchesNetwork(settings.policy.ipAllowlist ?? [], clientIp)) {
      throw new WfError('auth.tenant_network_denied', 'Use an approved network to access this organization')
    }
    return settings
  }

  const tag = (tenantId: string, revision: string) => recordTag(['tenant-session-policy', tenantId, revision])
  function renderIdle(tenantId: string, { revision, policy }: Awaited<ReturnType<typeof current>>) {
    return jsonResponse({ minutes: policy.idleTimeoutMinutes ?? null }, 200, {
      'Cache-Control': 'no-store', ETag: tag(tenantId, revision),
    })
  }
  function render(tenantId: string, { revision, policy }: Awaited<ReturnType<typeof current>>) {
    return jsonResponse({ installationHours, hours: policy.sessionTtlHours === installationHours ? null : policy.sessionTtlHours }, 200, {
      'Cache-Control': 'no-store', ETag: tag(tenantId, revision),
    })
  }
  return [{
    path, method: 'get', operationId: 'readTenantSessionPolicy', summary: 'Read the organization session duration',
    authentication: 'required', responses: { 200: response },
    async handler({ clientIp }) {
      return read(async (tx, { tenantId }) => render(tenantId, await current(tx, tenantId, clientIp)))
    },
  }, jsonBodyRoute({
    path, method: 'put', operationId: 'updateTenantSessionPolicy', summary: 'Update the organization session duration',
    authentication: 'required', parameters: [ifMatch], body: input, maxBodyBytes: 512, responses: { 200: response },
  }, ({ request, clientIp }, { hours }) => mutate(async (tx, { tenantId, actor }) => {
    const settings = await current(tx, tenantId, clientIp)
    checkRevision(request, tag(tenantId, settings.revision))
    const result = await writeTenantSessionTtl(tx, { tenantId, actorId: actor.id }, settings.revision, hours, installationHours)
    return render(tenantId, result)
  })), {
    path: idlePath, method: 'get', operationId: 'readTenantSessionIdlePolicy', summary: 'Read the organization session inactivity limit',
    authentication: 'required', responses: { 200: idleResponse },
    async handler({ clientIp }) {
      return read(async (tx, { tenantId }) => renderIdle(tenantId, await current(tx, tenantId, clientIp)))
    },
  }, jsonBodyRoute({
    path: idlePath, method: 'put', operationId: 'updateTenantSessionIdlePolicy', summary: 'Update the organization session inactivity limit',
    authentication: 'required', parameters: [ifMatch], body: idleSchema, maxBodyBytes: 512, responses: { 200: idleResponse },
  }, ({ request, clientIp }, { minutes }) => mutate(async (tx, { tenantId, actor }) => {
    const settings = await current(tx, tenantId, clientIp)
    checkRevision(request, tag(tenantId, settings.revision))
    const result = await writeTenantSessionIdle(tx, { tenantId, actorId: actor.id }, settings.revision, minutes, installationHours)
    return renderIdle(tenantId, result)
  }))]
}

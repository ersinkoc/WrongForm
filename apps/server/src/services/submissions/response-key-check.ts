import { appendAudit, responseKeyCheckSchema } from '@wrongform/kernel'
import type { TenantResponseKeyStore } from '@wrongform/kernel'
import { jsonResponse } from '../../http/json.js'
import type { HttpRoute } from '../../http/route.js'
import { tenantManagement } from '../tenancy/tenant-management.js'
import type { TenantManagementKernel } from '../tenancy/tenant-management.js'

export function createResponseKeyCheckRoute(kernel: TenantManagementKernel, keys: Pick<TenantResponseKeyStore, 'checkCurrent'>): HttpRoute {
  const { mutate } = tenantManagement(kernel, 'tenant:manage', 'session')
  return {
    method: 'post', path: '/api/v1/tenant/response-encryption/check', operationId: 'checkTenantResponseKey',
    summary: 'Check the organization’s active response encryption key', authentication: 'required',
    responses: { 200: { description: 'Active response key status', schema: responseKeyCheckSchema } },
    async handler() {
      return mutate(async (tx, { tenantId, actor }) => {
        const result = await keys.checkCurrent(tx, tenantId)
        await appendAudit(tx, { tenantId, actor: { type: 'user', id: actor.id }, subject: { type: 'tenant', id: tenantId },
          action: 'submission.encryption_key_checked', data: result })
        return jsonResponse(result, 200, { 'Cache-Control': 'no-store' })
      })
    },
  }
}

export function createResponseKeyInitializationRoute(kernel: TenantManagementKernel, keys: Pick<TenantResponseKeyStore, 'initialize'>): HttpRoute {
  const { mutate } = tenantManagement(kernel, 'tenant:manage', 'session')
  return {
    method: 'post', path: '/api/v1/tenant/response-encryption/initialize', operationId: 'initializeTenantResponseKey',
    summary: 'Prepare the organization’s first local response encryption key', authentication: 'required',
    responses: { 200: { description: 'Active response key status', schema: responseKeyCheckSchema } },
    async handler() {
      return mutate(async (tx, { tenantId, actor }) => {
        const { version, created } = await keys.initialize(tx, tenantId)
        if (created) await appendAudit(tx, {
          tenantId, actor: { type: 'user', id: actor.id }, subject: { type: 'tenant', id: tenantId },
          action: 'submission.encryption_key_initialized', data: { version },
        })
        return jsonResponse({ status: 'ready', version }, 200, { 'Cache-Control': 'no-store' })
      })
    },
  }
}

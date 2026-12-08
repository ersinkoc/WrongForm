import { runTenantScript } from '@wrongform/script-sandbox'
import { previewTenantScript, tenantScriptPreviewResult } from '../../api/schemas/tenant-scripts.js'
import { jsonBodyRoute, jsonResponse } from '../../http/json.js'
import type { HttpRequest } from '../../http/route.js'
import type { ManagementScope, TenantManagement } from '../tenancy/tenant-management.js'

const windowMs = 60_000

export async function limitScriptChecks(consume: HttpRequest['consumeRateLimit'], { tenantId, actor }: ManagementScope) {
  await consume({ namespace: 'tenant-script-preview-user', subject: tenantId + ':' + actor.id, limit: 10, windowMs })
  await consume({ namespace: 'tenant-script-preview-tenant', subject: tenantId, limit: 30, windowMs })
}

export function createTenantScriptPreviewRoute(read: TenantManagement['read']) {
  return jsonBodyRoute({
    path: '/api/v1/tenant/scripts/preview', method: 'post', operationId: 'previewTenantScript',
    summary: 'Test a script with scratch JSON', authentication: 'required', body: previewTenantScript,
    // Source and JSON may both use six-byte JSON escape sequences.
    maxBodyBytes: 600 * 1_024,
    responses: { 200: { description: 'Script preview outcome', schema: tenantScriptPreviewResult } },
  }, async ({ consumeRateLimit }, input) => {
    const scope = await read(async (_tx, scope) => scope)
    await limitScriptChecks(consumeRateLimit, scope)
    const result = await runTenantScript(input)
    return jsonResponse(result, 200, { 'Cache-Control': 'no-store' })
  })
}

import { appendAudit, WfError } from '@wrongform/kernel'
import { checkTenantScript } from '@wrongform/script-sandbox'
import { activateScriptVersionSchema, scriptId, scriptSummary } from '../../api/schemas/tenant-scripts.js'
import { jsonBodyRoute, jsonResponse } from '../../http/json.js'
import { checkRevision, etagHeader, ifMatch } from '../tenancy/record-revision.js'
import type { TenantManagement } from '../tenancy/tenant-management.js'
import { loadScript, loadScriptVersion } from './draft-records.js'
import { limitScriptChecks } from './preview-route.js'

export function createTenantScriptActivationRoute({ read, mutate }: TenantManagement) {
  return jsonBodyRoute({
    path: '/api/v1/tenant/scripts/{id}/activation', method: 'post', operationId: 'activateTenantScriptVersion',
    summary: 'Activate an immutable script version', authentication: 'required', body: activateScriptVersionSchema, maxBodyBytes: 1_024,
    parameters: [{ name: 'id', in: 'path', required: true, schema: scriptId }, ifMatch],
    responses: { 200: { description: 'Active organization script version', schema: scriptSummary, headers: etagHeader } },
  }, async ({ request, params, consumeRateLimit }, { version }) => {
    const id = scriptId.parse(params.id)
    const candidate = await read(async (tx, scope) => {
      const current = await loadScript(tx, scope.tenantId, id)
      checkRevision(request, current.etag)
      if (current.body.status === 'archived') throw new WfError('conflict.tenant_script_archived', 'The organization script is archived')
      const pending = current.body.activeVersion === version ? null : await loadScriptVersion(tx, scope.tenantId, id, version)
      return { current, scope, pending }
    })
    const respond = ({ body, etag }: typeof candidate.current) => jsonResponse(body, 200, { 'Cache-Control': 'no-store', ETag: etag })
    if (!candidate.pending) return respond(candidate.current)

    await limitScriptChecks(consumeRateLimit, candidate.scope)
    const checked = await checkTenantScript(candidate.pending.source)
    if (!checked.ok) {
      if (checked.code === 'sandbox_unavailable') throw new WfError('plugin.unavailable', 'The script runtime is unavailable')
      throw new WfError('validation.tenant_script_source', 'The script must provide a valid default function')
    }
    const saved = await mutate(async (tx, { tenantId, actor }, _allowed, authority) => {
      const current = await loadScript(tx, tenantId, id)
      checkRevision(request, current.etag)
      await tx.query(`UPDATE core.tenant_scripts SET status = 'active', active_version = $3, updated_at = clock_timestamp()
        WHERE tenant_id = $1 AND id = $2`, [tenantId, id, version])
      await appendAudit(authority, {
        tenantId, actor: { type: actor.kind, id: actor.id }, action: 'tenant.script_activated',
        subject: { type: 'tenant_script', id }, data: { kind: current.body.kind, version },
      })
      return loadScript(tx, tenantId, id)
    })
    return respond(saved)
  })
}

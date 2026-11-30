import { WfError } from '@wrongform/kernel'
import type { WrongformKernel } from '@wrongform/kernel'
import { approvedPluginSchema, approvePluginSchema, pluginId, pluginInstallationsPage } from '../../api/schemas/platform-plugins.js'
import { jsonBodyRoute, jsonResponse } from '../../http/json.js'
import type { HttpRoute } from '../../http/route.js'
import { page, pagination, paging } from '../tenancy/pagination.js'
import { noStore, platformPath } from '../tenancy/platform-records.js'

const path = `${platformPath}/plugins` as const

export function createPlatformPluginRoutes(kernel: Pick<WrongformKernel, 'events' | 'requests' | 'pluginInstallations'>): readonly HttpRoute[] {
  const { pluginInstallations, events: { outbox } } = kernel
  if (!pluginInstallations || !outbox) throw new WfError('plugin.inventory_unavailable', 'The plugin inventory is not configured')

  return [{
    path, method: 'get', operationId: 'listPlatformPlugins', summary: 'List installed plugin candidates', authentication: 'platform', parameters: paging,
    responses: { 200: { description: 'Plugin installation page', schema: pluginInstallationsPage } },
    async handler({ request }) {
      const { limit, after } = pagination(request, 'platform-plugins', pluginId)
      const rows = await pluginInstallations.list(after, limit + 1)
      const items = pluginInstallationsPage.shape.items.parse(rows)
      return jsonResponse(page('platform-plugins', items, limit), 200, noStore)
    },
  }, jsonBodyRoute({
    path: `${path}/{id}/approve-permissions`, method: 'post', operationId: 'approvePlatformPluginPermissions', summary: 'Approve the current plugin candidate',
    authentication: 'platform', parameters: [{ name: 'id', in: 'path', required: true, schema: pluginId }], body: approvePluginSchema, maxBodyBytes: 256,
    responses: { 202: { description: 'Approval saved for next startup', schema: approvedPluginSchema } },
  }, async ({ params }, { candidate }) => {
    const id = pluginId.parse(params.id)
    const { actor, tenantId, now, requestId } = kernel.requests.require()
    if (tenantId !== null || actor?.kind !== 'user') throw new WfError('auth.forbidden', 'A platform session is required')
    await pluginInstallations.approve(id, candidate, async (tx, version) => {
      await outbox.bind(tx, { actor, tenantId, now, requestId }).emit('plugin.permissions_approved', { pluginId: id, version }, { subject: { type: 'plugin', id } })
    })
    return jsonResponse({ restartRequired: true }, 202, noStore)
  })]
}

import { v } from '@oxog/vld'
import { can, inboxActionNameSchema, pluginIdSchema, textSchema, WfError } from '@wrongform/kernel'
import type { WrongformKernel } from '@wrongform/kernel'
import { formIdSchema } from '../../api/schemas/forms.js'
import { submissionIdsSchema } from '../../api/schemas/submissions.js'
import { jsonBodyRoute, jsonResponse } from '../../http/json.js'
import type { HttpParameter, HttpRoute } from '../../http/route.js'
import { requireFormPermission, withFormScope } from '../forms/form-access.js'
import { loadForm } from '../forms/form-records.js'
import { setSubmissionQueryTimeout } from './query-compiler.js'

type ActionKernel = Pick<WrongformKernel, 'events' | 'requests' | 'registries' | 'enabledTenantPlugins'>
const base = '/api/v1/forms/{id}/inbox-actions'
const detailsPath = `${base}/{pluginId}/{actionName}` as const
const formParameter: HttpParameter = { in: 'path', name: 'id', required: true, schema: formIdSchema }
const scope = v.enum(['single', 'bulk', 'both'])
const input = v.strictObject({
  ids: submissionIdsSchema, mode: v.enum(['single', 'bulk']), params: v.unknown().exactOptional(),
})
const paramsDefinition = v.record(v.string(), v.unknown())
const item = v.strictObject({
  pluginId: pluginIdSchema, name: inboxActionNameSchema, label: textSchema, icon: v.string(), scope,
  paramsSchema: paramsDefinition.exactOptional(),
})
const actions = v.strictObject({ items: v.array(item) })
const result = v.strictObject({ message: textSchema.exactOptional() })
const noStore = { 'Cache-Control': 'no-store' }

function describeParams(describe: (() => unknown) | undefined) {
  if (!describe) return
  try { return paramsDefinition.safeParse(describe()).data } catch { return }
}

export function createInboxActionRoutes(kernel: ActionKernel): readonly HttpRoute[] {
  const withScope = withFormScope(kernel)
  return [{
    path: base, method: 'get', operationId: 'listInboxActions', summary: 'List available response actions',
    authentication: 'required', parameters: [formParameter],
    responses: { 200: { description: 'Permitted inbox actions', schema: actions } },
    async handler({ params }) {
      const id = formIdSchema.parse(params.id)
      const list = await withScope(async (tx, current) => {
        await setSubmissionQueryTimeout(tx)
        const form = await loadForm(tx, current, id, 'submissions:read')
        const pluginIds = [...await kernel.enabledTenantPlugins(current.tenantId, tx)]
        return kernel.registries.inboxActions.list({ pluginIds })
          .filter(action => can(current.permissions, action.permission, { workspaceId: form.workspaceId }))
      })
      return jsonResponse(actions.parse({ items: list.map(action => {
        const { pluginId, name, label, icon, scope: actionScope } = action
        const paramsSchema = describeParams(action.describeParams)
        return { pluginId, name, label, icon, scope: actionScope, ...(paramsSchema && { paramsSchema }) }
      }) }), 200, noStore)
    },
  }, jsonBodyRoute({
    path: detailsPath, method: 'post', operationId: 'runInboxAction', summary: 'Run a permitted response action',
    authentication: 'required', parameters: [formParameter,
      { in: 'path', name: 'pluginId', required: true, schema: pluginIdSchema },
      { in: 'path', name: 'actionName', required: true, schema: inboxActionNameSchema }],
    body: input, maxBodyBytes: 32_768,
    responses: { 200: { description: 'Inbox action result', schema: result } },
  }, async ({ params }, selection) => {
    const id = formIdSchema.parse(params.id)
    const plugin = pluginIdSchema.parse(params.pluginId)
    const name = inboxActionNameSchema.parse(params.actionName)
    const prepared = await withScope(async (tx, current) => {
      await setSubmissionQueryTimeout(tx)
      const form = await loadForm(tx, current, id, 'submissions:read')
      const enabled = await kernel.enabledTenantPlugins(current.tenantId, tx)
      const action = enabled.has(plugin) ? kernel.registries.inboxActions.get(`${plugin}/${name}`) : undefined
      if (!action) throw new WfError('inbox_actions.not_found', 'The inbox action was not found')
      requireFormPermission(current, action.permission, form.workspaceId)
      if ((action.scope !== 'both' && action.scope !== selection.mode) || (selection.mode === 'single' && selection.ids.length !== 1)) {
        throw new WfError('validation.inbox_action_scope', 'The action does not support this response selection')
      }
      const ids = await tx.query(`
        SELECT s.id FROM core.submissions s
        WHERE s.tenant_id = $1 AND s.form_id = $2 AND s.id = ANY($3::text[]) AND s.deleted_at IS NULL
      `, [current.tenantId, id, selection.ids])
      if (ids.length !== selection.ids.length) throw new WfError('submissions.not_found', 'A selected response was not found')
      return { action, permissions: current.permissions }
    })
    const response = await kernel.requests.run({ ...kernel.requests.require(), permissions: prepared.permissions },
      () => prepared.action.execute(selection.ids, selection.params ?? null))
    return jsonResponse(result.parse(response), 200, noStore)
  })]
}

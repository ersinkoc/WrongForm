import { v } from '@oxog/vld'
import { WfError } from '@wrongform/kernel'
import type { TenantContentReader, WrongformKernel } from '@wrongform/kernel'
import { revisionQuerySchema, revisionSchema } from '../../api/schemas/drafts.js'
import { formIdSchema } from '../../api/schemas/forms.js'
import { runtimeScriptSourceSchema } from '../../api/schemas/tenant-scripts.js'
import { jsonResponse } from '../../http/json.js'
import type { HttpRequest, HttpRoute } from '../../http/route.js'
import { inspectDraftSchema } from '../builder-catalog/draft-check.js'
import { loadDraft } from '../drafts/draft-history.js'
import { requireFormPermission, requireFormWorkspace, withFormReadScope } from '../forms/form-access.js'
import { activeDraftFunctions, activeDraftValidators, referencedDraftValidators } from './draft-functions.js'
import { readPublishedTenantScripts } from './published-functions.js'

type PreviewKernel = Pick<WrongformKernel, 'requests' | 'events' | 'registries' | 'enabledTenantPlugins'>
const previewDocument = /^\/admin\/forms\/([^/]+)\/builder\/preview\/?$/u
const response = v.strictObject({
  rev: revisionSchema,
  scripts: v.array(runtimeScriptSourceSchema), validatorScripts: v.array(runtimeScriptSourceSchema).exactOptional(),
})

export function createAdminDraftScriptPreview(kernel: PreviewKernel, content?: Pick<TenantContentReader, 'read'>) {
  const withScope = withFormReadScope(kernel, content)

  async function resolve(formId: string, expectedRev?: number) {
    if (kernel.requests.require().actor?.kind !== 'user') throw new WfError('auth.forbidden', 'A user session is required for draft preview')
    return withScope(async (tx, scope, authority) => {
      const { schema, rev, workspaceId } = await loadDraft(tx, scope, formId)
      if (tx === authority) requireFormPermission(scope, 'forms:edit', workspaceId)
      else await requireFormWorkspace(authority, scope, 'forms:edit', workspaceId)
      if (expectedRev !== undefined && expectedRev !== rev) throw new WfError('conflict.stale', 'The form draft has changed')
      const functions = await activeDraftFunctions(tx, scope.tenantId)
      const selected: Record<string, unknown> = {}
      if (functions.size > 0) {
        const enabled = await kernel.enabledTenantPlugins(scope.tenantId, authority)
        const { scripts } = inspectDraftSchema(schema, kernel.registries, enabled, functions)
        for (const name of scripts) {
          const entry = functions.get(name)
          if (entry) selected[name] = entry.revision
        }
      }
      const referenced = referencedDraftValidators(schema)
      if (referenced.size > 0) {
        const validators = await activeDraftValidators(tx, scope.tenantId)
        for (const id of referenced) {
          const revision = validators.get(id)
          if (revision) selected[id] = revision
        }
      }
      if (expectedRev === undefined) return { rev, enabled: Object.keys(selected).length > 0, sources: { functions: [], validators: [] } }
      return { rev, enabled: false, sources: await readPublishedTenantScripts(tx, scope.tenantId, selected) }
    })
  }

  const route: HttpRoute = {
    path: '/api/v1/forms/{id}/draft/preview-functions', method: 'get', operationId: 'readAdminDraftPreviewFunctions',
    summary: 'Read functions used by the current draft preview', authentication: 'required',
    parameters: [{ in: 'path', name: 'id', required: true, schema: formIdSchema },
      { in: 'query', name: 'rev', required: true, schema: revisionQuerySchema }],
    responses: { 200: { description: 'Current draft preview functions', schema: response }, 409: { description: 'The current draft revision changed' } },
    async handler({ request, params }) {
      const fetchSite = request.headers.get('sec-fetch-site')
      if (fetchSite === 'cross-site' || fetchSite === 'same-site') throw new WfError('auth.forbidden', 'The request must use the application origin')
      const expectedRev = Number(revisionQuerySchema.parse(new URL(request.url).searchParams.get('rev')))
      const { rev, sources } = await resolve(formIdSchema.parse(params.id), expectedRev)
      return jsonResponse({ rev, scripts: sources.functions,
        ...(sources.validators.length > 0 && { validatorScripts: sources.validators }) }, 200, { 'Cache-Control': 'no-store' })
    },
  }
  return {
    route,
    async canRun({ request, customDomain }: HttpRequest) {
      const { actor, tenantId } = kernel.requests.require()
      if (!tenantId || actor?.kind !== 'user' || customDomain) return false
      const { pathname, searchParams } = new URL(request.url)
      const organization = searchParams.get('organization')
      if (organization !== null && organization !== tenantId) return false
      const formId = formIdSchema.safeParse(previewDocument.exec(pathname)?.[1])
      if (!formId.success) return false
      try { return (await resolve(formId.data)).enabled }
      catch (error) {
        if (error instanceof WfError && ['forms.not_found', 'workspace.not_found', 'tenant.not_found', 'auth.forbidden',
          'tenant.suspended', 'db.tenant_target_unavailable'].includes(error.code)) return false
        throw error
      }
    },
  }
}

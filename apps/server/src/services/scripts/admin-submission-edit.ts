import { v } from '@oxog/vld'
import { WfError } from '@wrongform/kernel'
import type { TenantContentReader, WrongformKernel } from '@wrongform/kernel'
import { formIdSchema } from '../../api/schemas/forms.js'
import { submissionIdSchema } from '../../api/schemas/submissions.js'
import { runtimeScriptSourceSchema } from '../../api/schemas/tenant-scripts.js'
import { submissionEditDocument } from '../../http/admin-spa.js'
import { jsonResponse } from '../../http/json.js'
import type { HttpRequest, HttpRoute } from '../../http/route.js'
import { withFormReadScope } from '../forms/form-access.js'
import { readSubmissionEditScriptScope } from '../submissions/edit-scope.js'
import { readPublishedTenantScripts } from './published-functions.js'

const versionIdSchema = v.string().regex(/^fv_[0-9A-HJKMNP-TV-Z]{26}$/u)
const response = v.strictObject({
  versionId: versionIdSchema,
  scripts: v.array(runtimeScriptSourceSchema), validatorScripts: v.array(runtimeScriptSourceSchema).exactOptional(),
})

export function createAdminSubmissionScriptEdit(kernel: Pick<WrongformKernel, 'events' | 'requests'>, content?: Pick<TenantContentReader, 'read'>) {
  const withScope = withFormReadScope(kernel, content)

  function resolve(formId: string, id: string, expectedVersion?: string) {
    if (kernel.requests.require().actor?.kind !== 'user') throw new WfError('auth.forbidden', 'A user session is required for response editing')
    return withScope(async (tx, scope, authority) => {
      const { scriptLock, versionId } = await readSubmissionEditScriptScope(tx, scope, formId, id, authority)
      if (expectedVersion === undefined) return { versionId, enabled: Boolean(scriptLock && Object.keys(scriptLock).length), sources: { functions: [], validators: [] } }
      if (versionId !== expectedVersion) throw new WfError('conflict.stale', 'The response publication has changed')
      return { versionId, enabled: false, sources: await readPublishedTenantScripts(tx, scope.tenantId, scriptLock) }
    })
  }

  const route: HttpRoute = {
    path: '/api/v1/forms/{formId}/submissions/{id}/edit-functions', method: 'get', operationId: 'readAdminSubmissionEditFunctions',
    summary: 'Read functions in the response’s original publication', authentication: 'required',
    parameters: [{ in: 'path', name: 'formId', required: true, schema: formIdSchema },
      { in: 'path', name: 'id', required: true, schema: submissionIdSchema }, { in: 'query', name: 'version', required: true, schema: versionIdSchema }],
    responses: { 200: { description: 'Functions fixed to the response publication', schema: response }, 409: { description: 'The response publication changed' } },
    async handler({ request, params }) {
      const fetchSite = request.headers.get('sec-fetch-site')
      if (fetchSite === 'cross-site' || fetchSite === 'same-site') throw new WfError('auth.forbidden', 'The request must use the application origin')
      const expectedVersion = versionIdSchema.parse(new URL(request.url).searchParams.get('version'))
      const { versionId, sources } = await resolve(formIdSchema.parse(params.formId), submissionIdSchema.parse(params.id), expectedVersion)
      return jsonResponse({ versionId, scripts: sources.functions,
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
      const matches = submissionEditDocument.exec(pathname)
      const form = formIdSchema.safeParse(matches?.[1])
      const submission = submissionIdSchema.safeParse(matches?.[2])
      if (!form.success || !submission.success) return false
      try { return (await resolve(form.data, submission.data)).enabled }
      catch (error) {
        if (error instanceof WfError && ['submissions.not_found', 'workspace.not_found', 'tenant.not_found', 'auth.forbidden',
          'tenant.suspended', 'db.tenant_target_unavailable'].includes(error.code)) return false
        throw error
      }
    },
  }
}

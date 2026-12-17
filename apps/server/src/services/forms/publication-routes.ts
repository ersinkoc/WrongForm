import { formRestoreResultSchema, restoreFormSchema } from '@wrongform/builder-core'
import type { FormPublicationInput } from '@wrongform/builder-core'
import type { TenantContentRouter, WrongformKernel } from '@wrongform/kernel'
import { formPublicationSchema, publishFormSchema } from '../../api/schemas/form-publication.js'
import { formIdSchema } from '../../api/schemas/forms.js'
import { jsonBodyRoute, jsonResponse } from '../../http/json.js'
import type { HttpRoute } from '../../http/route.js'
import { createDraftService } from '../drafts/draft-service.js'
import { idempotencyKey, replayCreation } from '../tenancy/creation-requests.js'
import { requireFormWorkspace, withFormScope } from './form-access.js'
import { loadForm } from './form-records.js'
import { publishForm } from './publish.js'
import { createFormVersionRoutes } from './version-routes.js'

type PublicationKernel = Pick<WrongformKernel, 'requests' | 'events' | 'hooks' | 'registries' | 'enabledTenantPlugins'>

export function createFormPublisher(kernel: PublicationKernel, maximumNewRuleDays?: number,
  router?: Partial<Pick<TenantContentRouter, 'write'>>) {
  const withScope = withFormScope(kernel, router)
  return (formId: string, input: FormPublicationInput, key: string | null) =>
    withScope(async (tx, scope, authority) => {
      if (key !== null) {
        const form = await loadForm(tx, scope, formId, 'forms:publish')
        if (tx !== authority) await requireFormWorkspace(authority, scope, 'forms:publish', form.workspaceId)
      }
      return replayCreation(tx, { tenantId: scope.tenantId, actorId: scope.actor.id, operation: 'form.publish' },
        key, [formId, input.expectedDraftRev ?? null, input.notes ?? null], formPublicationSchema,
        () => publishForm(tx, scope, kernel, formId, input, maximumNewRuleDays, authority))
    })
}

export function createFormPublicationRoutes(kernel: PublicationKernel,
  maximumNewRuleDays?: number, router?: Pick<TenantContentRouter, 'read'> & Partial<Pick<TenantContentRouter, 'write'>>): readonly HttpRoute[] {
  const publish = createFormPublisher(kernel, maximumNewRuleDays, router)
  const drafts = createDraftService(kernel, router)
  return [jsonBodyRoute({
    path: '/api/v1/forms/{id}/publish', method: 'post', operationId: 'publishForm', summary: 'Publish an immutable version of the saved draft',
    authentication: 'required', maxBodyBytes: 16_384, body: publishFormSchema, parameters: [
      { in: 'path', name: 'id', required: true, schema: formIdSchema }, idempotencyKey,
    ],
    responses: { 201: { description: 'Published form version', schema: formPublicationSchema } },
  }, async ({ request, params }, input) => {
    const formId = formIdSchema.parse(params.id)
    const result = await publish(formId, input, request.headers.get('idempotency-key'))
    return jsonResponse(result, 201, { 'Cache-Control': 'no-store' })
  }), jsonBodyRoute({
    path: '/api/v1/forms/{id}/restore', method: 'post', operationId: 'restoreFormVersion', summary: 'Restore a published version into the draft',
    authentication: 'required', maxBodyBytes: 2_048, body: restoreFormSchema, parameters: [
      { in: 'path', name: 'id', required: true, schema: formIdSchema }, idempotencyKey,
    ],
    responses: { 200: { description: 'Current draft revision after the operation', schema: formRestoreResultSchema } },
  }, async ({ request, params }, input) => {
    const id = formIdSchema.parse(params.id)
    const result = await drafts.restoreVersion(id, input, request.headers.get('idempotency-key'))
    return jsonResponse(result, 200, { 'Cache-Control': 'no-store' })
  }), ...createFormVersionRoutes(kernel, router)]
}

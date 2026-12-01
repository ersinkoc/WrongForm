import type { WrongformKernel } from '@wrongform/kernel'
import { formPublicationSchema, publishFormSchema } from '../../api/schemas/form-publication.js'
import { formIdSchema } from '../../api/schemas/forms.js'
import { jsonBodyRoute, jsonResponse } from '../../http/json.js'
import type { HttpRoute } from '../../http/route.js'
import { idempotencyKey, replayCreation } from '../tenancy/creation-requests.js'
import { withFormScope } from './form-access.js'
import { loadForm } from './form-records.js'
import { publishForm } from './publish.js'
import { createFormVersionRoutes } from './version-routes.js'

export function createFormPublicationRoutes(kernel: Pick<WrongformKernel, 'requests' | 'events' | 'hooks' | 'registries'>): readonly HttpRoute[] {
  const withScope = withFormScope(kernel)
  return [jsonBodyRoute({
    path: '/api/v1/forms/{id}/publish', method: 'post', operationId: 'publishForm', summary: 'Publish an immutable version of the saved draft',
    authentication: 'required', maxBodyBytes: 16_384, body: publishFormSchema, parameters: [
      { in: 'path', name: 'id', required: true, schema: formIdSchema }, idempotencyKey,
    ],
    responses: { 201: { description: 'Published form version', schema: formPublicationSchema } },
  }, async ({ request, params }, input) => {
    const formId = formIdSchema.parse(params.id)
    const key = request.headers.get('idempotency-key')
    const result = await withScope(async (tx, scope) => {
      if (key !== null) await loadForm(tx, scope, formId, 'forms:publish')
      return replayCreation(tx, { tenantId: scope.tenantId, actorId: scope.actor.id, operation: 'form.publish' },
        key, [formId, input.expectedDraftRev ?? null, input.notes ?? null], formPublicationSchema,
        () => publishForm(tx, scope, kernel, formId, input))
    })
    return jsonResponse(result, 201, { 'Cache-Control': 'no-store' })
  }), ...createFormVersionRoutes(kernel)]
}

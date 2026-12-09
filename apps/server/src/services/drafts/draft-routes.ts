import type { TenantContentRouter, WrongformKernel } from '@wrongform/kernel'
import { draftHistorySchema, draftReceiptSchema, draftRequestSchema, draftResponseSchema, revisionQuerySchema } from '../../api/schemas/drafts.js'
import { formIdSchema } from '../../api/schemas/forms.js'
import { jsonBodyRoute, jsonResponse } from '../../http/json.js'
import type { HttpParameter, HttpRoute } from '../../http/route.js'
import { idempotencyKey } from '../tenancy/creation-requests.js'
import { createDraftService } from './draft-service.js'

const id: HttpParameter = { in: 'path', name: 'id', required: true, schema: formIdSchema }
const since: HttpParameter = { in: 'query', name: 'sinceRev', required: true, schema: revisionQuerySchema }
const noStore = { 'Cache-Control': 'no-store' }

export function createDraftRoutes(kernel: Pick<WrongformKernel, 'requests' | 'events' | 'registries' | 'hooks' | 'enabledTenantPlugins'>,
  router?: Pick<TenantContentRouter, 'read'> & Partial<Pick<TenantContentRouter, 'write'>>): readonly HttpRoute[] {
  const drafts = createDraftService(kernel, router)
  return [{
    path: '/api/v1/forms/{id}/draft', method: 'get', operationId: 'getFormDraft', summary: 'Read the current draft',
    authentication: 'required', parameters: [id], responses: { 200: { description: 'Current form draft', schema: draftResponseSchema } },
    async handler({ params }) {
      return jsonResponse(await drafts.getDraft(formIdSchema.parse(params.id)), 200, noStore)
    },
  }, {
    path: '/api/v1/forms/{id}/ops', method: 'get', operationId: 'getFormOps', summary: 'Read operations after a draft revision',
    authentication: 'required', parameters: [id, since], responses: {
      200: { description: 'Contiguous form history', schema: draftHistorySchema },
      409: { description: 'The current draft must be fetched again' },
    },
    async handler({ request, params }) {
      const revision = revisionQuerySchema.parse(new URL(request.url).searchParams.get('sinceRev'))
      return jsonResponse(await drafts.getOps(formIdSchema.parse(params.id), Number(revision)), 200, noStore)
    },
  }, jsonBodyRoute({
    path: '/api/v1/forms/{id}/ops', method: 'post', operationId: 'submitFormOps', summary: 'Submit an atomic draft transaction',
    authentication: 'required', parameters: [id, idempotencyKey], body: draftRequestSchema, maxBodyBytes: 1_048_576,
    responses: {
      200: { description: 'Transaction receipt', schema: draftReceiptSchema },
      409: { description: 'Conflicting identity, operation or revision' },
    },
  }, async ({ request, params }, body) => jsonResponse(
    await drafts.submitTransaction(formIdSchema.parse(params.id), body, request.headers.get('idempotency-key')), 200, noStore,
  ))]
}

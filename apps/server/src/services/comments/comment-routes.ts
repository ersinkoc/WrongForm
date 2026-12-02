import type { WrongformKernel } from '@wrongform/kernel'
import {
  commentIdSchema, createFormCommentSchema, formCommentPageSchema, formCommentSchema, updateFormCommentSchema,
} from '@wrongform/builder-core'
import { formIdSchema } from '../../api/schemas/forms.js'
import { jsonBodyRoute, jsonResponse } from '../../http/json.js'
import type { HttpParameter, HttpRoute } from '../../http/route.js'
import { loadDraft } from '../drafts/draft-history.js'
import { requireFormPermission, withFormScope } from '../forms/form-access.js'
import { idempotencyKey, replayCreation } from '../tenancy/creation-requests.js'
import { page, pagination, paging } from '../tenancy/pagination.js'
import { createComment, listComments, resolveComment } from './comment-records.js'

const path = '/api/v1/forms/{id}/comments'
const form: HttpParameter = { in: 'path', name: 'id', required: true, schema: formIdSchema }
const comment: HttpParameter = { in: 'path', name: 'cid', required: true, schema: commentIdSchema }
const parent: HttpParameter = { in: 'query', name: 'parentId', required: false, schema: commentIdSchema }
const noStore = { 'Cache-Control': 'no-store' }

export function createFormCommentRoutes(kernel: Pick<WrongformKernel, 'requests' | 'events'>): readonly HttpRoute[] {
  const withScope = withFormScope(kernel)
  return [{
    path, method: 'get', operationId: 'listFormComments', summary: 'List form threads or replies', authentication: 'required',
    parameters: [form, ...paging, parent], responses: { 200: { description: 'Comment page', schema: formCommentPageSchema } },
    async handler({ request, params }) {
      const id = formIdSchema.parse(params.id)
      const parentId = new URL(request.url).searchParams.get('parentId')
      const collection = `${id}-${parentId ?? 'roots'}`
      const { limit, after } = pagination(request, collection, commentIdSchema)
      const rows = await withScope(async (tx, scope) => {
        const { schema } = await loadDraft(tx, scope, id)
        return listComments(tx, scope.tenantId, id, schema, parentId, after, limit)
      })
      return jsonResponse(page(collection, rows, limit), 200, noStore)
    },
  }, jsonBodyRoute({
    path, method: 'post', operationId: 'createFormComment', summary: 'Create a thread or reply', authentication: 'required',
    parameters: [form, idempotencyKey], body: createFormCommentSchema, maxBodyBytes: 65_536,
    responses: { 201: { description: 'Created comment', schema: formCommentSchema } },
  }, async ({ request, params }, input) => {
    const id = formIdSchema.parse(params.id)
    const result = await withScope(async (tx, scope) => {
      const { schema, workspaceId } = await loadDraft(tx, scope, id)
      requireFormPermission(scope, 'forms:comment', workspaceId)
      const location = 'parentId' in input ? input.parentId : JSON.stringify(input.anchor ?? null)
      return replayCreation(tx, { tenantId: scope.tenantId, actorId: scope.actor.id, operation: 'form.comment.create' },
        request.headers.get('idempotency-key'), [id, input.body, location], formCommentSchema, () => createComment(tx, scope, id, schema, input))
    })
    return jsonResponse(result, 201, noStore)
  }), jsonBodyRoute({
    path: `${path}/{cid}`, method: 'patch', operationId: 'updateFormComment', summary: 'Resolve or reopen a form thread', authentication: 'required',
    parameters: [form, comment], body: updateFormCommentSchema, maxBodyBytes: 512,
    responses: { 200: { description: 'Updated thread', schema: formCommentSchema } },
  }, async ({ params }, input) => {
    const id = formIdSchema.parse(params.id)
    const cid = commentIdSchema.parse(params.cid)
    const result = await withScope(async (tx, scope) => {
      const { schema, workspaceId } = await loadDraft(tx, scope, id)
      requireFormPermission(scope, 'forms:comment', workspaceId)
      return resolveComment(tx, scope.tenantId, id, cid, schema, input.resolved)
    })
    return jsonResponse(result, 200, noStore)
  })]
}

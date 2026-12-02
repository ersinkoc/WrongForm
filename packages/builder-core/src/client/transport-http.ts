import { Err, Ok } from '@oxog/vld'
import type { Result, v } from '@oxog/vld'
import { createWrongformRequest, csrfFromCookie, WrongformApiError } from '@wrongform/sdk'
import type { WrongformClientOptions } from '@wrongform/sdk'
import { formCommentCountsSchema, formCommentPageSchema, formCommentSchema } from './comment-protocol.js'
import type { CommentTransport } from './comment-protocol.js'
import { builderReceipt, draftCheckResultSchema, draftHistorySchema, draftReceiptSchema, draftResponseSchema } from './draft-protocol.js'
import type { DraftCheckResult } from './draft-protocol.js'
import { formPublicationResponse } from './publication-protocol.js'
import type { FormPublicationInput, FormPublicationResponse } from './publication-protocol.js'
import type { BuilderDraft, BuilderTransport, TransportFailure } from './transport.js'

export interface HttpBuilderTransportOptions extends WrongformClientOptions {
  readonly formId: string
  readonly tenantId: string
}

function browserCsrf(): string | undefined {
  return typeof document === 'undefined' ? undefined : csrfFromCookie(document.cookie)
}

export function createHttpBuilderTransport({ formId, csrfToken = browserCsrf, ...options }: HttpBuilderTransportOptions):
  BuilderTransport & CommentTransport & {
    getDraft(signal: AbortSignal): Promise<Result<BuilderDraft, TransportFailure>>
    checkDraft(signal: AbortSignal): Promise<Result<DraftCheckResult, TransportFailure>>
    publishDraft(input: FormPublicationInput, key: string, signal: AbortSignal): Promise<Result<FormPublicationResponse, TransportFailure>>
  } {
  const send = createWrongformRequest({ ...options, csrfToken })
  const form = `/forms/${encodeURIComponent(formId)}`
  const comments = `${form}/comments`
  async function decode<T>(request: Promise<Response>, schema: v.Schema<T, unknown, unknown>): Promise<Result<T, TransportFailure>> {
    let response: Response
    try {
      response = await request
    } catch (error) {
      if (!(error instanceof WrongformApiError) || error.status >= 500) return Err({ code: 'offline' })
      if (error.status === 409 && error.code === 'conflict.resync_required') return Err({ code: 'resync_required' })
      return Err({ code: 'request_failed', status: error.status, apiCode: error.code,
        ...(error.requestId !== undefined && { requestId: error.requestId }) })
    }
    try {
      const parsed = schema.safeParse(await response.json())
      return parsed.success ? Ok(parsed.data) : Err({ code: 'invalid_response' })
    } catch {
      return Err({ code: 'invalid_response' })
    }
  }
  return {
    getDraft: signal => decode(send(`${form}/draft`, 'GET', undefined, signal), draftResponseSchema),
    checkDraft: signal => decode(send(`${form}/check`, 'POST', undefined, signal), draftCheckResultSchema),
    publishDraft: (input, key, signal) => decode(send(`${form}/publish`, 'POST', input, signal, {
      acceptStatus: 422, headers: { 'Idempotency-Key': key },
    }), formPublicationResponse),
    commentCounts: signal => decode(send(`${comments}/counts`, 'GET', undefined, signal), formCommentCountsSchema),
    listComments: ({ parentId, cursor }, signal) => {
      const query = new URLSearchParams({ ...(parentId && { parentId }), ...(cursor && { cursor }) })
      return decode(send(query.size ? `${comments}?${query}` : comments, 'GET', undefined, signal), formCommentPageSchema)
    },
    createComment: (input, key, signal) =>
      decode(send(comments, 'POST', input, signal, { headers: { 'Idempotency-Key': key } }), formCommentSchema),
    resolveComment: (id, resolved, signal) =>
      decode(send(`${comments}/${encodeURIComponent(id)}`, 'PATCH', { resolved }, signal), formCommentSchema),
    getOps: (sinceRev, signal) =>
      decode(send(`${form}/ops?${new URLSearchParams({ sinceRev: String(sinceRev) })}`, 'GET', undefined, signal), draftHistorySchema),
    async submit({ baseRev, ...tx }, signal) {
      const result = await decode(send(`${form}/ops`, 'POST', { baseRev, tx }, signal), draftReceiptSchema)
      return result.success ? Ok(builderReceipt(result.data)) : result
    },
    subscribe(remoteChanged) {
      const timer = setInterval(remoteChanged, 5_000)
      return () => { clearInterval(timer) }
    },
  }
}

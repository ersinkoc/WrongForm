import { Err, Ok } from '@oxog/vld'
import type { Result, v } from '@oxog/vld'
import { createWrongformRequest, csrfFromCookie, WrongformApiError } from '@wrongform/sdk'
import type { WrongformClientOptions } from '@wrongform/sdk'
import { builderReceipt, draftCheckResultSchema, draftHistorySchema, draftReceiptSchema, draftResponseSchema } from './draft-protocol.js'
import type { DraftCheckResult } from './draft-protocol.js'
import type { BuilderDraft, BuilderTransport, TransportFailure } from './transport.js'

export interface HttpBuilderTransportOptions extends WrongformClientOptions {
  readonly formId: string
  readonly tenantId: string
}

function browserCsrf(): string | undefined {
  return typeof document === 'undefined' ? undefined : csrfFromCookie(document.cookie)
}

export function createHttpBuilderTransport({ formId, csrfToken = browserCsrf, ...options }: HttpBuilderTransportOptions):
  BuilderTransport & {
    getDraft(signal: AbortSignal): Promise<Result<BuilderDraft, TransportFailure>>
    checkDraft(signal: AbortSignal): Promise<Result<DraftCheckResult, TransportFailure>>
  } {
  const send = createWrongformRequest({ ...options, csrfToken })
  const form = `/forms/${encodeURIComponent(formId)}`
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

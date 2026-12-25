import { v } from '@oxog/vld'
import { workflowActionContextSchema, workflowTrackingResponseSchema } from '@wrongform/schema'
import type { RespondentAnalyticsEvent, WorkflowActionContext, WorkflowActionInput, WorkflowTrackingResponse } from '@wrongform/schema'
import type { RespondentEditContext } from '@wrongform/schema/inbox'
import { createWrongformRequest, json, openImagePreview, revision, WrongformApiError } from './request.js'
import type { Revision, WrongformClientOptions } from './request.js'
import { completedRespondentValidation, recoverableRespondentPaymentIntent, respondentBootstrap, respondentMapPlaces, respondentOptions, respondentPaymentIntent, respondentProofChallenge, respondentSubmissionReceipt, respondentTimeLeft, respondentVerification, startedRespondent } from './respondent-schemas.js'
import type { RespondentDraft, RespondentProofChallenge, RespondentSubmissionInput, RespondentTimeLeft, VerificationChannel } from './respondent-schemas.js'

export { localeDirection } from '@wrongform/schema'
export { WrongformApiError } from './request.js'

export type RespondentLocator = { readonly token: string } | { readonly tenantSlug: string; readonly slug: string }

export interface StartRespondentInput {
  readonly link: RespondentLocator
  readonly locale?: string
  readonly prefill?: Readonly<Record<string, string>>
  readonly pow?: RespondentProofChallenge & { readonly nonce: number }
}

export function createRespondentClient(options: Pick<WrongformClientOptions, 'fetch' | 'baseUrl'> = {}) {
  const send = createWrongformRequest(options)
  const collection = '/api/public/v1/sessions'
  const session = (id: string) => `${collection}/${encodeURIComponent(id)}`
  const bearer = (token: string, headers?: Record<string, string>) => ({ headers: { ...headers, Authorization: 'Bearer ' + token } })
  const receiptDocumentPath = (id: string, submissionId: string) => `${session(id)}/receipts/${encodeURIComponent(submissionId)}/document`
  const action = '/api/public/v1/workflow-action'
  const editing = '/api/public/v1/response-edit'
  return {
    readWorkflowAction(token: string, signal?: AbortSignal): Promise<WorkflowActionContext> {
      return json(send(action, 'GET', undefined, signal, bearer(token)), workflowActionContextSchema)
    },
    async submitWorkflowAction(token: string, input: WorkflowActionInput, signal?: AbortSignal): Promise<void> {
      await send(action, 'POST', input, signal, bearer(token))
    },
    async refreshWorkflowAction(locator: string, signal?: AbortSignal): Promise<void> {
      await send(action + '/refresh', 'POST', {}, signal, bearer(locator))
    },
    tracking(token: string, signal?: AbortSignal): Promise<WorkflowTrackingResponse> {
      return json(send('/api/public/v1/response-status', 'GET', undefined, signal, bearer(token)), workflowTrackingResponseSchema)
    },
    async refreshWorkflowTracking(locator: string, signal?: AbortSignal): Promise<void> {
      await send('/api/public/v1/response-status/refresh', 'POST', {}, signal, bearer(locator))
    },
    async authorizeCorrection(token: string, signal?: AbortSignal): Promise<string> {
      const result = await send(editing + '/authorize', 'POST', {}, signal, bearer(token))
      return v.strictObject({ editToken: v.string().regex(/^[A-Za-z0-9_-]{43}\.[A-Za-z0-9_-]{43}$/u) }).parse(await result.json()).editToken
    },
    async refreshCorrection(locator: string, signal?: AbortSignal): Promise<void> {
      await send(editing + '/refresh', 'POST', {}, signal, bearer(locator))
    },
    async readEdit(token: string, signal?: AbortSignal): Promise<Revision<RespondentEditContext>> {
      const { respondentEditContextSchema } = await import('@wrongform/schema/inbox')
      return revision(send(editing, 'GET', undefined, signal, bearer(token)), respondentEditContextSchema)
    },
    editOptions(token: string, input: {
      readonly path: readonly (string | number)[]
      readonly q: string
      readonly values: Readonly<Record<string, unknown>>
    }, etag: string, signal?: AbortSignal) {
      return json(send(editing + '/options', 'POST', input, signal, bearer(token, { 'If-Match': etag })), respondentOptions)
    },
    validateEditField(token: string, input: {
      readonly path: readonly (string | number)[]
      readonly validatorId: string
      readonly values: Readonly<Record<string, unknown>>
    }, etag: string, signal?: AbortSignal) {
      return json(send(editing + '/remote-validate', 'POST', input, signal, bearer(token, { 'If-Match': etag })), completedRespondentValidation)
    },
    async saveEdit(token: string, values: Readonly<Record<string, unknown>>, etag: string, signal?: AbortSignal) {
      const { respondentEditSavedSchema } = await import('@wrongform/schema/inbox')
      return revision(send(editing, 'PUT', { values }, signal, bearer(token, { 'If-Match': etag })), respondentEditSavedSchema)
    },
    async proofChallenge(link: RespondentLocator, formVersion?: string, signal?: AbortSignal) {
      const headers = { ...(formVersion && { 'X-WF-Form-Version': formVersion }),
        ...('token' in link && { Authorization: `Bearer ${link.token}` }) }
      const search = 'token' in link ? '' : `?${new URLSearchParams({ tenantSlug: link.tenantSlug, slug: link.slug })}`
      const result = await send('/api/public/v1/pow/challenge' + search, 'GET', undefined, signal, { headers })
      return respondentProofChallenge.parse(await result.json())
    },
    async start(input: StartRespondentInput, formVersion?: string, signal?: AbortSignal) {
      const result = await send(collection, 'POST', input, signal, formVersion ? { headers: { 'X-WF-Form-Version': formVersion } } : {})
      return startedRespondent.parse(await result.json())
    },
    async recordAnalytics(id: string, token: string, events: readonly RespondentAnalyticsEvent[], keepalive = false) {
      await send(session(id) + '/events', 'POST', { events }, undefined, { ...bearer(token), keepalive })
    },
    async sendVerification(id: string, token: string, channel: VerificationChannel, value: string, signal?: AbortSignal) {
      await send(session(id) + '/verify/' + channel + '/start', 'POST', { value }, signal, bearer(token))
    },
    async checkVerification(id: string, token: string, channel: VerificationChannel, code: string, signal?: AbortSignal) {
      const result = await send(session(id) + '/verify/' + channel + '/check', 'POST', { code }, signal, bearer(token))
      return respondentVerification.parse(await result.json())
    },
    async sendResumeLink(id: string, token: string, email: string, signal?: AbortSignal) {
      await send(session(id) + '/resume-link', 'POST', { email }, signal, bearer(token))
    },
    async refreshResumeLink(locator: string, signal?: AbortSignal) {
      await send(collection + '/resume/refresh', 'POST', { locator }, signal)
    },
    async resume(token: string, signal?: AbortSignal) {
      return startedRespondent.parse(await (await send(collection + '/resume', 'POST', { token }, signal)).json())
    },
    async read(id: string, token: string, signal?: AbortSignal) {
      return respondentBootstrap.parse(await (await send(session(id), 'GET', undefined, signal, bearer(token))).json())
    },
    previewMedia(id: string, token: string, fileId: string, signal?: AbortSignal) {
      const path = `${session(id)}/media/${encodeURIComponent(fileId)}/url`
      return openImagePreview(send(path, 'GET', undefined, signal, bearer(token, { 'X-WF-Media-Transport': 'stream' })),
        options.fetch ?? globalThis.fetch, signal)
    },
    async readMapTile(id: string, token: string, tile: { readonly z: number; readonly x: number; readonly y: number }, signal?: AbortSignal) {
      return (await send(session(id) + '/map/tile', 'POST', tile, signal, bearer(token))).blob()
    },
    async searchMap(id: string, token: string, text: string, signal?: AbortSignal) {
      return respondentMapPlaces.parse(await (await send(session(id) + '/map/search', 'POST', { text }, signal, bearer(token))).json()).places
    },
    async validateRemote(id: string, token: string, input: {
      readonly validatorId: string
      readonly path: readonly (string | number)[]
      readonly params: Readonly<Record<string, unknown>>
    }, signal?: AbortSignal) {
      const result = await send(session(id) + '/remote-validate', 'POST', input, signal, bearer(token))
      return completedRespondentValidation.parse(await result.json())
    },
    async readOptions(id: string, token: string, sourceId: string, path: readonly (string | number)[],
      params: Readonly<Record<string, unknown>>, signal?: AbortSignal) {
      const source = sourceId.split('/').map(encodeURIComponent).join('/')
      const result = await send(session(id) + '/data-sources/' + source, 'POST', { path, params }, signal, bearer(token))
      return respondentOptions.parse(await result.json())
    },
    async searchDatasetOptions(id: string, token: string, input: {
      readonly path: readonly (string | number)[]
      readonly q: string
      readonly values: Readonly<Record<string, unknown>>
    }, signal?: AbortSignal) {
      const result = await send(session(id) + '/data-sources/core/dataset', 'POST', input, signal, bearer(token))
      return respondentOptions.parse(await result.json())
    },
    async setLocale(id: string, token: string, locale: string, signal?: AbortSignal) {
      const result = await send(session(id) + '/locale', 'PATCH', { locale }, signal, bearer(token))
      return respondentBootstrap.parse(await result.json())
    },
    async submit(id: string, token: string, input: RespondentSubmissionInput, key?: string, signal?: AbortSignal) {
      const headers = { ...bearer(token).headers, ...(key && { 'Idempotency-Key': key }) }
      const result = await send(session(id) + '/submit', 'POST', input, signal, { headers })
      const parsed = respondentSubmissionReceipt.safeParse(await result.json().catch(() => null))
      if (!parsed.success) throw new WrongformApiError(result.status, 'http.invalid_response')
      return parsed.data
    },
    createPaymentIntent(id: string, token: string, values: RespondentSubmissionInput['values'], signal?: AbortSignal) {
      return json(send(session(id) + '/payments/intent', 'POST', { values }, signal, bearer(token)), respondentPaymentIntent)
    },
    createOrRecoverPaymentIntent(id: string, token: string, values: RespondentSubmissionInput['values'], signal?: AbortSignal) {
      return json(send(session(id) + '/payments/intent', 'POST', { values, recoverCompleted: true }, signal, bearer(token)), recoverableRespondentPaymentIntent)
    },
    async receiptDocument(id: string, token: string, submissionId: string, signal?: AbortSignal) {
      const { respondentReceiptDocumentSchema } = await import('@wrongform/schema/inbox')
      const headers = { ...bearer(token).headers, 'X-WF-Receipt-Transport': 'header' }
      return json(send(receiptDocumentPath(id, submissionId), 'GET', undefined, signal, { headers }), respondentReceiptDocumentSchema)
    },
    async downloadReceiptDocument(id: string, token: string, submissionId: string, url: string, signal?: AbortSignal) {
      const path = receiptDocumentPath(id, submissionId) + '/download'
      const headerTransport = url.startsWith(path + '#')
      if (!headerTransport && !url.startsWith(path + '?')) throw new WrongformApiError(0, 'http.invalid_response')
      const search = new URLSearchParams(url.slice(path.length + 1))
      const [exp] = search.getAll('exp')
      const [sig] = search.getAll('sig')
      if (search.size !== 2 || !exp || !sig) throw new WrongformApiError(0, 'http.invalid_response')
      const grant = new URLSearchParams({ exp, sig }).toString()
      const headers = { ...bearer(token).headers, Accept: 'application/pdf', ...(headerTransport && { 'X-WF-Receipt-Grant': grant }) }
      const response = await send(headerTransport ? path : path + '?' + grant, 'GET', undefined, signal, { headers })
      if (response.headers.get('content-type')?.split(';')[0] !== 'application/pdf') {
        throw new WrongformApiError(response.status, 'http.invalid_response')
      }
      return response.blob()
    },
    readClock(id: string, token: string, pageId: string | null, signal?: AbortSignal): Promise<RespondentTimeLeft> {
      return json(send(session(id) + '/clock', 'POST', { pageId }, signal, bearer(token)), respondentTimeLeft)
    },
    async saveDraft(id: string, token: string, draft: RespondentDraft, signal?: AbortSignal,
      { keepalive = false }: { readonly keepalive?: boolean } = {}) {
      await send(session(id) + '/draft', 'PUT', draft, signal, { ...bearer(token), keepalive })
    },
  }
}

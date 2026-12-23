import { installationKeys, newId, resolveInstallationPublicUrl, SecretKeyRing, WfError } from '@wrongform/kernel'
import type {
  DatabasePools, FormSubmissionGuard, HookLogger, InstallationKeySource, SqlExecutor, TenantContentRouter,
  WrongformKernel,
} from '@wrongform/kernel'
import { maxRespondentSubmissionBytes, respondentSessionIdSchema, respondentSubmissionReceiptSchema, respondentSubmissionSchema } from '../../api/schemas/respondent.js'
import { jsonBodyRoute, jsonResponse } from '../../http/json.js'
import type { HttpRoute } from '../../http/route.js'
import { queueRespondentReceiptDocument } from '../documents/receipt-render.js'
import { readRuntimeContent } from '../links/access-link.js'
import { receiptRecipient } from '../notify/receipt-recipient.js'
import { canonicalJsonHash } from '../canonical-json.js'
import { createPaymentIntentStore } from '../payments/intent-store.js'
import { createPaymentAccountResolver, paymentRequired } from '../payments/provider-account.js'
import type { PaymentAccountKernel } from '../payments/provider-account.js'
import { createPaymentQuoteEvaluator } from '../payments/quote-evaluator.js'
import { isPaymentField } from '../payments/quote.js'
import { locateRespondentSession, withLocatedRespondentSession } from '../respondent/session-access.js'
import type { ContactKeys } from '../respondent/verified-contact.js'
import { idempotencyKey, readTenantCreationResult, replayCreation } from '../tenancy/creation-requests.js'
import { registerTrackingLocation } from '../workflow/tracking-location.js'
import { registerEditLocation } from './edit-location.js'
import type { createProtectedResponseValues } from './protected-values.js'
import { createReplayReceiptProtection, replayReceiptSchema } from './replay-receipt.js'
import type { SubmissionReceipt } from './replay-receipt.js'
import { defaultSubmissionConfirmation, discardedSubmissionConfirmation, resolveSubmissionConfirmation, submissionRedirectAddress } from './submission-confirmation.js'
import { createTrackingAuthorization } from '../workflow/tracking-authorization.js'
import { createSubmissionEditToken, createSubmissionTrackingToken } from './submission-edit-token.js'
import { publishedValidationScope } from './submission-scope.js'
import { createSubmissionValidation } from './submission-validation.js'
import { createSubmissionWriter } from './submission-write.js'

type SubmissionKernel = Pick<WrongformKernel, 'events' | 'hooks' | 'isCurrentPlugin' | 'registries' | 'requests'>
  & Partial<Pick<PaymentAccountKernel, 'configurations'>>

const submitOperationId = 'submitRespondentForm'

function deviceClass(agent: string | null): 'desktop' | 'tablet' | 'mobile' | undefined {
  if (!agent) return
  const value = agent.slice(0, 512)
  if (/(iPad|Tablet)/iu.test(value) || (/Android/iu.test(value) && !/Mobile/iu.test(value))) return 'tablet'
  return /Mobile|iPhone|Android/iu.test(value) ? 'mobile' : 'desktop'
}

function closedLink(): never {
  throw new WfError('link.closed', 'The form is not accepting responses from this link')
}

export function createRespondentSubmitRoute({ database, kernel, masterKey, publicUrl, confirmationRedirectOrigins = [],
  guard, rejectedSpam, failureLogger, documentsAvailable = false, pdfWorkerRendering = false, protection, contactKeys, content, paymentKeys }: {
  readonly database: DatabasePools
  readonly kernel: SubmissionKernel
  readonly masterKey: InstallationKeySource
  readonly publicUrl: URL
  readonly confirmationRedirectOrigins?: readonly string[]
  readonly guard?: FormSubmissionGuard
  readonly rejectedSpam?: () => void
  readonly failureLogger?: Pick<HookLogger, 'warn'>
  readonly documentsAvailable?: boolean
  readonly pdfWorkerRendering?: boolean
  readonly contactKeys?: ContactKeys
  readonly paymentKeys?: SecretKeyRing
  readonly protection?: Pick<ReturnType<typeof createProtectedResponseValues>, 'seal'>
  readonly content?: Pick<TenantContentRouter, 'read' | 'write'>
}): HttpRoute {
  const validationDatabase: Pick<DatabasePools, 'withTenant'> = content
    ? { withTenant: (tenantId, run) => readRuntimeContent(database, tenantId, content, run) }
    : database
  const validate = createSubmissionValidation(kernel, guard, validationDatabase)
  const write = createSubmissionWriter(kernel, masterKey, protection)
  const receipts = createReplayReceiptProtection(masterKey)
  const editTokenFor = createSubmissionEditToken(masterKey)
  const trackingTokenFor = createSubmissionTrackingToken(masterKey)
  const trackingAuthorization = createTrackingAuthorization(masterKey)
  const evaluatePayment = createPaymentQuoteEvaluator(database, kernel, content)
  const accountFor = kernel.configurations && createPaymentAccountResolver({ ...kernel, configurations: kernel.configurations })
  const intents = createPaymentIntentStore(paymentKeys ?? installationKeys(masterKey).secrets)
  const allowedOrigins = new Set(confirmationRedirectOrigins.map(origin => new URL(origin).origin))
  return jsonBodyRoute({
    path: '/api/public/v1/sessions/{id}/submit', method: 'post', operationId: submitOperationId,
    summary: 'Submit responses to a published form', body: respondentSubmissionSchema, maxBodyBytes: maxRespondentSubmissionBytes,
    parameters: [{ in: 'path', name: 'id', required: true, schema: respondentSessionIdSchema }, idempotencyKey],
    rateLimit: ({ clientIp }) => ({ namespace: 'respondent-submit-ip', subject: clientIp ?? 'unavailable', limit: 20, windowMs: 600_000 }),
    responses: {
      200: { description: 'Submission confirmation', schema: respondentSubmissionReceiptSchema },
      401: { description: 'Missing, expired or invalid form session credential' },
      402: { description: 'Payment is missing or unconfirmed, or the monthly response limit was reached' },
      409: { description: 'The form submission has changed or reached its limit' }, 410: { description: 'Closed form link' },
      422: { description: 'The form response failed validation' }, 429: { description: 'Too many requests' },
      503: { description: 'A published form contribution is unavailable' },
    },
  }, async ({ request, params, customDomain, requestId }, input) => {
    const id = respondentSessionIdSchema.parse(params.id)
    const { now } = kernel.requests.require()
    const proof = await locateRespondentSession(database, id, request.headers.get('authorization'), now, customDomain?.tenantId, content !== undefined)
    const key = request.headers.get('idempotency-key')
    const scope = { tenantId: proof.tenantId, actorId: id, operation: 'submission.create' } as const
    const replayInput = key === null ? [] : [canonicalJsonHash(input)]
    const noStore = { 'Cache-Control': 'no-store' }
    const redirectOrigins = async (authority: SqlExecutor) => ({
      publicUrl: await resolveInstallationPublicUrl(authority, publicUrl), allowedOrigins,
      ...(customDomain && { customOrigin: customDomain.origin }),
    })
    const sessionOptions = { allowReceiptReplay: key !== null, ...(contactKeys && { contactKeys }), ...(content && { content }) }
    const receiptResponse = ({ editable, tracked, ...receipt }: SubmissionReceipt) =>
      jsonResponse({ ...receipt, ...(editable && { editToken: editTokenFor(proof.tenantId, id, receipt.submissionId) }),
        ...(tracked && { trackingToken: trackingAuthorization.receipt(trackingTokenFor(proof.tenantId, id, receipt.submissionId)) }),
      }, 200, noStore)
    async function recordReceiptLocations(tx: SqlExecutor, authority: SqlExecutor, receipt: SubmissionReceipt): Promise<SubmissionReceipt> {
      if (tx !== authority) {
        if (receipt.tracked) await registerTrackingLocation(authority, proof.tenantId, trackingTokenFor(proof.tenantId, id, receipt.submissionId))
        if (receipt.editable) await registerEditLocation(authority, proof.tenantId, editTokenFor(proof.tenantId, id, receipt.submissionId))
      }
      return receipt
    }
    async function priorReceipt(tx: SqlExecutor, authority: SqlExecutor, locale: string) {
      if (key === null) return
      const stored = await readTenantCreationResult(tx, scope, key, replayInput, replayReceiptSchema)
      if (!stored) return
      const prior = receipts.read(scope, key, stored)
      if (prior.confirmation.kind === 'redirect' &&
          !submissionRedirectAddress(prior.confirmation.url, await redirectOrigins(authority))) {
        return { ...prior, confirmation: defaultSubmissionConfirmation(locale) }
      }
      if (prior.receiptPdf || !documentsAvailable || prior.confirmation.kind !== 'message' || !prior.confirmation.showPdfDownload) return prior
      const [job] = await tx.query(`SELECT id FROM core.document_render_jobs WHERE tenant_id = $1 AND submission_id = $2
        AND requested_by = $3 AND requested_by_kind = 'respondent' AND receipt_public`, [proof.tenantId, prior.submissionId, id])
      return job ? { ...prior, receiptPdf: true as const } : prior
    }
    const prepared = await withLocatedRespondentSession(database, proof, now, async (tx, respondent, linkAtLimit, authority) => {
      const prior = await priorReceipt(tx, authority, respondent.session.locale)
      if (prior) return { prior: await recordReceiptLocations(tx, authority, prior) } as const
      if (linkAtLimit) return closedLink()
      return publishedValidationScope(tx, respondent, kernel, authority)
    }, sessionOptions)
    if ('prior' in prepared) return receiptResponse(prepared.prior)

    const result = await validate(input, prepared.respondent, prepared.timezone, prepared.enabled, request.signal, prepared.datasets)
    if (result.kind === 'discarded') {
      rejectedSpam?.()
      try {
        failureLogger?.warn({ requestId, operationId: submitOperationId }, 'Respondent submission discarded')
      } catch {
        // A diagnostic sink failure must leave the guard response intact.
      }
      if (input.paymentIntentId !== undefined) return paymentRequired()
      return jsonResponse({ submissionId: newId('sub'), number: 1, confirmation: discardedSubmissionConfirmation(prepared.respondent) }, 200, noStore)
    }

    const hasPaymentField = Object.values(prepared.respondent.form.schema.nodes).some(node => node.kind === 'field' && isPaymentField(node.type))
    const payment = hasPaymentField ? await evaluatePayment(prepared, result.values, request.signal) : null
    let consumePayment: ((tx: SqlExecutor, submissionId: string) => Promise<boolean>) | undefined
    if (payment) {
      if (!input.paymentIntentId) return paymentRequired()
      if (!accountFor) throw new WfError('plugin.unavailable', 'The published payment provider is unavailable')
      const { paymentIntentId } = input
      const { quote, readCheckoutData } = payment
      const account = await accountFor(prepared.respondent, quote, request.signal, readCheckoutData())
      const pending = await withLocatedRespondentSession(database, proof, new Date(), async (tx, respondent, atLimit, authority) => {
        const prior = await priorReceipt(tx, authority, respondent.session.locale)
        if (prior) return { prior: await recordReceiptLocations(tx, authority, prior) }
        if (atLimit) return closedLink()
        const current = await publishedValidationScope(tx, respondent, kernel, authority)
        if (current.stamp !== prepared.stamp) throw new WfError('conflict.submission_stale', 'The form session changed while validating')
        return { intent: await intents.getPayable(tx, account.scope, quote, paymentIntentId) }
      }, sessionOptions)
      if (pending.prior) return receiptResponse(pending.prior)
      const { intent } = pending
      if (!intent || !(await account.verify(intent.providerIntentId))) return paymentRequired()
      consumePayment = (tx, submissionId) => intents.consume(tx, account.scope, quote, intent, submissionId)
    } else if (input.paymentIntentId !== undefined) {
      return paymentRequired()
    }

    const device = deviceClass(request.headers.get('user-agent'))
    const commitTime = new Date()
    const receipt = await withLocatedRespondentSession(database, proof, commitTime, async (tx, respondent, linkAtLimit, authority) => {
      const prior = await priorReceipt(tx, authority, respondent.session.locale)
      if (prior) return recordReceiptLocations(tx, authority, prior)
      if (linkAtLimit) return closedLink()
      const current = await publishedValidationScope(tx, respondent, kernel, authority)
      if (current.stamp !== prepared.stamp) throw new WfError('conflict.submission_stale', 'The form session changed while validating')
      const stored = await replayCreation(tx, scope, key, replayInput, replayReceiptSchema, async () => {
        const saved = await write(tx, respondent, { values: result.values, elapsedMs: result.elapsedMs, now: commitTime, ...(device && { device }) }, authority)
        if (consumePayment && !(await consumePayment(tx, saved.id))) return paymentRequired()
        const confirmation = await resolveSubmissionConfirmation({ respondent, registries: kernel.registries,
          enabled: current.enabled, timezone: current.timezone, saved, redirectOrigins: () => redirectOrigins(authority), values: result.values,
          restoreContributions: result.restoreContributions, ...(result.pinned && { pinned: result.pinned }) })
        const publicDownload = confirmation.kind === 'message' && confirmation.showPdfDownload
        const recipient = documentsAvailable && receiptRecipient(respondent.form.schema, result.values, saved.respondentEmail, respondent.verified.email)
        const emailEventId = recipient && recipient.verified && recipient.settings.includePdf ? saved.eventId : undefined
        const queued = documentsAvailable && (publicDownload || emailEventId !== undefined) && await queueRespondentReceiptDocument({
          tx, authority, kernel, respondent, submissionId: saved.id, now: commitTime, pdfWorkerRendering,
          purpose: { publicDownload, ...(emailEventId && { emailEventId }) },
        })
        const renderedReceipt = { submissionId: saved.id, number: saved.number, confirmation, editable: saved.editable,
          ...(saved.tracked && { tracked: true as const }),
          ...(queued && publicDownload && { receiptPdf: true as const }) }
        const sensitive = Object.values(respondent.form.schema.nodes).some(node => node.kind === 'field' && node.sensitive)
        return key !== null && sensitive ? receipts.encrypt(scope, key, renderedReceipt) : renderedReceipt
      })
      return recordReceiptLocations(tx, authority, receipts.read(scope, key, stored))
    }, sessionOptions)
    return receiptResponse(receipt)
  })
}

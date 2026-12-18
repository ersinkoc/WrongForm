import { v } from '@oxog/vld'
import { resolveInstallationPublicUrl, WfError } from '@wrongform/kernel'
import type { DatabasePools, SecretKeyRing, TenantContentRouter, WrongformKernel } from '@wrongform/kernel'
import { maxRespondentSubmissionBytes, rawRespondentValuesSchema, respondentPaymentIntentIdSchema, respondentSessionIdSchema } from '../../api/schemas/respondent.js'
import { jsonBodyRoute, jsonResponse } from '../../http/json.js'
import type { HttpRoute } from '../../http/route.js'
import { locateRespondentSession, withLocatedRespondentSession } from '../respondent/session-access.js'
import type { ContactKeys } from '../respondent/verified-contact.js'
import { publishedValidationScope } from '../submissions/submission-scope.js'
import { createSubmissionValueValidation } from '../submissions/submission-validation.js'
import { checkoutClientSchema, createPaymentIntentStore } from './intent-store.js'
import { createPaymentAccountResolver } from './provider-account.js'
import type { PaymentAccountKernel } from './provider-account.js'
import { createPaymentQuoteEvaluator, requirePaymentQuote } from './quote-evaluator.js'
import { respondentPaymentQuoteSchema } from './quote.js'
import { checkoutReturnPath } from './return-route.js'

const intentResponse = v.strictObject({
  paymentIntentId: respondentPaymentIntentIdSchema,
  client: v.union([checkoutClientSchema, v.strictObject({ kind: v.literal('verify') })]),
  expiresAt: v.string(), quote: respondentPaymentQuoteSchema,
})

export function createRespondentPaymentIntentRoute({ database, kernel, secretKeys, content, contactKeys, publicUrl }: {
  readonly database: DatabasePools
  readonly kernel: PaymentAccountKernel & Pick<WrongformKernel, 'hooks' | 'isCurrentPlugin'>
  readonly secretKeys: SecretKeyRing
  readonly content?: Pick<TenantContentRouter, 'read' | 'write'>
  readonly contactKeys?: ContactKeys
  readonly publicUrl?: URL
}): HttpRoute {
  const evaluate = createPaymentQuoteEvaluator(database, kernel, content)
  const accountFor = createPaymentAccountResolver(kernel)
  const validationDatabase: Pick<DatabasePools, 'withTenant'> = content
    ? { withTenant: (tenantId, run) => database.withTenant(tenantId, authority => content.read(tenantId, authority, run)) }
    : database
  const validate = createSubmissionValueValidation(kernel, validationDatabase)
  const intents = createPaymentIntentStore(secretKeys)
  const options = { ...(content && { content }), ...(contactKeys && { contactKeys }) }
  return jsonBodyRoute({
    path: '/api/public/v1/sessions/{id}/payments/intent', method: 'post', operationId: 'createRespondentPaymentIntent',
    summary: 'Create or resume a checkout for a published form payment',
    body: v.strictObject({ values: rawRespondentValuesSchema, recoverCompleted: v.literal(true).exactOptional() }),
    maxBodyBytes: maxRespondentSubmissionBytes,
    parameters: [{ in: 'path', name: 'id', required: true, schema: respondentSessionIdSchema }],
    rateLimit: ({ clientIp }) => ({ namespace: 'respondent-payment-intent-ip', subject: clientIp ?? 'unavailable', limit: 30, windowMs: 60_000 }),
    responses: {
      200: { description: 'Payment checkout instructions', schema: intentResponse },
      401: { description: 'No valid respondent session' }, 409: { description: 'Payment pending, unavailable or changed' },
      410: { description: 'Form link closed' }, 422: { description: 'Payment field or amount is invalid' },
      429: { description: 'Too many requests' }, 503: { description: 'A required payment provider or form contribution is unavailable' },
    },
  }, async ({ request, params, consumeRateLimit, customDomain }, { values, recoverCompleted }) => {
    const id = respondentSessionIdSchema.parse(params.id)
    const { now } = kernel.requests.require()
    const proof = await locateRespondentSession(database, id, request.headers.get('authorization'), now, customDomain?.tenantId, content !== undefined)
    const prepared = await withLocatedRespondentSession(database, proof, now, async (tx, respondent, _atLimit, authority) => ({
      ...await publishedValidationScope(tx, respondent, kernel, authority),
      returnUrl: publicUrl && new URL(checkoutReturnPath, await resolveInstallationPublicUrl(authority, publicUrl)).href,
    }), options)
    await consumeRateLimit({ namespace: 'respondent-payment-intent-session', subject: id, limit: 10, windowMs: 60_000 })
    const checked = await validate(values, prepared.respondent, prepared.timezone, prepared.enabled, request.signal,
      prepared.datasets, { kind: 'respondent', id })
    const { quote, readCheckoutData } = requirePaymentQuote(await evaluate(prepared, checked.values, request.signal))
    const account = await accountFor(prepared.respondent, quote, request.signal, readCheckoutData())

    const withCurrentPayment = <Result>(run: (tx: Parameters<typeof publishedValidationScope>[0]) => Promise<Result>) =>
      withLocatedRespondentSession(database, proof, new Date(), async (tx, respondent, _atLimit, authority) => {
        const current = await publishedValidationScope(tx, respondent, kernel, authority)
        if (current.stamp !== prepared.stamp) throw new WfError('conflict.payment_stale', 'The form session changed while preparing checkout')
        return run(tx)
      }, options)
    const claim = await withCurrentPayment(tx => intents.claim(tx, account.scope, quote, account.createIsIdempotent))
    if (claim.kind === 'pending') throw new WfError('conflict.payment_pending', 'Checkout is being prepared. Try again shortly')
    if (claim.kind === 'unavailable') {
      if (recoverCompleted) {
        const expired = await withCurrentPayment(tx => intents.getExpiredCheckout(tx, account.scope, quote))
        if (expired && await account.verify(expired.providerIntentId)) {
          const current = await withCurrentPayment(tx => intents.getPayable(tx, account.scope, quote, expired.id))
          if (current?.providerIntentId === expired.providerIntentId) {
            return jsonResponse({ paymentIntentId: expired.id, client: { kind: 'verify' }, expiresAt: expired.expiresAt.toISOString(), quote },
              200, { 'Cache-Control': 'no-store' })
          }
        }
      }
      throw new WfError('conflict.payment_unavailable', 'The previous checkout must be reconciled')
    }
    const checkout = claim.kind === 'ready' ? claim
      : await account.create(claim.id, prepared.returnUrl).then(result => withCurrentPayment(tx => intents.complete(tx, account.scope, quote, claim, result)))
    if (!checkout) throw new WfError('conflict.payment_stale', 'The checkout changed while contacting the payment provider')
    return jsonResponse({ paymentIntentId: checkout.id, client: checkout.client, expiresAt: checkout.expiresAt.toISOString(), quote },
      200, { 'Cache-Control': 'no-store' })
  })
}

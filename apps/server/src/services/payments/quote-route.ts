import { v } from '@oxog/vld'
import { WfError } from '@wrongform/kernel'
import type { DatabasePools, TenantContentRouter, WrongformKernel } from '@wrongform/kernel'
import { maxRespondentSubmissionBytes, rawRespondentValuesSchema, respondentSessionIdSchema } from '../../api/schemas/respondent.js'
import { jsonBodyRoute, jsonResponse } from '../../http/json.js'
import type { HttpRoute } from '../../http/route.js'
import { canonicalJsonHash } from '../canonical-json.js'
import { withRespondentSession } from '../respondent/session-access.js'
import type { ContactKeys } from '../respondent/verified-contact.js'
import { publishedTenantContributions } from '../scripts/published-functions.js'
import { createSubmissionContributionResolver } from '../submissions/submission-contributions.js'
import { createSubmissionEngine } from '../submissions/submission-engine.js'
import { publishedValidationScope } from '../submissions/submission-scope.js'
import { calculatePaymentQuote, respondentPaymentQuoteSchema } from './quote.js'

const inputSchema = v.strictObject({ values: rawRespondentValuesSchema })

export function createRespondentPaymentQuoteRoute({ database, kernel, content, contactKeys }: {
  readonly database: DatabasePools
  readonly kernel: Pick<WrongformKernel, 'isCurrentPlugin' | 'registries' | 'requests'>
  readonly content?: Pick<TenantContentRouter, 'read' | 'write'>
  readonly contactKeys?: ContactKeys
}): HttpRoute {
  const validationDatabase: Pick<DatabasePools, 'withTenant'> = content
    ? { withTenant: (tenantId, run) => database.withTenant(tenantId, authority => content.read(tenantId, authority, run)) }
    : database
  const resolveContributions = createSubmissionContributionResolver(kernel, validationDatabase)
  return jsonBodyRoute({
    path: '/api/public/v1/sessions/{id}/payments/quote', method: 'post', operationId: 'quoteRespondentPayment',
    summary: 'Calculate a quote for a published form payment', body: inputSchema, maxBodyBytes: maxRespondentSubmissionBytes,
    parameters: [{ in: 'path', name: 'id', required: true, schema: respondentSessionIdSchema }],
    rateLimit: ({ clientIp }) => ({ namespace: 'respondent-payment-quote-ip', subject: clientIp ?? 'unavailable', limit: 60, windowMs: 60_000 }),
    responses: {
      200: { description: 'Payment quote', schema: respondentPaymentQuoteSchema },
      401: { description: 'No valid respondent session' }, 410: { description: 'Form link closed' },
      422: { description: 'Payment field or amount is invalid' }, 429: { description: 'Too many requests' },
      503: { description: 'A required form contribution is unavailable' },
    },
  }, async ({ request, params, consumeRateLimit, customDomain }, { values }) => {
    const id = respondentSessionIdSchema.parse(params.id)
    const { now } = kernel.requests.require()
    const { respondent, timezone, enabled, datasets } = await withRespondentSession(database, id, request.headers.get('authorization'),
      now, customDomain?.tenantId, (tx, session, atLimit, authority) => {
        if (atLimit) throw new WfError('link.closed', 'The form is not accepting responses from this link')
        return publishedValidationScope(tx, session, kernel, authority)
      }, { ...(content && { content }), ...(contactKeys && { contactKeys }) })
    await consumeRateLimit({ namespace: 'respondent-payment-quote-session', subject: id, limit: 30, windowMs: 60_000 })
    const { form, session, link, scriptLock } = respondent
    const pinned = scriptLock && await publishedTenantContributions(validationDatabase, link.tenantId, scriptLock)
    const build = (input: Readonly<Record<string, unknown>>) => createSubmissionEngine({
      ...respondent, ...(pinned && { tenantScripts: pinned }),
    }, kernel.registries, enabled, timezone, input)
    const engine = build(values)
    const restore = await resolveContributions(engine, respondent, enabled, request.signal, datasets)
    pinned?.assertAvailable(engine.getState().diagnostics)
    const active = engine.getActiveSubmission()
    if (!active) throw new WfError('validation.payment_quote', 'The form could not calculate an active payment')

    const projected = build(active.values)
    restore(projected)
    if (projected.getPendingSubmissionContribution()) {
      await resolveContributions(projected, respondent, enabled, request.signal, datasets)
    }
    pinned?.assertAvailable(projected.getState().diagnostics)
    const settled = projected.getActiveSubmission()
    if (!settled || canonicalJsonHash(settled.pages) !== canonicalJsonHash(active.pages)
      || canonicalJsonHash(settled.values) !== canonicalJsonHash(active.values)) {
      throw new WfError('validation.payment_quote', 'The payment form changes when inactive answers are removed')
    }
    const quote = calculatePaymentQuote(settled.fields, kernel.registries.paymentProviders, enabled, session.locale, form.schema.settings.defaultLocale)
    return jsonResponse(quote, 200, { 'Cache-Control': 'no-store' })
  })
}

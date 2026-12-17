import { WfError } from '@wrongform/kernel'
import type { DatabasePools, TenantContentRouter, WrongformKernel } from '@wrongform/kernel'
import { canonicalJsonHash } from '../canonical-json.js'
import { publishedTenantContributions } from '../scripts/published-functions.js'
import { createSubmissionContributionResolver } from '../submissions/submission-contributions.js'
import { createSubmissionEngine } from '../submissions/submission-engine.js'
import type { publishedValidationScope } from '../submissions/submission-scope.js'
import { calculatePaymentQuote } from './quote.js'
import type { RespondentPaymentQuote } from './quote.js'

export function createPaymentQuoteEvaluator(database: DatabasePools, kernel: Pick<WrongformKernel, 'registries' | 'requests'>,
  content?: Pick<TenantContentRouter, 'read'>) {
  const validationDatabase: Pick<DatabasePools, 'withTenant'> = content
    ? { withTenant: (tenantId, run) => database.withTenant(tenantId, authority => content.read(tenantId, authority, run)) }
    : database
  const resolveContributions = createSubmissionContributionResolver(kernel, validationDatabase)
  return async ({ respondent, timezone, enabled, datasets }: Awaited<ReturnType<typeof publishedValidationScope>>,
    values: Readonly<Record<string, unknown>>, signal: AbortSignal) => {
    const { form, session, link, scriptLock } = respondent
    const pinned = scriptLock && await publishedTenantContributions(validationDatabase, link.tenantId, scriptLock)
    const build = (input: Readonly<Record<string, unknown>>) => createSubmissionEngine({
      ...respondent, ...(pinned && { tenantScripts: pinned }),
    }, kernel.registries, enabled, timezone, input)
    const engine = build(values)
    const restore = await resolveContributions(engine, respondent, enabled, signal, datasets)
    pinned?.assertAvailable(engine.getState().diagnostics)
    const active = engine.getActiveSubmission()
    if (!active) throw new WfError('validation.payment_quote', 'The form could not calculate an active payment')

    const projected = build(active.values)
    restore(projected)
    if (projected.getPendingSubmissionContribution()) {
      await resolveContributions(projected, respondent, enabled, signal, datasets)
    }
    pinned?.assertAvailable(projected.getState().diagnostics)
    const settled = projected.getActiveSubmission()
    if (!settled || canonicalJsonHash(settled.pages) !== canonicalJsonHash(active.pages)
      || canonicalJsonHash(settled.values) !== canonicalJsonHash(active.values)) {
      throw new WfError('validation.payment_quote', 'The payment form changes when inactive answers are removed')
    }
    return calculatePaymentQuote(settled.fields, kernel.registries.paymentProviders, enabled, session.locale, form.schema.settings.defaultLocale)
  }
}

export function requirePaymentQuote(quote: RespondentPaymentQuote | null) {
  if (!quote) throw new WfError('validation.payment_field', 'The submission path must have exactly one active payment field')
  return quote
}

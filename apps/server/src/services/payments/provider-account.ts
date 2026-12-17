import { v } from '@oxog/vld'
import { paymentQuoteAmountSchema, WfError } from '@wrongform/kernel'
import type { WrongformKernel } from '@wrongform/kernel'
import { canonicalJsonHash } from '../canonical-json.js'
import { runPublishedContribution } from '../respondent/published-contributions.js'
import type { StoredRespondent } from '../respondent/session-access.js'
import { checkoutClientSchema } from './intent-store.js'
import type { RespondentPaymentQuote } from './quote.js'

const providerDeadlineMs = 10_000
export const paymentCreateIdempotency = v.boolean().default(true)
const checkoutReply = v.strictObject({
  intentId: v.string().min(1).max(256).regex(/^[!-~]+$/u),
  client: checkoutClientSchema,
  expiresAt: v.string().min(1).max(40),
})
const paymentState = paymentQuoteAmountSchema.extend({
  status: v.enum(['pending', 'authorized', 'captured', 'failed', 'cancelled']),
})

export type PaymentAccountKernel = Pick<WrongformKernel, 'registries' | 'requests'> & {
  readonly configurations: Pick<WrongformKernel['configurations'], 'forTenant'>
}

export function paymentRequired(): never {
  throw new WfError('payment.required', 'The submitted form requires a matching, confirmed payment')
}

export function paymentProviderBinding(tenantId: string, provider: string, version: string | undefined, binding: string): string {
  return canonicalJsonHash([tenantId, provider, version, binding])
}

export function createPaymentAccountResolver(kernel: PaymentAccountKernel) {
  return async ({ link, form, session }: StoredRespondent, quote: RespondentPaymentQuote, parent: AbortSignal,
    checkoutData?: Readonly<Record<string, string>>) => {
    const provider = kernel.registries.paymentProviders.get(quote.provider)
    if (!provider || typeof provider.checkoutAccount !== 'function') {
      throw new WfError('plugin.unavailable', 'The published payment provider is unavailable')
    }
    const context = { ...kernel.requests.require(), tenantId: link.tenantId, locale: session.locale,
      actor: { kind: 'respondent', id: session.id } } as const
    async function run<Result>(call: (signal: AbortSignal) => Promise<Result>) {
      try {
        return await runPublishedContribution(parent, providerDeadlineMs, signal => kernel.requests.run(context, () => call(signal)))
      } catch {
        throw new WfError('plugin.unavailable', 'The published payment provider could not complete the request')
      }
    }
    const { account, binding, createIsIdempotent } = await run(async signal => {
      const config = provider.configSchema.parse(await kernel.configurations.forTenant(provider.pluginId, link.tenantId))
      const account = await provider.checkoutAccount(config, signal)
      const binding = v.string().min(1).max(512).parse(account.binding)
      return { account, binding, createIsIdempotent: paymentCreateIdempotency.parse(account.createIsIdempotent) }
    })
    const scope = {
      tenantId: link.tenantId, sessionId: session.id, formId: form.id, formVersionId: form.versionId,
      providerBinding: paymentProviderBinding(link.tenantId, quote.provider, form.pluginLock[provider.pluginId], binding),
      ...(checkoutData && { checkoutData }),
    }
    return {
      scope, createIsIdempotent,
      create: (reference: string, returnUrl?: string) => run(async signal => {
        const reply = checkoutReply.parse(await account.createIntent({
          reference, amountMinor: quote.amountMinor, currency: quote.currency, mode: quote.mode, description: quote.description,
          ...(returnUrl && { returnUrl }), ...(checkoutData && { checkoutData }),
        }, signal))
        return { providerIntentId: reply.intentId, client: reply.client, expiresAt: v.date().parse(new Date(reply.expiresAt)) }
      }),
      verify: async (id: string) => {
        const state = await run(async signal => paymentState.safeParse(await account.getIntent(id, signal)))
        return state.success && state.data.amountMinor === quote.amountMinor && state.data.currency === quote.currency
          && state.data.status === (quote.mode === 'capture' ? 'captured' : 'authorized')
      },
    }
  }
}

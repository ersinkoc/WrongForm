import { v } from '@oxog/vld'
import type { SubmissionFormEngine } from '@wrongform/engine/submission'
import { dataKeySchema, nodeIdSchema, paymentFieldPropsSchema, paymentQuoteAmountSchema, resolveText, WfError } from '@wrongform/kernel'
import type { WrongformKernel } from '@wrongform/kernel'

export const respondentPaymentQuoteSchema = paymentQuoteAmountSchema.extend({
  fieldId: nodeIdSchema,
  fieldPath: v.array(v.union([dataKeySchema, v.number().int().nonnegative()])).min(1),
  provider: v.string(),
  mode: paymentFieldPropsSchema.shape.mode,
  description: v.string(),
})
export type RespondentPaymentQuote = v.infer<typeof respondentPaymentQuoteSchema>

const paymentFieldType = /^(payment-[a-z][a-z0-9-]*)\/payment$/u
export function isPaymentField(type: string): boolean {
  return paymentFieldType.test(type)
}

type ActiveSubmission = NonNullable<ReturnType<SubmissionFormEngine['getActiveSubmission']>>
const checkoutKeysSchema = v.array(dataKeySchema).min(1).max(16)
const checkoutValueSchema = v.string().min(1).max(1024).refine(value => value.trim().length > 0)

function checkoutDataUnavailable(): never {
  throw new WfError('validation.payment_checkout_data', 'Complete the required checkout fields before continuing')
}

export function calculatePaymentQuote({ fields, values }: ActiveSubmission,
  providers: WrongformKernel['registries']['paymentProviders'], enabled: ReadonlySet<string>, locale: string, defaultLocale: string) {
  const candidates = fields.flatMap(field => {
    const owner = paymentFieldType.exec(field.node.type)?.[1]
    return owner === undefined ? [] : [{ field, owner }]
  })
  if (candidates.length === 0) return null
  const [selected] = candidates
  if (candidates.length !== 1 || !selected) {
    throw new WfError('validation.payment_field', 'The submission path must have exactly one active payment field')
  }

  const { field: { node, context }, owner } = selected
  const props = paymentFieldPropsSchema.safeParse(node.props)
  const amount = paymentQuoteAmountSchema.safeParse(context.expressionProps.amount)
  if (!props.success || !amount.success) {
    throw new WfError('validation.payment_quote', 'The payment amount must be positive and expressed in currency minor units')
  }
  const matches = enabled.has(owner) ? providers.byPlugin(owner) : []
  const [provider] = matches
  if (matches.length !== 1 || !provider || !Array.isArray(provider.currencies)) {
    throw new WfError('plugin.unavailable', 'The published payment provider is unavailable')
  }
  if (!provider.currencies.includes(amount.data.currency)) {
    throw new WfError('validation.payment_currency', 'The payment provider does not support this currency')
  }
  const quote = respondentPaymentQuoteSchema.parse({ ...amount.data, fieldId: node.id, fieldPath: context.path,
    provider: provider.fullName, mode: props.data.mode, description: resolveText(props.data.description, locale, defaultLocale) })
  return {
    quote,
    readCheckoutData() {
      const mapping = props.data.checkoutFields
      if (provider.checkoutDataKeys === undefined && mapping === undefined) return
      const requested = checkoutKeysSchema.safeParse(provider.checkoutDataKeys)
      if (!requested.success || !mapping || new Set(requested.data).size !== requested.data.length ||
          Object.keys(mapping).length !== requested.data.length) return checkoutDataUnavailable()
      const data = Object.fromEntries(requested.data.map(key => {
        const source = Object.hasOwn(mapping, key) && fields.find(field =>
          field.node.id === mapping[key] && field.node.sensitive && field.context.path.length === 1)
        if (!source || !Object.hasOwn(values, source.node.key)) return checkoutDataUnavailable()
        const value = checkoutValueSchema.safeParse(values[source.node.key])
        if (!value.success) return checkoutDataUnavailable()
        return [key, value.data] as const
      }))
      if (provider.checkoutDataSchema && !provider.checkoutDataSchema.safeParse(data).success) return checkoutDataUnavailable()
      return data
    },
  }
}

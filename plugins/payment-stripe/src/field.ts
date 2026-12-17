import { v } from '@oxog/vld'
import { defineFieldType, paymentFieldPropsSchema } from '@wrongform/plugin-sdk/client'

const propsSchema = paymentFieldPropsSchema.omit({ checkoutFields: true }).extend({
  amount: paymentFieldPropsSchema.shape.amount.meta({ title: 'Amount', 'x-wrongform-ui': 'expression' }),
  description: paymentFieldPropsSchema.shape.description.meta({ title: 'Payment description', 'x-wrongform-ui': 'localized-text' }),
  mode: paymentFieldPropsSchema.shape.mode.meta({ title: 'Payment mode' }),
})
export type PaymentFieldProps = v.infer<typeof propsSchema>

export const paymentField = defineFieldType<PaymentFieldProps, null>({
  name: 'payment', version: 1, kind: 'field', category: 'payment', icon: 'money',
  label: { en: 'Stripe payment', tr: 'Stripe ödemesi' },
  propsSchema, defaultProps: { amount: 'money(10, "EUR")', description: { en: 'Form payment', tr: 'Form ödemesi' }, mode: 'capture' },
  exprType: 'null', expressions: { amount: 'money' }, valueSchema: () => v.null(),
  normalize: () => null, isEmpty: () => false,
  ai: { description: 'Collect a payment for this form through Stripe Checkout. Set amount to a WFX expression returning money.' },
})

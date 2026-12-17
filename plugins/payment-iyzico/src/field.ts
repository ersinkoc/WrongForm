import { v } from '@oxog/vld'
import { checkoutFieldMappingSchema, defineFieldType, paymentFieldPropsSchema } from '@wrongform/plugin-sdk/client'
import { buyerFieldLabels } from './buyer.js'

const propsSchema = paymentFieldPropsSchema.extend({
  amount: paymentFieldPropsSchema.shape.amount.meta({ title: 'Amount', 'x-wrongform-ui': 'expression' }),
  description: paymentFieldPropsSchema.shape.description.refine(value => {
    const translations = Object.values(value)
    return translations.length > 0 && translations.every(label => label.trim().length > 0 && label.length <= 250)
  }, 'Enter a payment description of at most 250 characters').meta({ title: 'Payment description', 'x-wrongform-ui': 'localized-text' }),
  mode: v.literal('capture'),
  checkoutFields: checkoutFieldMappingSchema.meta({
    title: 'builder.checkoutFieldMapping',
    description: 'builder.checkoutFieldMappingHelp',
    'x-wrongform-ui': 'field-mapping',
    'x-wrongform-fields': buyerFieldLabels,
  }).exactOptional(),
})

export type PaymentFieldProps = v.infer<typeof propsSchema>

export const paymentField = defineFieldType<PaymentFieldProps, null>({
  name: 'payment', version: 1, kind: 'field', category: 'payment', icon: 'money',
  label: { en: 'iyzico payment', tr: 'iyzico ödemesi' },
  propsSchema, defaultProps: {
    amount: 'money(10, "TRY")', description: { tr: 'Form ödemesi', en: 'Form payment' }, mode: 'capture', checkoutFields: {},
  },
  exprType: 'null', expressions: { amount: 'money' }, valueSchema: () => v.null(),
  normalize: () => null, isEmpty: () => false,
  ai: { description: 'Collect an immediate payment on iyzico. Use a money expression and map the required buyer details to sensitive fields in checkoutFields.' },
})

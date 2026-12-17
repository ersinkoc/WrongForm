import { defineBuilder } from '@wrongform/plugin-sdk/client'
import { paymentField } from './field.js'

export default defineBuilder(ctx => {
  ctx.fields.register(paymentField)
  ctx.palette.add({ type: 'payment-iyzico/payment', group: 'payment', keywords: ['iyzico', 'checkout', 'ödeme', 'tutar'] })
})

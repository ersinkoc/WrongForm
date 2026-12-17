import { defineBuilder } from '@wrongform/plugin-sdk/client'
import { paymentField } from './field.js'

export default defineBuilder(ctx => {
  ctx.fields.register(paymentField)
  ctx.palette.add({ type: 'payment-stripe/payment', group: 'payment', keywords: ['checkout', 'price', 'ödeme', 'tutar'] })
})

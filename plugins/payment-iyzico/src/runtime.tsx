import { defineRuntime } from '@wrongform/plugin-sdk/client'
import type { FieldRendererProps } from '@wrongform/plugin-sdk/client'
import { paymentField } from './field.js'
import type { PaymentFieldProps } from './field.js'

function PaymentField({ mode, locale }: FieldRendererProps<PaymentFieldProps, null>) {
  if (mode === 'readonly') return null
  return <p>{locale.split('-')[0] === 'tr'
    ? 'Ödeme bilgilerinizi iyzico’nun güvenli sayfasında gireceksiniz.'
    : 'You’ll enter your payment details on iyzico’s secure page.'}</p>
}

export default defineRuntime(ctx => {
  ctx.fields.register(paymentField)
  ctx.fields.registerRenderer('payment', PaymentField)
})

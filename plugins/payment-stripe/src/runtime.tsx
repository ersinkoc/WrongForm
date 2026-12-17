import { defineRuntime } from '@wrongform/plugin-sdk/client'
import type { FieldRendererProps } from '@wrongform/plugin-sdk/client'
import { paymentField } from './field.js'
import type { PaymentFieldProps } from './field.js'

function PaymentField({ mode, locale }: FieldRendererProps<PaymentFieldProps, null>) {
  if (mode === 'readonly') return null
  const tr = locale.split('-')[0] === 'tr'
  return <p>{tr ? 'Yanıtı göndermeden önce ödeme tutarını göreceksiniz.' : 'You’ll review the payment amount before sending your response.'}</p>
}

export default defineRuntime(ctx => {
  ctx.fields.register(paymentField)
  ctx.fields.registerRenderer('payment', PaymentField)
})

import { expect, test } from 'vitest'
import { paymentFieldPropsSchema, paymentQuoteAmountSchema } from './payments.js'

test('validates authored payment settings and exact positive minor units', () => {
  expect(paymentFieldPropsSchema.parse({ amount: 'money(quantity, "TRY")', description: { tr: 'Ücret' }, mode: 'authorize' }))
    .toMatchObject({ mode: 'authorize' })
  expect(paymentFieldPropsSchema.safeParse({ amount: 100, description: { en: 'Fee' }, mode: 'capture' }).success).toBe(false)
  expect(paymentQuoteAmountSchema.parse({ amountMinor: 425, currency: 'TRY' })).toEqual({ amountMinor: 425, currency: 'TRY' })
  for (const [amountMinor, currency] of [[0, 'TRY'], [-10, 'TRY'], [2.4, 'TRY'], [Number.MAX_SAFE_INTEGER + 1, 'TRY'], [1, 'try'], [1, 'AAAA']]) {
    expect(paymentQuoteAmountSchema.safeParse({ amountMinor, currency }).success).toBe(false)
  }
})

test('accepts checkout mappings to node IDs and rejects legacy data keys as addresses', () => {
  const payment = { amount: 'money(5, "TRY")', description: { tr: 'Ücret' }, mode: 'capture' }
  expect(paymentFieldPropsSchema.parse({ ...payment, checkoutFields: { buyer_name: 'nd_01' } }))
    .toMatchObject({ checkoutFields: { buyer_name: 'nd_01' } })
  expect(paymentFieldPropsSchema.safeParse({ ...payment, checkoutFields: { buyer_name: 'applicant' } }).success).toBe(false)
})

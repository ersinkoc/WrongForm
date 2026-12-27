import { v } from '@oxog/vld'

export const stripeConfig = v.strictObject({
  mode: v.enum(['test', 'live']).meta({ title: 'Stripe account mode',
    'x-wrongform-label': { en: 'Stripe account mode', tr: 'Stripe hesap modu' },
    'x-wrongform-options': { test: { en: 'Test', tr: 'Test' }, live: { en: 'Live', tr: 'Canlı' } } }).default('test'),
})

export type StripeConfig = v.infer<typeof stripeConfig>

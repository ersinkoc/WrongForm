import { v } from '@oxog/vld'

export const stripeConfig = v.strictObject({
  mode: v.enum(['test', 'live']).meta({ title: 'Stripe account mode' }).default('test'),
})

export type StripeConfig = v.infer<typeof stripeConfig>

import { v } from '@oxog/vld'

export const iyzicoConfig = v.strictObject({
  mode: v.enum(['sandbox', 'live']).meta({ title: 'iyzico account mode' }).default('sandbox'),
  language: v.enum(['tr', 'en']).meta({ title: 'Checkout language' }).default('tr'),
})

export type IyzicoConfig = v.infer<typeof iyzicoConfig>

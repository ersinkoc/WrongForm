import { v } from '@oxog/vld'
import { dataKeySchema, exprSchema, moneySchema, nodeIdSchema, textSchema } from './validators.js'

export const checkoutFieldMappingSchema = v.record(dataKeySchema, nodeIdSchema)

export const paymentFieldPropsSchema = v.strictObject({
  amount: exprSchema, description: textSchema, mode: v.enum(['capture', 'authorize']),
  checkoutFields: checkoutFieldMappingSchema.exactOptional(),
})

export const paymentQuoteAmountSchema = moneySchema.extend({
  amountMinor: v.number().int().positive().max(Number.MAX_SAFE_INTEGER),
  currency: v.string().regex(/^[A-Z]{3}$/u),
})

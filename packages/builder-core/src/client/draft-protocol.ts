import { v } from '@oxog/vld'
import { formSchema } from '@wrongform/schema'
import { opSchema, transactionModeSchema } from '../ops/schemas.js'

export const revisionSchema = v.number().int().min(0).max(Number.MAX_SAFE_INTEGER)
export const revisionQuerySchema: v.Schema<string, unknown, unknown> = v.string().regex(/^(?:0|[1-9][0-9]{0,15})$/u)
  .refine(text => Number.isSafeInteger(Number(text)), 'Expected a safe revision number.')

const identifier = v.string().max(128).regex(/^[A-Za-z0-9_-][A-Za-z0-9_.:~-]*$/u)
export const draftEnvelopeSchema = v.strictObject({ opId: identifier, op: opSchema })
export const draftRequestSchema = v.strictObject({
  baseRev: revisionSchema,
  tx: v.strictObject({
    txId: identifier, source: v.enum(['user', 'ai', 'mcp', 'import']),
    label: v.string().max(200).exactOptional(), mode: transactionModeSchema, ops: v.array(draftEnvelopeSchema).min(1).max(128),
  }),
})
export type DraftRequest = v.infer<typeof draftRequestSchema>

const revisioned = draftEnvelopeSchema.extend({ rev: revisionSchema, txId: identifier })
const pathSegment: v.Schema<string | number, unknown, unknown> = v.union([v.string(), v.number()])
export const draftResponseSchema = v.strictObject({ schema: formSchema, rev: revisionSchema })
export const draftHistorySchema = v.strictObject({ rev: revisionSchema, items: v.array(revisioned) })
export const draftReceiptSchema = v.strictObject({
  rev: revisionSchema,
  applied: v.array(revisioned),
  transformed: v.array(identifier),
  rejected: v.array(v.strictObject({
    opId: identifier, code: v.string(), path: v.array<string | number>(pathSegment).exactOptional(),
  })),
})
export type DraftReceipt = v.infer<typeof draftReceiptSchema>

import { v } from '@oxog/vld'
import { formSchema } from '@wrongform/schema'
import { opSchema, transactionModeSchema } from '../ops/schemas.js'
import type { BuilderReceipt } from './transport.js'

export const revisionSchema = v.number().int().min(0).max(Number.MAX_SAFE_INTEGER)
export const revisionQuerySchema: v.Schema<string, unknown, unknown> = v.string().regex(/^(?:0|[1-9][0-9]{0,15})$/u)
  .refine(text => Number.isSafeInteger(Number(text)), 'Expected a safe revision number.')

export const formIdSchema = v.string().regex(/^frm_[0-9A-HJKMNP-TV-Z]{26}$/u)
export const draftIdentifierSchema = v.string().max(128).regex(/^[A-Za-z0-9_-][A-Za-z0-9_.:~-]*$/u)
export const MAX_DRAFT_LABEL_LENGTH = 200
export const MAX_DRAFT_OPS = 128
export const draftEnvelopeSchema = v.strictObject({ opId: draftIdentifierSchema, op: opSchema })
export const draftTransactionShape = v.strictObject({
  txId: draftIdentifierSchema, source: v.enum(['user', 'ai', 'mcp', 'import']),
  label: v.string().max(MAX_DRAFT_LABEL_LENGTH).exactOptional(), mode: transactionModeSchema, ops: v.array(draftEnvelopeSchema).min(1).max(MAX_DRAFT_OPS),
})
export const draftRequestSchema = v.strictObject({ baseRev: revisionSchema, tx: draftTransactionShape })
export type DraftRequest = v.infer<typeof draftRequestSchema>

export const revisionedDraftOpSchema = draftEnvelopeSchema.extend({ rev: revisionSchema, txId: draftIdentifierSchema })
const pathSegment: v.Schema<string | number, unknown, unknown> = v.union([v.string(), v.number()])
export const draftCheckIssueSchema = v.strictObject({
  code: v.string().min(1), severity: v.enum(['error', 'warning']), path: v.array<string | number>(pathSegment),
  message: v.string().exactOptional(), start: v.number().int().min(0).exactOptional(), end: v.number().int().min(0).exactOptional(),
  cycle: v.array(v.string()).exactOptional(),
})
export const draftCheckResultSchema = v.strictObject({ rev: revisionSchema, valid: v.boolean(), issues: v.array(draftCheckIssueSchema) })
export type DraftCheckIssue = v.infer<typeof draftCheckIssueSchema>
export type DraftCheckResult = v.infer<typeof draftCheckResultSchema>

export const draftResponseSchema = v.strictObject({ schema: formSchema, rev: revisionSchema })
export const draftHistorySchema = v.strictObject({ rev: revisionSchema, items: v.array(revisionedDraftOpSchema) })
export const draftReceiptSchema = v.strictObject({
  rev: revisionSchema,
  applied: v.array(revisionedDraftOpSchema),
  transformed: v.array(draftIdentifierSchema),
  rejected: v.array(v.strictObject({
    opId: draftIdentifierSchema, code: v.string(), path: v.array<string | number>(pathSegment).exactOptional(),
  })),
})
export type DraftReceipt = v.infer<typeof draftReceiptSchema>

export function builderReceipt(receipt: DraftReceipt): BuilderReceipt {
  return {
    ...receipt, rejected: receipt.rejected.map(({ path, ...issue }) => ({ ...issue, ...(path !== undefined && { path }) })),
  }
}

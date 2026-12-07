import { v } from '@oxog/vld'

export const digitizeFieldType = v.enum(['text', 'textarea', 'number', 'date', 'email', 'phone', 'select', 'radio', 'checkboxes',
  'checkbox', 'signature', 'file', 'address', 'id-number', 'money', 'table'])
export const digitizeFieldHint = v.strictObject({
  type: digitizeFieldType, country: v.string().regex(/^[A-Z]{2}$/u).exactOptional(),
})
export type DigitizeFieldType = v.infer<typeof digitizeFieldType>
export type DigitizeFieldHint = v.infer<typeof digitizeFieldHint>

export const digitizeJobId = v.string().regex(/^aij_[0-9A-HJKMNP-TV-Z]{26}$/u)
export const digitizeJobAccepted = v.strictObject({ id: digitizeJobId, status: v.literal('queued') })
export const digitizeJobProgress = v.strictObject({
  id: digitizeJobId, status: v.enum(['queued', 'running', 'ready', 'failed']),
  revision: v.number().int().min(1).max(Number.MAX_SAFE_INTEGER),
  processedPages: v.number().int().min(0).max(20), totalPages: v.number().int().min(1).max(20).nullable(),
  failureCode: v.string().nullable(),
})
export const digitizeJobResult = v.strictObject({
  extraction: v.record(v.string(), v.json()), proposal: v.record(v.string(), v.json()),
})
export const digitizeJobStatus = digitizeJobProgress.extend({ result: digitizeJobResult.nullable() })
  .refine(({ status, result }) => (status === 'ready') === (result !== null), 'A ready job must contain a form proposal.')
export type DigitizeJobProgress = v.infer<typeof digitizeJobProgress>
export type DigitizeJobStatus = v.infer<typeof digitizeJobStatus>

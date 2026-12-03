import { v } from '@oxog/vld'

export const latestSubmissionNumberSchema = v.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER)
export const responseNoticeSchema = v.strictObject({
  t: v.literal('responsesChanged'),
  formId: v.string().regex(/^frm_[0-9A-HJKMNP-TV-Z]{26}$/u),
  latestNumber: latestSubmissionNumberSchema,
})

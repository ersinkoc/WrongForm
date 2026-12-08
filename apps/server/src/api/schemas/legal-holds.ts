import { v } from '@oxog/vld'
import { formIdSchema } from './forms.js'
import { submissionIdSchema } from './submissions.js'

export const legalHoldId = v.string().regex(/^lhd_[0-9A-HJKMNP-TV-Z]{26}$/u)
export const legalHoldStatus = v.enum(['active', 'released', 'all'])
const userId = v.string().regex(/^usr_[0-9A-HJKMNP-TV-Z]{26}$/u)
const subjectFields = {
  subjectType: v.enum(['form', 'submission']),
  subjectId: v.union([formIdSchema, submissionIdSchema]),
}
const reason = v.string().trim().min(1)
  .refine(value => !value.includes('\0') && !/[\uD800-\uDFFF]/u.test(value) && Buffer.byteLength(value, 'utf8') <= 4_096, 'Enter a reason up to 4,096 UTF-8 bytes.')

export const createLegalHold = v.strictObject({ ...subjectFields, reason })
  .refine(({ subjectType, subjectId }) => (subjectType === 'form' ? formIdSchema : submissionIdSchema).safeParse(subjectId).success,
    'Choose a subject matching the selected type.')
export const legalHoldSummary = v.strictObject({
  id: legalHoldId, ...subjectFields, createdBy: userId, createdAt: v.iso.datetime(),
  releasedBy: userId.nullable(), releasedAt: v.iso.datetime().nullable(),
})
export const legalHoldDetail = legalHoldSummary.extend({ reason })
export const legalHoldPage = v.strictObject({ items: v.array(legalHoldSummary), nextCursor: v.string().nullable() })

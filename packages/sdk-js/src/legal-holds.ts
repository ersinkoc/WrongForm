import { v } from '@oxog/vld'

export const legalHoldStatus = v.enum(['active', 'released', 'all'])
export const legalHoldSubject = v.enum(['form', 'submission'])
export const legalHoldSubjectId = {
  form: v.string().regex(/^frm_[0-9A-HJKMNP-TV-Z]{26}$/u),
  submission: v.string().regex(/^sub_[0-9A-HJKMNP-TV-Z]{26}$/u),
}
const userId = v.string().regex(/^usr_[0-9A-HJKMNP-TV-Z]{26}$/u)
export const legalHoldSummary = v.strictObject({
  id: v.string().regex(/^lhd_[0-9A-HJKMNP-TV-Z]{26}$/u),
  subjectType: legalHoldSubject, subjectId: v.union([legalHoldSubjectId.form, legalHoldSubjectId.submission]),
  createdBy: userId, createdAt: v.iso.datetime(), releasedBy: userId.nullable(), releasedAt: v.iso.datetime().nullable(),
})
export const legalHoldDetail = legalHoldSummary.extend({ reason: v.string() })
export const legalHoldPage = v.strictObject({ items: v.array(legalHoldSummary), nextCursor: v.string().nullable() })
export type LegalHold = v.infer<typeof legalHoldSummary>
export type LegalHoldDetail = v.infer<typeof legalHoldDetail>
export type LegalHoldPage = v.infer<typeof legalHoldPage>
export type LegalHoldStatus = v.infer<typeof legalHoldStatus>
export type LegalHoldSubject = v.infer<typeof legalHoldSubject>
export type CreateLegalHold = Pick<LegalHold, 'subjectType' | 'subjectId'> & { readonly reason: string }

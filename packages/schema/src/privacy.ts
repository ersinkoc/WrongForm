import { v } from '@oxog/vld'

export const privacyRequestIdSchema = v.string().regex(/^gdr_[0-9A-HJKMNP-TV-Z]{26}$/u)
export const privacyRequestKindSchema = v.enum(['export', 'erase'])
export const privacySubjectEmailSchema = v.string().trim().toLowerCase().pipe(v.email().max(254))
export const createPrivacyRequestSchema = v.strictObject({ kind: privacyRequestKindSchema, email: privacySubjectEmailSchema })
export const privacyRequestSchema = v.strictObject({
  id: privacyRequestIdSchema,
  kind: privacyRequestKindSchema,
  status: v.enum(['recorded', 'processing', 'completed', 'failed']),
  createdAt: v.iso.datetime(),
  completedAt: v.iso.datetime().nullable(),
})
export const privacyRequestPageSchema = v.strictObject({ items: v.array(privacyRequestSchema), nextCursor: v.string().nullable() })
export type CreatePrivacyRequest = v.infer<typeof createPrivacyRequestSchema>
export type PrivacyRequest = v.infer<typeof privacyRequestSchema>
export type PrivacyRequestPage = v.infer<typeof privacyRequestPageSchema>

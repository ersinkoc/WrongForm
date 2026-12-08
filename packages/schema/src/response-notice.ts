import { v } from '@oxog/vld'

export const latestSubmissionNumberSchema = v.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER)
export const responseNoticeSchema = v.strictObject({
  t: v.literal('responsesChanged'),
  formId: v.string().regex(/^frm_[0-9A-HJKMNP-TV-Z]{26}$/u),
  latestNumber: latestSubmissionNumberSchema,
})

export const notificationNoticeSchema = v.strictObject({ t: v.literal('notificationsChanged') })
export const watchNotificationsSchema = v.strictObject({ t: v.literal('watchNotifications') })
export const watchResponsesSchema = v.strictObject({
  t: v.literal('watchResponses'), formId: responseNoticeSchema.shape.formId,
})
export type RealtimeNoticeSubscription = v.infer<typeof watchResponsesSchema> | v.infer<typeof watchNotificationsSchema>

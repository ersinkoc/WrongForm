import { v } from '@oxog/vld'

export const notificationIdSchema = v.string().regex(/^ntf_[0-9A-HJKMNP-TV-Z]{26}$/u)
export const workflowNotificationKindSchema = v.enum(['task_assigned', 'task_reminded', 'task_reassigned', 'task_escalated', 'run_failed', 'note_mentioned', 'workflow_notice'])
export const workflowNotificationTargetSchema = v.strictObject({
  taskId: v.string().regex(/^wft_[0-9A-HJKMNP-TV-Z]{26}$/u),
  submissionId: v.string().regex(/^sub_[0-9A-HJKMNP-TV-Z]{26}$/u),
  formId: v.string().regex(/^frm_[0-9A-HJKMNP-TV-Z]{26}$/u),
})
export const workflowFailureNoticeTargetSchema = v.strictObject({
  runId: v.string().regex(/^wfr_[0-9A-HJKMNP-TV-Z]{26}$/u),
  submissionId: workflowNotificationTargetSchema.shape.submissionId,
  formId: workflowNotificationTargetSchema.shape.formId,
})
const workflowMentionTargetSchema = v.strictObject({
  noteId: v.string().regex(/^evt_[0-9A-HJKMNP-TV-Z]{26}$/u),
  submissionId: workflowNotificationTargetSchema.shape.submissionId,
  formId: workflowNotificationTargetSchema.shape.formId,
})
export const workflowNoticeTargetSchema = v.union([workflowNotificationTargetSchema, workflowFailureNoticeTargetSchema, workflowMentionTargetSchema])
const noticeFields = {
  id: notificationIdSchema, createdAt: v.iso.datetime({ offset: true }), readAt: v.iso.datetime({ offset: true }).nullable(),
}
export const workflowNotificationSchema = v.discriminatedUnion('kind', [
  v.strictObject({ ...noticeFields, kind: v.literal('task_assigned'), target: workflowNotificationTargetSchema }),
  v.strictObject({ ...noticeFields, kind: v.literal('task_reminded'), target: workflowNotificationTargetSchema }),
  v.strictObject({ ...noticeFields, kind: v.literal('task_reassigned'), target: workflowNotificationTargetSchema }),
  v.strictObject({ ...noticeFields, kind: v.literal('task_escalated'), target: workflowNotificationTargetSchema }),
  v.strictObject({ ...noticeFields, kind: v.literal('run_failed'), target: workflowFailureNoticeTargetSchema }),
  v.strictObject({ ...noticeFields, kind: v.literal('workflow_notice'), target: workflowFailureNoticeTargetSchema }),
  v.strictObject({ ...noticeFields, kind: v.literal('note_mentioned'), target: workflowMentionTargetSchema }),
])
export const workflowNotificationsSchema = v.strictObject({
  items: v.array(workflowNotificationSchema),
  unread: v.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),
})
export type WorkflowNotifications = v.infer<typeof workflowNotificationsSchema>

export const workflowNotificationPreferencesSchema = v.strictObject({ inApp: v.boolean(), email: v.boolean(), dailyDigest: v.boolean() })
export const workflowNotificationPreferencesPatchSchema = v.strictObject({
  inApp: v.boolean().exactOptional(), email: v.boolean().exactOptional(), dailyDigest: v.boolean().exactOptional(),
})
export type WorkflowNotificationPreferences = v.infer<typeof workflowNotificationPreferencesSchema>
export type WorkflowNotificationPreferencesPatch = v.infer<typeof workflowNotificationPreferencesPatchSchema>

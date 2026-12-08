import { v } from '@oxog/vld'

export const notificationIdSchema = v.string().regex(/^ntf_[0-9A-HJKMNP-TV-Z]{26}$/u)
export const workflowNotificationKindSchema = v.enum(['task_assigned', 'task_reminded', 'task_reassigned'])
export const workflowNotificationTargetSchema = v.strictObject({
  taskId: v.string().regex(/^wft_[0-9A-HJKMNP-TV-Z]{26}$/u),
  submissionId: v.string().regex(/^sub_[0-9A-HJKMNP-TV-Z]{26}$/u),
  formId: v.string().regex(/^frm_[0-9A-HJKMNP-TV-Z]{26}$/u),
})
export const workflowNotificationSchema = v.strictObject({
  id: notificationIdSchema, kind: workflowNotificationKindSchema, target: workflowNotificationTargetSchema,
  createdAt: v.iso.datetime({ offset: true }), readAt: v.iso.datetime({ offset: true }).nullable(),
})
export const workflowNotificationsSchema = v.strictObject({
  items: v.array(workflowNotificationSchema),
  unread: v.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),
})
export type WorkflowNotifications = v.infer<typeof workflowNotificationsSchema>

export const workflowNotificationPreferencesSchema = v.strictObject({ inApp: v.boolean() })
export type WorkflowNotificationPreferences = v.infer<typeof workflowNotificationPreferencesSchema>

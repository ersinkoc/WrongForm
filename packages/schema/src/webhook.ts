import { v } from '@oxog/vld'

export const webhookEventTypes = [
  'form.published', 'submission.created', 'submission.status_changed', 'submission.assigned', 'submission.tagged',
  'file.uploaded', 'file.accepted', 'file.rejected',
] as const

export const webhookEventSchema = v.enum(webhookEventTypes)
export type WebhookEventType = v.infer<typeof webhookEventSchema>

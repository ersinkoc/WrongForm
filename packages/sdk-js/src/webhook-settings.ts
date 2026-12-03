import { v } from '@oxog/vld'
import { webhookEventSchema } from '@wrongform/schema'
import type { WebhookEventType } from '@wrongform/schema'

const date = v.iso.datetime({ offset: true })
export const webhookSettings = v.strictObject({
  id: v.string(), name: v.string(), url: v.string(), events: v.array(webhookEventSchema),
  formIds: v.array(v.string()).nullable(), status: v.enum(['active', 'paused', 'disabled', 'archived']),
  createdAt: date, updatedAt: date,
})
export const webhookPage = v.strictObject({ items: v.array(webhookSettings), nextCursor: v.string().nullable() })
export const issuedWebhook = v.strictObject({ webhook: webhookSettings, secret: v.string() })
export type WebhookSettings = v.infer<typeof webhookSettings>
export interface WebhookInput {
  readonly name: string
  readonly url: string
  readonly events: readonly WebhookEventType[]
  readonly formIds: readonly string[] | null
}
export type WebhookUpdate = Partial<WebhookInput> & { readonly status?: 'active' | 'paused' }

export const webhookDelivery = v.strictObject({
  id: v.string(), eventId: v.string(), eventType: webhookEventSchema, formId: v.string().nullable(),
  status: v.enum(['pending', 'succeeded', 'failed', 'dead', 'cancelled']),
  attemptCount: v.number().int().min(0).max(10), createdAt: date, nextAttemptAt: date.nullable(), replayOf: v.string().nullable(),
})
const webhookAttempt = v.strictObject({
  attempt: v.number().int().min(1).max(10), outcome: v.enum(['succeeded', 'http_error', 'network_error', 'secret_unavailable']),
  statusCode: v.number().int().min(100).max(599).nullable(), elapsedMs: v.number().int().nonnegative(), startedAt: date,
})
export const webhookDeliveryPage = v.strictObject({ items: v.array(webhookDelivery), nextCursor: v.string().nullable() })
export const webhookDeliveryDetail = v.strictObject({ delivery: webhookDelivery, attempts: v.array(webhookAttempt) })
export type WebhookDelivery = v.infer<typeof webhookDelivery>
export type WebhookAttempt = v.infer<typeof webhookAttempt>
export type WebhookDeliveryDetail = v.infer<typeof webhookDeliveryDetail>

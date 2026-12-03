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

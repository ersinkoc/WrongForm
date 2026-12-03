import { v } from '@oxog/vld'
import { webhookEndpointSchema } from '@wrongform/kernel'
import { formIdSchema } from './forms.js'

export const webhookIdSchema = v.string().regex(/^whk_[0-9A-HJKMNP-TV-Z]{26}$/u)
export const webhookEventSchema = v.enum([
  'form.published', 'submission.created', 'submission.status_changed', 'submission.assigned', 'submission.tagged',
  'file.uploaded', 'file.accepted', 'file.rejected',
])
const events = v.array(webhookEventSchema).min(1).max(16)
const formIds = v.array(formIdSchema).min(1).max(100).nullable()
const status = v.enum(['paused', 'active', 'disabled', 'archived'])

export const createWebhookSchema = v.strictObject({
  name: v.string().trim().min(1).max(120), url: webhookEndpointSchema, events, formIds,
})
export const patchWebhookSchema = createWebhookSchema.partial().extend({ status: v.enum(['paused', 'active']).exactOptional() })
export const webhookSchema = createWebhookSchema.extend({
  id: webhookIdSchema, status, createdAt: v.iso.datetime(), updatedAt: v.iso.datetime(),
})
export const issuedWebhookSchema = v.strictObject({ webhook: webhookSchema, secret: v.string().regex(/^[A-Za-z0-9_-]{43}$/u) })
export const webhooksPageSchema = v.strictObject({ items: v.array(webhookSchema), nextCursor: v.string().nullable() })

import { v } from '@oxog/vld'
import { tenantIdSchema } from '@wrongform/kernel'

export const jobsViewSchema = v.enum(['queues', 'dead'])
export const deliveryIdSchema = v.string().regex(/^job_[0-9A-HJKMNP-TV-Z]{26}$/u)
export const queueIdSchema = v.string().regex(/^[\w./-]+$/u)
const count = v.number().int().min(0).max(Number.MAX_SAFE_INTEGER)
const queueStatus = v.strictObject({
  id: queueIdSchema, paused: v.boolean(), queued: count, deferred: count, blocked: count,
  ready: count, active: count, failed: count, total: count,
})
const deadDelivery = v.strictObject({
  id: deliveryIdSchema, eventId: v.string().regex(/^evt_[0-9A-HJKMNP-TV-Z]{26}$/u), tenantId: tenantIdSchema.nullable(),
  consumer: v.string().min(1), attempt: v.number().int().min(1).max(10),
})

export const platformJobsSchema = v.union([
  v.strictObject({ view: v.literal('queues'), items: v.array(queueStatus), nextCursor: v.string().nullable() }),
  v.strictObject({ view: v.literal('dead'), items: v.array(deadDelivery), nextCursor: v.string().nullable() }),
])

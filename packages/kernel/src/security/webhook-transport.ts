import { v } from '@oxog/vld'
import type { PluginWebhookTransport } from '@wrongform/plugin-sdk'
import { WfError } from '../errors.js'
import { eventTypeSchema } from '../events/catalog.js'
import { createSafeFetch } from './safe-fetch.js'
import { createWebhookAddressPolicy, createWebhookPortPolicy } from './webhook-targets.js'
import type { PrivateWebhookTarget } from './webhook-targets.js'

const maximumBodyBytes = 1_048_576
export const webhookEndpointSchema = v.string().trim().max(2048).refine(endpoint => {
  const url = URL.parse(endpoint)
  return url !== null && url.protocol === 'https:' && !url.username && !url.password &&
    url.href.length <= 2048 && !url.href.includes('#')
}, 'Expected an HTTPS endpoint without credentials or a fragment')
const deliverySchema = v.strictObject({
  webhookId: v.string().regex(/^whk_[0-9A-HJKMNP-TV-Z]{26}$/u),
  deliveryId: v.string().regex(/^dlv_[0-9A-HJKMNP-TV-Z]{26}$/u),
  eventType: eventTypeSchema.max(160),
  timestamp: v.string().regex(/^(?:0|[1-9][0-9]{0,14})$/u),
  signature: v.string().regex(/^v1=[0-9a-f]{64}$/u),
  body: v.string().min(1).max(maximumBodyBytes),
})

export function createWebhookTransport(options?: Parameters<typeof createSafeFetch>[1],
  privateTargets: readonly PrivateWebhookTarget[] = [], ports?: readonly number[]): Pick<PluginWebhookTransport, 'post'> {
  const addressAllowed = createWebhookAddressPolicy(privateTargets)
  const portAllowed = createWebhookPortPolicy(ports, privateTargets)
  return {
    async post(endpoint, delivery, signal) {
      const target = webhookEndpointSchema.safeParse(endpoint)
      if (!target.success) {
        throw new WfError('validation.webhook_endpoint', 'Expected an HTTPS endpoint without credentials or a fragment')
      }
      const url = new URL(target.data)
      if (!portAllowed(url)) throw new WfError('validation.webhook_port', 'The installation does not allow this webhook port')
      const checked = deliverySchema.safeParse(delivery)
      if (!checked.success || Buffer.byteLength(checked.data.body, 'utf8') > maximumBodyBytes) {
        throw new WfError('validation.webhook_delivery', 'Invalid webhook delivery request')
      }
      const { webhookId, deliveryId, eventType, timestamp, signature, body } = checked.data
      const hostname = url.hostname.replace(/^\[|\]$|\.$/gu, '')
      const fetch = createSafeFetch([hostname], { ...options, addressAllowed })
      const started = performance.now()
      const response = await fetch(url.href, {
        method: 'POST', redirect: 'error', body, stream: true, ...(signal && { signal }),
        headers: {
          'Content-Type': 'application/json', 'WF-Webhook-Id': webhookId, 'WF-Delivery-Id': deliveryId,
          'WF-Event': eventType, 'WF-Timestamp': timestamp, 'WF-Signature': signature,
        },
      })
      const elapsedMs = Math.round(performance.now() - started)
      await response.body?.cancel().catch(() => {})
      return { status: response.status, elapsedMs }
    },
  }
}

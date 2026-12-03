import { expect, test, vi } from 'vitest'
import { createWebhookSender } from './server.js'

const delivery = {
  endpoint: 'https://receiver.example.test/events',
  webhookId: 'whk_' + '1'.repeat(26),
  deliveryId: 'dlv_' + '2'.repeat(26),
  eventType: 'form.published',
  timestamp: '1773663300',
  secret: 'wf_fixture',
  body: '{"kind":"İstanbul"}\n',
}

test('signs the exact UTF-8 bytes and forwards only the delivery fields', async () => {
  const post = vi.fn(async () => ({ status: 204, elapsedMs: 21 }))
  const signal = new AbortController().signal
  await expect(createWebhookSender({ post })(delivery, signal)).resolves.toEqual({ status: 204, elapsedMs: 21 })
  expect(post).toHaveBeenCalledExactlyOnceWith(delivery.endpoint, {
    webhookId: delivery.webhookId, deliveryId: delivery.deliveryId, eventType: delivery.eventType,
    timestamp: delivery.timestamp, body: delivery.body,
    signature: 'v1=636a99f38e8e7ee1537c9893fde22f459fb985795f6668932d69358fb7571d30',
  }, signal)
})

test('does not send an aborted delivery', async () => {
  const post = vi.fn(async () => ({ status: 204, elapsedMs: 21 }))
  const reason = new Error('test shutdown')
  await expect(createWebhookSender({ post })(delivery, AbortSignal.abort(reason))).rejects.toBe(reason)
  expect(post).not.toHaveBeenCalled()
})

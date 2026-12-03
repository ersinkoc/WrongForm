import { defineServer } from '@wrongform/plugin-sdk'
import type { PluginWebhookSender, PluginWebhookTransport } from '@wrongform/plugin-sdk'

export function createWebhookSender({ post }: Pick<PluginWebhookTransport, 'post'>): PluginWebhookSender {
  const encoder = new TextEncoder()
  return async ({ endpoint, secret, ...delivery }, signal) => {
    signal.throwIfAborted()
    const key = await crypto.subtle.importKey('raw', encoder.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
    const digest = new Uint8Array(await crypto.subtle.sign('HMAC', key, encoder.encode(delivery.timestamp + '.' + delivery.body)))
    const signature = 'v1=' + Array.from(digest, byte => byte.toString(16).padStart(2, '0')).join('')
    signal.throwIfAborted()
    return post(endpoint, { ...delivery, signature }, signal)
  }
}

export default defineServer(ctx => { ctx.webhookTransport.registerSender(createWebhookSender(ctx.webhookTransport)) })

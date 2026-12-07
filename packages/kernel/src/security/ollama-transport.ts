import { v } from '@oxog/vld'
import type { OllamaTransport } from '@wrongform/plugin-sdk'
import { WfError } from '../errors.js'
import { createSafeFetch } from './safe-fetch.js'
import { createWebhookAddressPolicy, privateServiceAddressSchema } from './webhook-targets.js'

const localOrigin = 'http://127.0.0.1:11434'
const localAddress = '127.0.0.1'
const imageMessage = v.object({ images: v.array(v.string()).min(1) })

function chatTimeoutMs(payload: Readonly<Record<string, unknown>>) {
  const { messages } = payload
  const containsImages = Array.isArray(messages) && messages.some(message => imageMessage.safeParse(message).success)
  return containsImages ? 240_000 : 120_000
}

export const ollamaConfiguration = v.strictObject({
  origin: v.string().trim().max(2048).refine(raw => {
    const url = URL.parse(raw)
    if (!url || url.pathname !== '/' || url.username || url.password || /[?#*]/u.test(url.href) || url.hostname.endsWith('.')) return false
    return url.protocol === 'https:' || raw === localOrigin || raw === localOrigin + '/'
  }, 'Expected the loopback Ollama origin or a private HTTPS origin.'),
  address: v.string(),
  cloudDisabled: v.literal(true),
}).refine(({ origin, address }) => new URL(origin).origin === localOrigin
  ? address === localAddress : privateServiceAddressSchema.safeParse(address).success,
'Expected exactly one address eligible for the selected Ollama origin.')

type TransportOptions = Pick<NonNullable<Parameters<typeof createSafeFetch>[1]>, 'lookup' | 'connect'>

export function createOllamaTransport(raw: v.infer<typeof ollamaConfiguration>, options: TransportOptions = {}): OllamaTransport {
  const parsed = ollamaConfiguration.safeParse(raw)
  if (!parsed.success) throw new WfError('validation.ollama_configuration', 'Invalid private Ollama configuration')
  const target = new URL(parsed.data.origin)
  const privateAddressAllowed = target.origin === localOrigin ? undefined
    : createWebhookAddressPolicy([{ origin: target.origin, ips: [parsed.data.address] }])
  const fetch = createSafeFetch([target.hostname.replace(/^\[|\]$/gu, '')], {
    ...options,
    addressAllowed: (url, address) => url.origin === target.origin && (privateAddressAllowed
      ? privateAddressAllowed(url, address) : address.family === 4 && address.address === localAddress),
  })

  return {
    listModels: signal => fetch(new URL('/api/tags', target).href, { redirect: 'error', ...(signal && { signal }) }),
    inspectModel: (model, signal) => fetch(new URL('/api/show', target).href, {
      method: 'POST', redirect: 'error', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ model }), ...(signal && { signal }),
    }),
    chat: (payload, { stream, signal }) => fetch(new URL('/api/chat', target).href, {
      method: 'POST', redirect: 'error', timeoutMs: chatTimeoutMs(payload), stream,
      headers: { 'content-type': 'application/json', accept: stream ? 'application/x-ndjson' : 'application/json' },
      body: JSON.stringify(payload), ...(signal && { signal }),
    }),
  }
}

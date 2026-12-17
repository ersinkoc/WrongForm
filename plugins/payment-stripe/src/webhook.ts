import { v } from '@oxog/vld'

const clockTolerance = 300_000
export const signingSecret = v.string().max(512).regex(/^whsec_[A-Za-z0-9_]+$/u)
const envelope = v.object({
  object: v.literal('event'), id: v.string().max(256).regex(/^evt_[A-Za-z0-9]+$/u),
  type: v.string().max(128), livemode: v.boolean(),
  data: v.object({ object: v.unknown() }),
})

export async function verifyStripeEvent(request: Request, secret: string, now: Date) {
  const header = request.headers.get('stripe-signature')
  if (!header || header.length > 1024) return
  const parts = header.split(',').map(part => part.trim())
  const timestamps = parts.filter(part => part.startsWith('t='))
  const timestamp = timestamps[0]?.slice(2)
  if (timestamps.length !== 1 || !timestamp || !/^\d{1,12}$/u.test(timestamp)
      || Math.abs(now.getTime() - Number(timestamp) * 1000) > clockTolerance) return
  const signatures = parts.filter(part => /^v1=[a-f0-9]{64}$/u.test(part)).map(part => part.slice(3))
  if (signatures.length === 0) return
  const body = new Uint8Array(await request.arrayBuffer())
  const encoder = new TextEncoder()
  const prefix = encoder.encode(timestamp + '.')
  const signed = new Uint8Array(prefix.length + body.length)
  signed.set(prefix)
  signed.set(body, prefix.length)
  const key = await crypto.subtle.importKey('raw', encoder.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['verify'])
  const matches = await Promise.all(signatures.map(signature => crypto.subtle.verify('HMAC', key,
    Uint8Array.from(signature.match(/../gu) ?? [], byte => Number.parseInt(byte, 16)), signed)))
  if (!matches.includes(true)) return
  try {
    return envelope.safeParse(JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(body))).data
  } catch {
    return
  }
}

const timestampPattern = /^(?:0|[1-9][0-9]{0,14})$/u
const signaturePattern = /^v1=([0-9A-Fa-f]{64})$/u
const acceptedClockSkewSeconds = 300

/** Verifies the timestamp and signature against the original HTTP body. */
export async function verifyWebhook(
  rawBody: string | Uint8Array,
  headers: HeadersInit,
  secret: string,
  { now = new Date() }: { readonly now?: Date } = {},
): Promise<boolean> {
  let received: Headers
  try { received = new Headers(headers) } catch { return false }
  const timestamp = received.get('WF-Timestamp')
  const signature = signaturePattern.exec(received.get('WF-Signature') ?? '')?.[1]
  if (!secret || !timestamp || !timestampPattern.test(timestamp) || !signature) return false

  const nowSeconds = Math.floor(now.getTime() / 1_000)
  if (!Number.isFinite(nowSeconds) || Math.abs(nowSeconds - Number(timestamp)) > acceptedClockSkewSeconds) return false

  const encoder = new TextEncoder()
  const prefix = encoder.encode(timestamp + '.')
  const body = typeof rawBody === 'string' ? encoder.encode(rawBody) : rawBody
  const signed = new Uint8Array(prefix.length + body.length)
  signed.set(prefix, 0)
  signed.set(body, prefix.length)

  const digest = new Uint8Array(32)
  for (let index = 0; index < digest.length; index += 1) {
    digest[index] = Number.parseInt(signature.slice(index * 2, index * 2 + 2), 16)
  }
  const key = await crypto.subtle.importKey('raw', encoder.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['verify'])
  return crypto.subtle.verify('HMAC', key, digest, signed)
}

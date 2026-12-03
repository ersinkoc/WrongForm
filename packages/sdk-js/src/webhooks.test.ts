import { expect, test } from 'vitest'
import { verifyWebhook } from './index.js'

const now = new Date('2026-03-16T12:15:00Z')
const time = Math.floor(now.getTime() / 1000)
const secret = 'örnek-webhook-anahtarı'
const body = '{\n  "type": "form.published", "name": "Eğitim 🌱"\n}'
const bytes = new TextEncoder().encode(body)

async function headers(timestamp = String(time)) {
  const encoder = new TextEncoder()
  const key = await crypto.subtle.importKey('raw', encoder.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  const signature = await crypto.subtle.sign('HMAC', key, encoder.encode(timestamp + '.' + body))
  const hex = Array.from(new Uint8Array(signature), byte => byte.toString(16).padStart(2, '0')).join('')
  return new Headers({ 'WF-Timestamp': timestamp, 'WF-Signature': 'v1=' + hex })
}

test('verifies the exact UTF-8 webhook body with either text or bytes', async () => {
  const signed = await headers()
  await expect(verifyWebhook(bytes, signed, secret, { now })).resolves.toBe(true)
  await expect(verifyWebhook(body, Object.fromEntries(signed), secret, { now })).resolves.toBe(true)
  await expect(verifyWebhook(JSON.stringify(JSON.parse(body)), signed, secret, { now })).resolves.toBe(false)
  await expect(verifyWebhook(bytes, signed, 'different-key', { now })).resolves.toBe(false)
  await expect(verifyWebhook(bytes, signed, '', { now })).resolves.toBe(false)
})

test('enforces a five-minute signature window in either direction', async () => {
  for (const [seconds, valid] of [[-301, false], [-300, true], [300, true], [301, false]] as const) {
    const signed = await headers(String(time + seconds))
    await expect(verifyWebhook(bytes, signed, secret, { now })).resolves.toBe(valid)
  }
  await expect(verifyWebhook(bytes, await headers(), secret, { now: new Date(Number.NaN) })).resolves.toBe(false)
})

test('rejects duplicate headers and noncanonical signature metadata', async () => {
  const signed = await headers()
  const timestamp = signed.get('wf-timestamp') ?? expect.unreachable('Missing fixture timestamp')
  const signature = signed.get('wf-signature') ?? expect.unreachable('Missing fixture signature')
  for (const header of [
    new Headers(),
    { 'WF-Timestamp': timestamp, 'WF-Signature': signature.replace('v1=', 'v2=') },
    { 'WF-Timestamp': timestamp, 'WF-Signature': 'v1=' + 'x'.repeat(64) },
    { 'WF-Timestamp': timestamp, 'WF-Signature': signature + ', ' + signature },
    { 'WF-Timestamp': timestamp + ', ' + timestamp, 'WF-Signature': signature },
    await headers('0' + timestamp),
    await headers(timestamp + '.0'),
  ]) await expect(verifyWebhook(bytes, header, secret, { now })).resolves.toBe(false)
})

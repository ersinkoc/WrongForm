import { expect, test } from 'vitest'
import { verifyWebhook } from './index.js'

test('verifies a UTF-8 byte view using native Chromium Web Crypto', async () => {
  const body = '{\n  "type": "form.published", "name": "Eğitim 🌱"\n}'
  const padded = new TextEncoder().encode('prefix:' + body + ':suffix')
  const rawBody = padded.subarray(7, -7)
  const headers = {
    'WF-Timestamp': '1773663300',
    'WF-Signature': 'v1=4c7ca93a1f3b44a42ec5437fa27fa25794802da93edf31b2a2e5c2af3975a0c6',
  }
  const now = new Date('2026-03-16T12:15:00Z')
  await expect(verifyWebhook(rawBody, headers, 'örnek-webhook-anahtarı', { now })).resolves.toBe(true)
  await expect(verifyWebhook(padded, headers, 'örnek-webhook-anahtarı', { now })).resolves.toBe(false)
})

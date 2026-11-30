import { createHmac, timingSafeEqual } from 'node:crypto'

const base32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'

export function encodeBase32(bytes: Uint8Array): string {
  let result = ''
  let bits = 0
  let value = 0
  for (const byte of bytes) {
    value = (value << 8) | byte
    bits += 8
    while (bits >= 5) {
      bits -= 5
      result += base32.charAt((value >>> bits) & 31)
    }
  }
  if (bits > 0) result += base32.charAt((value << (5 - bits)) & 31)
  return result
}

export function totpCode(seed: Uint8Array, counter: number): string {
  const message = Buffer.alloc(8)
  message.writeBigUInt64BE(BigInt(counter))
  const hash = createHmac('sha1', seed).update(message).digest()
  const offset = (hash[19] ?? 0) & 15
  const code = (hash.readUInt32BE(offset) & 0x7fffffff) % 1_000_000
  return String(code).padStart(6, '0')
}

export function matchTotpCounter(seed: Uint8Array, code: string, nowMs: number, lastCounter: number): number | undefined {
  if (!/^\d{6}$/u.test(code)) return
  const candidate = Buffer.from(code)
  const current = Math.floor(nowMs / 30_000)
  for (const counter of [current, current - 1, current + 1]) {
    if (counter >= 0 && counter > lastCounter && timingSafeEqual(candidate, Buffer.from(totpCode(seed, counter)))) return counter
  }
}

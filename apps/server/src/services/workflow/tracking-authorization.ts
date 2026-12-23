import { createHmac, hkdfSync, timingSafeEqual } from 'node:crypto'
import type { InstallationKeySource } from '@wrongform/kernel'
import { lookupKey, opaqueTokenSchema } from '@wrongform/kernel'

const emailLifetimeMs = 10 * 60_000
const timestamp = /^[1-9][0-9]{0,14}$/u

type TrackingAccess = { readonly locator: string; readonly kind: 'legacy' | 'receipt' | 'email' }

export function createTrackingAuthorization(masterKey: InstallationKeySource) {
  const key = Buffer.from(hkdfSync('sha256', lookupKey(masterKey), 'wrongform', 'wrongform.tracking-authorization.v1', 32))
  const sign = (payload: readonly (string | number)[]) =>
    createHmac('sha256', key).update(JSON.stringify(payload)).digest('base64url')
  const matches = (value: string, expected: string) => timingSafeEqual(Buffer.from(value), Buffer.from(expected))

  return {
    receipt(locator: string): string {
      return locator + '.' + sign(['receipt', locator])
    },
    email(locator: string, now: Date): string {
      const deadline = now.getTime() + emailLifetimeMs
      return locator + '.' + deadline + '.' + sign(['email', locator, deadline])
    },
    read(value: unknown, now: Date): TrackingAccess | undefined {
      if (typeof value !== 'string' || value.length > 103) return undefined
      const parts = value.split('.')
      const locator = opaqueTokenSchema.safeParse(parts[0]).data
      if (!locator) return undefined
      if (parts.length === 1) return { locator, kind: 'legacy' }

      const proof = opaqueTokenSchema.safeParse(parts.at(-1)).data
      if (!proof) return undefined
      if (parts.length === 2) {
        if (matches(proof, sign(['receipt', locator]))) return { locator, kind: 'receipt' }
        return undefined
      }

      const deadlinePart = parts[1] ?? ''
      if (parts.length !== 3 || !timestamp.test(deadlinePart)) return undefined
      const deadline = Number(deadlinePart)
      const remaining = deadline - now.getTime()
      if (remaining > 0 && remaining <= emailLifetimeMs && matches(proof, sign(['email', locator, deadline]))) {
        return { locator, kind: 'email' }
      }
      return undefined
    },
  }
}

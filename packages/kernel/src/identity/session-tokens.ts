import { createHash, createHmac, createSecretKey, hkdfSync, randomBytes, timingSafeEqual } from 'node:crypto'
import { v } from '@oxog/vld'
import { WfError } from '../errors.js'

export const opaqueTokenSchema = v.string().regex(/^[A-Za-z0-9_-]{42}[AEIMQUYcgkosw048]$/u)
export const createOpaqueToken = () => randomBytes(32).toString('base64url')
export const digestOpaqueToken = (token: string) => createHash('sha256').update(token).digest('hex')

export function createSessionTokens(masterKey: Uint8Array) {
  if (masterKey.byteLength !== 32) throw new WfError('validation.session_config', 'Invalid management session configuration')
  const key = createSecretKey(Buffer.from(hkdfSync('sha256', masterKey, '', 'wrongform/session-csrf/v1', 32)))
  const csrf = (token: string) => createHmac('sha256', key).update(token).digest('base64url')
  return {
    create: createOpaqueToken,
    valid: (token: string) => opaqueTokenSchema.safeParse(token).success,
    digest: digestOpaqueToken,
    csrf,
    matchesCsrf(token: string, candidate: string): boolean {
      const expected = Buffer.from(csrf(token))
      const value = Buffer.from(candidate)
      return expected.length === value.length && timingSafeEqual(expected, value)
    },
  }
}

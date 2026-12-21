import { v } from '@oxog/vld'
import { defineServer, SigningIdentityUnavailableError } from '@wrongform/plugin-sdk'
import { createDetachedCadesSignature, validateSigningIdentity } from './cades.js'
import { signingConfig } from './config.js'
import { signPdf } from './pdf-signature.js'
import { maxPkcs12Bytes, readPkcs12Identity } from './pkcs12.js'
import { createHttpTimestampAuthority, parseTimestampAuthority } from './tsa.js'

const maxBase64Length = 4 * Math.ceil(maxPkcs12Bytes / 3)
const identitySchema = v.strictObject({
  pkcs12: v.string().min(4).max(maxBase64Length),
  password: v.string().min(1).max(256),
})

async function openIdentity(secret: string | null, signal: AbortSignal) {
  if (secret === null) throw new SigningIdentityUnavailableError('Signing identity is not configured')
  try {
    if (secret.length > maxBase64Length + 1600) throw new Error()
    const { pkcs12, password } = identitySchema.parse(JSON.parse(secret))
    const binary = atob(pkcs12)
    if (btoa(binary) !== pkcs12) throw new Error()
    const bytes = Uint8Array.from(binary, byte => byte.charCodeAt(0))
    try {
      return await readPkcs12Identity(bytes, password, signal)
    } finally {
      bytes.fill(0)
    }
  } catch {
    signal.throwIfAborted()
    throw new SigningIdentityUnavailableError('Signing identity could not be opened')
  }
}

export default defineServer(ctx => {
  ctx.tenantSecretValidators.register('identity', async (value, signal) => {
    try {
      const identity = await openIdentity(value, signal)
      await validateSigningIdentity(identity, new Date(), signal)
    } catch { signal.throwIfAborted(); return false }
    return true
  })
  ctx.signingProviders.register({
    name: 'pades-local',
    configSchema: signingConfig,
    async sign(pdf, input, _config, signal) {
      signal.throwIfAborted()
      const identity = await openIdentity(await ctx.secrets.get('identity'), signal)
      const signedAt = new Date()
      return signPdf(pdf, { reason: input.reason, ...(input.visible && { visible: input.visible }), signedAt },
        ranges => createDetachedCadesSignature(ranges, identity, signal, undefined, signedAt))
    },
  })
  ctx.signingProviders.register({
    name: 'pades-timestamped',
    configSchema: signingConfig,
    async sign(pdf, input, _config, signal) {
      signal.throwIfAborted()
      const timestamped = createHttpTimestampAuthority(parseTimestampAuthority(ctx.config.platform()), ctx.net)
      const identity = await openIdentity(await ctx.secrets.get('identity'), signal)
      const signedAt = new Date()
      return signPdf(pdf, { reason: input.reason, ...(input.visible && { visible: input.visible }), signedAt },
        ranges => createDetachedCadesSignature(ranges, identity, signal, timestamped, signedAt))
    },
  })
})

import { v } from '@oxog/vld'
import { WfError } from '@wrongform/kernel'
import type { IdentitySessions, RateLimitRule, WrongformKernel } from '@wrongform/kernel'
import { jsonBodyRoute } from '../../http/json.js'
import type { HttpRequest, HttpRoute } from '../../http/route.js'
import { readSessionCredentials } from '../../http/security.js'
import { clearedSession, issuedSessionCookies, sessionProof } from './session-http.js'

const windowMs = 15 * 60_000
const code = v.string().regex(/^\d{6}$/u)
const recoveryCode = v.string().regex(/^[A-Za-z0-9_-]{21}[AQgw]$/u)
const verificationCode: v.Schema<string, unknown, unknown> = v.union([code, recoveryCode])
const enrollmentSchema = v.strictObject({ secret: v.string(), uri: v.string(), expiresAt: v.iso.datetime({ offset: true }) })
const confirmedSchema = v.strictObject({ recoveryCodes: v.array(recoveryCode).length(10) })
const verifiedSchema = v.strictObject({ mfaRequired: v.literal(false) })
const statusSchema = v.strictObject({ enrolled: v.boolean(), available: v.boolean(), removable: v.boolean().exactOptional() })
type TotpHost = Pick<WrongformKernel, 'plugins' | 'registries'>

export function activeTotpProvider(kernel: TotpHost) {
  const provider = kernel.registries.authProviders.get('auth-totp/totp')
  return provider?.totp && kernel.plugins.status(provider.pluginId)?.state === 'ready' ? provider.totp : null
}

export function createTotpStatusRoute(kernel: TotpHost, sessions: Pick<IdentitySessions, 'totpStatus'>): HttpRoute {
  return {
    method: 'get', path: '/api/v1/me/totp', operationId: 'getOwnTotpStatus', summary: 'Read TOTP enrollment status',
    parameters: [{ in: 'query', name: 'includeRemoval', required: false, schema: v.literal('1') }],
    responses: { 200: { description: 'Current TOTP status', schema: statusSchema } },
    async handler({ request }) {
      const { token } = readSessionCredentials(request)
      const status = token ? await sessions.totpStatus(token) : null
      if (!status) throw new WfError('auth.unauthenticated', 'Authentication is required')
      const provider = activeTotpProvider(kernel)
      const includeRemoval = new URL(request.url).searchParams.get('includeRemoval') === '1'
      return Response.json({ enrolled: status.enrolled, available: provider !== null,
        ...(includeRemoval && { removable: status.removable && typeof provider?.remove === 'function' }),
      }, { headers: { 'Cache-Control': 'no-store' } })
    },
  }
}

function ipLimit({ clientIp }: HttpRequest): RateLimitRule {
  return { namespace: 'mfa-ip', subject: clientIp ?? 'unavailable', limit: 50, windowMs }
}

async function limitedProof(event: HttpRequest) {
  const proof = sessionProof(event.request)
  await event.consumeRateLimit({ namespace: 'mfa', subject: proof.token, limit: 10, windowMs })
  return proof
}

function rotatedSession(credentials: Parameters<typeof issuedSessionCookies>[0], payload: unknown) {
  const headers = new Headers({ 'Cache-Control': 'no-store' })
  for (const cookie of issuedSessionCookies(credentials)) headers.append('Set-Cookie', cookie)
  return Response.json(payload, { headers })
}

export function createTotpRoutes(kernel: TotpHost): readonly HttpRoute[] {
  function findTotp() {
    const provider = activeTotpProvider(kernel)
    if (!provider) {
      throw new WfError('plugin.unavailable', 'The TOTP provider is not available')
    }
    return provider
  }

  const setup: HttpRoute = {
    method: 'post', path: '/api/v1/auth/mfa/totp/setup', operationId: 'startTotpEnrollment', summary: 'Start TOTP enrollment',
    responses: { 200: { description: 'TOTP enrollment material', schema: enrollmentSchema } }, rateLimit: ipLimit,
    async handler({ request }) {
      const proof = sessionProof(request)
      return Response.json(await findTotp().setup(proof), { headers: { 'Cache-Control': 'no-store' } })
    },
  }
  return [setup, {
    ...setup, path: '/api/v1/me/totp', operationId: 'startOwnTotpEnrollment', authentication: 'required',
  }, jsonBodyRoute({
    method: 'post', path: '/api/v1/auth/mfa/totp/confirm', operationId: 'confirmTotpEnrollment', summary: 'Confirm TOTP enrollment',
    body: v.strictObject({ code }), maxBodyBytes: 1_024, rateLimit: ipLimit,
    responses: { 200: { description: 'TOTP recovery codes', schema: confirmedSchema } },
  }, async (event, input) => {
    const proof = await limitedProof(event)
    const result = await findTotp().confirm(proof, input.code)
    return rotatedSession(result, { recoveryCodes: result.recoveryCodes })
  }), jsonBodyRoute({
    method: 'delete', path: '/api/v1/me/totp', operationId: 'removeOwnTotp', summary: 'Remove the current account’s TOTP factor',
    body: v.strictObject({ code }), maxBodyBytes: 1_024, rateLimit: ipLimit,
    responses: { 204: { description: 'Factor removed and account sessions revoked' } },
  }, async (event, input) => {
    const proof = await limitedProof(event)
    const provider = findTotp()
    if (!provider.remove) throw new WfError('plugin.unavailable', 'The TOTP provider does not support removal')
    await provider.remove(proof, input.code)
    return clearedSession()
  }), jsonBodyRoute({
    method: 'post', path: '/api/v1/auth/mfa/verify', operationId: 'verifyMfa', summary: 'Verify the second factor',
    body: v.strictObject({ challengeId: v.string().regex(/^ses_[0-9A-HJKMNP-TV-Z]{26}$/u), method: v.literal('totp'), response: verificationCode }),
    maxBodyBytes: 1_024, rateLimit: ipLimit,
    responses: { 200: { description: 'Verified session', schema: verifiedSchema } },
  }, async (event, input) => {
    const proof = await limitedProof(event)
    const result = await findTotp().verify(proof, input.challengeId, input.response)
    return rotatedSession(result, { mfaRequired: false })
  })]
}

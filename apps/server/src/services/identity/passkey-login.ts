import { v } from '@oxog/vld'
import { createPasskeyChallenges, findPasskeyCredential, opaqueTokenSchema, passkeyAuthenticationOptionsSchema,
  recordPasskeyUse, WfError } from '@wrongform/kernel'
import type { DatabasePools, IdentitySessions, SqlExecutor, WrongformKernel } from '@wrongform/kernel'
import { jsonBodyRoute, jsonResponse } from '../../http/json.js'
import type { HttpRequest, HttpRoute } from '../../http/route.js'
import { activePasskeyProvider, installationPasskeyScope } from './passkey-http.js'
import { primarySignInResponse, primarySignInResult } from './session-http.js'

const assertion = v.object({
  id: v.string().min(1).max(1368).regex(/^[A-Za-z0-9_-]+$/u),
  response: v.object({ userHandle: v.string().min(1).max(128).regex(/^[A-Za-z0-9_-]+$/u).nullable().exactOptional() }),
})
export const passkeyAssertionProof = v.strictObject({ challenge: opaqueTokenSchema, response: v.record(v.string(), v.unknown()) })

export async function verifyPasskeyAssertion(tx: SqlExecutor, provider: NonNullable<ReturnType<typeof activePasskeyProvider>>,
  { origin, rpId, challenge, response, userId, registeredBefore }: {
    readonly origin: string
    readonly rpId: string
    readonly challenge: string
    readonly response: unknown
    readonly userId?: string
    readonly registeredBefore?: Date
  }): Promise<string | null> {
  const candidate = assertion.safeParse(response)
  if (!candidate.success) return null
  const credential = await findPasskeyCredential(tx, { rpId, credentialId: candidate.data.id }, registeredBefore)
  if (!credential || (userId && credential.userId !== userId)) return null
  const { userHandle } = candidate.data.response
  if ((userHandle != null || !userId) && userHandle !== Buffer.from(credential.userId).toString('base64url')) return null
  const normalizedResponse = userHandle === null && typeof response === 'object' && response !== null && 'response' in response
    && typeof response.response === 'object' && response.response !== null
    ? { ...response, response: Object.fromEntries(Object.entries(response.response).filter(([key]) => key !== 'userHandle')) }
    : response
  const counter = await provider.verifyAuthentication({ challenge, origin, rpId, response: normalizedResponse,
    credential: { id: credential.credentialId, counter: credential.counter, publicKey: credential.publicKey } })
  return counter !== null && await recordPasskeyUse(tx, credential, counter) ? credential.userId : null
}

export function createPasskeyLoginRoutes({ database, kernel, sessions, publicUrl }: {
  readonly database: Pick<DatabasePools, 'withPlatform'>
  readonly kernel: Pick<WrongformKernel, 'plugins' | 'registries'>
  readonly sessions: Pick<IdentitySessions, 'issueAfterPasskey' | 'recordLoginFailure'>
  readonly publicUrl: string
}): readonly HttpRoute[] {
  const { origin, rpId, validOrigin } = installationPasskeyScope(publicUrl)
  const scope = { origin, purpose: 'authentication' } as const
  const challenges = createPasskeyChallenges(database)

  function provider() {
    const active = activePasskeyProvider(kernel)
    if (!active) throw new WfError('plugin.unavailable', 'The passkey provider is not available')
    return active
  }

  async function begin(event: HttpRequest) {
    if (!validOrigin || event.customDomain || event.request.headers.get('origin') !== origin) {
      throw new WfError('auth.forbidden', 'Sign in on the installation’s WebAuthn origin')
    }
    await event.consumeRateLimit({ namespace: 'passkey-auth-ip', subject: event.clientIp ?? 'unavailable', limit: 50, windowMs: 15 * 60_000 })
    return provider()
  }

  return [{
    method: 'post', path: '/api/v1/auth/passkey/options', operationId: 'beginPasskeySignIn', summary: 'Start a passkey sign-in',
    responses: { 200: { description: 'WebAuthn authentication challenge', schema: passkeyAuthenticationOptionsSchema } },
    async handler(event) {
      const active = await begin(event)
      const challenge = await challenges.issue(scope)
      const options = await active.authenticationOptions({ challenge, rpId })
      if (active !== provider()) throw new WfError('plugin.unavailable', 'The passkey provider changed during sign-in')
      return jsonResponse(passkeyAuthenticationOptionsSchema.parse({ challenge, options }), 200, { 'Cache-Control': 'no-store' })
    },
  }, jsonBodyRoute({
    method: 'post', path: '/api/v1/auth/passkey', operationId: 'loginWithPasskey', summary: 'Sign in with a discoverable passkey',
    body: passkeyAssertionProof, maxBodyBytes: 128 * 1024, responses: {
      200: { description: 'Passkey accepted under the current MFA policy', schema: primarySignInResult },
      401: { description: 'The credential or challenge could not be verified' },
    },
  }, async (event, { challenge, response }) => {
    const active = await begin(event)
    try {
      const session = await challenges.consume(scope, challenge, async tx => {
        const userId = await verifyPasskeyAssertion(tx, active, { rpId, challenge, origin, response })
        if (!userId) return { verified: false }
        if (active !== provider()) throw new WfError('plugin.unavailable', 'The passkey provider changed during verification')
        const value = await sessions.issueAfterPasskey(tx, userId, {
          ip: event.clientIp, userAgent: event.request.headers.get('user-agent'),
        })
        return { verified: true, value }
      })
      return primarySignInResponse(session)
    } catch (error) {
      if (!(error instanceof WfError) || !['auth.invalid_passkey_challenge', 'auth.unauthenticated'].includes(error.code)) throw error
      await sessions.recordLoginFailure('passkey')
      throw new WfError('auth.invalid_credentials', 'The passkey did not verify')
    }
  })]
}

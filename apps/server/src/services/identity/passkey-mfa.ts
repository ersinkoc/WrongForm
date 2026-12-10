import { v } from '@oxog/vld'
import { createPasskeyChallenges, listPasskeyAuthenticatorIds, passkeyAuthenticationOptionsSchema, passkeyMfaAvailabilitySchema, WfError } from '@wrongform/kernel'
import type { DatabasePools, IdentitySessions, WrongformKernel } from '@wrongform/kernel'
import { jsonBodyRoute, jsonResponse } from '../../http/json.js'
import type { HttpRequest, HttpRoute } from '../../http/route.js'
import { readSessionCredentials } from '../../http/security.js'
import { activePasskeyProvider, installationPasskeyScope } from './passkey-http.js'
import { passkeyAssertionProof, verifyPasskeyAssertion } from './passkey-login.js'
import { issuedSessionCookies, sessionProof } from './session-http.js'

const challengeIdSchema = v.string().regex(/^ses_[0-9A-HJKMNP-TV-Z]{26}$/u)
const verified = v.strictObject({ mfaRequired: v.literal(false) })
const noStore = { 'Cache-Control': 'no-store' }

export function createPasskeyMfaRoutes({ database, kernel, sessions, publicUrl, mfaRequiredForPlatformAdmins }: {
  readonly database: Pick<DatabasePools, 'withPlatform'>
  readonly kernel: Pick<WrongformKernel, 'plugins' | 'registries'>
  readonly sessions: Pick<IdentitySessions, 'verify' | 'completePasskeyMfa'>
  readonly publicUrl: string
  readonly mfaRequiredForPlatformAdmins: boolean
}): readonly HttpRoute[] {
  const { origin, rpId, validOrigin } = installationPasskeyScope(publicUrl)
  const challenges = createPasskeyChallenges(database, { mfaRequiredForPlatformAdmins })

  async function checkSession(token: string | undefined, challengeId: string) {
    const session = token ? await sessions.verify(token) : null
    return session?.mfaPending && session.id === challengeId ? session : null
  }

  function allowed(session: NonNullable<Awaited<ReturnType<typeof checkSession>>>) {
    return session.primaryMethod === 'password' || session.primaryMethod === 'magic-link'
  }

  async function authorize(event: HttpRequest, challengeId: string) {
    if (!validOrigin || event.customDomain || event.request.headers.get('origin') !== origin) {
      throw new WfError('auth.forbidden', 'Verify the second factor on the installation’s WebAuthn origin')
    }
    const proof = sessionProof(event.request)
    const session = await checkSession(proof.token, challengeId)
    if (!session || !allowed(session)) throw new WfError('auth.invalid_mfa', 'The current session did not accept the second factor')
    if (session.csrfToken !== proof.csrfToken) throw new WfError('auth.csrf_invalid', 'The CSRF token is missing or invalid')
    await event.consumeRateLimit({ namespace: 'mfa', subject: session.id, limit: 10, windowMs: 15 * 60_000 })
    const active = activePasskeyProvider(kernel)
    if (!active) throw new WfError('plugin.unavailable', 'The passkey provider is not available')
    return { proof, active, scope: { purpose: 'mfa', origin, userId: session.userId, sessionId: session.id } as const }
  }

  return [{
    method: 'get', path: '/api/v1/auth/mfa/passkey', operationId: 'getPasskeyMfaAvailability', summary: 'Check the pending session’s passkey factor',
    parameters: [{ in: 'query', name: 'challengeId', required: true, schema: challengeIdSchema }],
    responses: { 200: { description: 'Availability for the pending session', schema: passkeyMfaAvailabilitySchema } },
    async handler({ request, customDomain }) {
      const challengeId = challengeIdSchema.parse(new URL(request.url).searchParams.get('challengeId'))
      const session = await checkSession(readSessionCredentials(request).token, challengeId)
      if (!session || !allowed(session) || !validOrigin || customDomain || !activePasskeyProvider(kernel)) {
        return jsonResponse({ available: false }, 200, noStore)
      }
      const keys = await database.withPlatform('identity', tx => listPasskeyAuthenticatorIds(tx, { userId: session.userId, rpId }))
      return jsonResponse({ available: keys.length > 0 }, 200, noStore)
    },
  }, jsonBodyRoute({
    method: 'post', path: '/api/v1/auth/mfa/passkey/options', operationId: 'beginPasskeyMfa', summary: 'Start a passkey second factor',
    body: v.strictObject({ challengeId: challengeIdSchema }), maxBodyBytes: 1024,
    responses: { 200: { description: 'Second factor options tied to this account', schema: passkeyAuthenticationOptionsSchema } },
  }, async (event, { challengeId }) => {
    const { active, scope } = await authorize(event, challengeId)
    const allowedCredentials = await database.withPlatform('identity', tx => listPasskeyAuthenticatorIds(tx, { userId: scope.userId, rpId }))
    if (!allowedCredentials.length) throw new WfError('auth.invalid_mfa', 'The current session did not accept the second factor')
    const challenge = await challenges.issue(scope)
    const options = await active.authenticationOptions({ challenge, rpId, allowedCredentials })
    if (active !== activePasskeyProvider(kernel)) throw new WfError('plugin.unavailable', 'The passkey provider changed during verification')
    return jsonResponse(passkeyAuthenticationOptionsSchema.parse({ challenge, options }), 200, noStore)
  }), jsonBodyRoute({
    method: 'post', path: '/api/v1/auth/mfa/passkey', operationId: 'verifyPasskeyMfa', summary: 'Complete a passkey second factor',
    body: passkeyAssertionProof.extend({ challengeId: challengeIdSchema }), maxBodyBytes: 128 * 1024,
    responses: { 200: { description: 'Verified session', schema: verified } },
  }, async (event, { challengeId, challenge, response }) => {
    const { active, scope, proof } = await authorize(event, challengeId)
    const credentials = await challenges.consume(scope, challenge, async tx => {
      const userId = await verifyPasskeyAssertion(tx, active, { origin, rpId, challenge, response, userId: scope.userId })
      if (!userId) return { verified: false }
      if (active !== activePasskeyProvider(kernel)) throw new WfError('plugin.unavailable', 'The passkey provider changed during verification')
      return { verified: true, value: await sessions.completePasskeyMfa(tx, proof, userId, scope.sessionId) }
    })
    const headers = new Headers(noStore)
    for (const cookie of issuedSessionCookies(credentials)) headers.append('Set-Cookie', cookie)
    return Response.json({ mfaRequired: false }, { headers })
  })]
}

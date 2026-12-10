import { v } from '@oxog/vld'
import { createPasskeyChallenges, isFederatedLogin, listPasskeyAuthenticatorIds, listPasskeyCredentials, opaqueTokenSchema, passkeyIdSchema,
  passkeyLabelSchema, passkeyListSchema, passkeyRegistrationOptionsSchema, passkeySummarySchema, registerPasskeyCredential,
  revokePasskeyCredential, WfError } from '@wrongform/kernel'
import type { DatabasePools, IdentitySessions, WrongformKernel } from '@wrongform/kernel'
import { jsonBodyRoute, jsonResponse } from '../../http/json.js'
import type { HttpRequest, HttpRoute } from '../../http/route.js'
import { readSessionCredentials } from '../../http/security.js'
import { sessionProof } from './session-http.js'

const noStore = { 'Cache-Control': 'no-store' }
const confirmation = v.strictObject({
  challenge: opaqueTokenSchema, label: passkeyLabelSchema,
  response: v.record(v.string(), v.unknown()),
})

type PasskeyHost = Pick<WrongformKernel, 'plugins' | 'registries'>

export function activePasskeyProvider(kernel: PasskeyHost) {
  const provider = kernel.registries.authProviders.get('auth-passkey/passkey')
  return provider?.passkey && kernel.plugins.status(provider.pluginId)?.state === 'ready' ? provider.passkey : null
}

export function installationPasskeyScope(publicUrl: string) {
  const { origin, hostname: rpId, protocol } = new URL(publicUrl)
  return { origin, rpId, validOrigin: protocol === 'https:' || (protocol === 'http:' && rpId === 'localhost') }
}

function serializeKey({ createdAt, lastUsedAt, ...key }: Awaited<ReturnType<typeof registerPasskeyCredential>>) {
  return { ...key, createdAt: createdAt.toISOString(), lastUsedAt: lastUsedAt?.toISOString() ?? null }
}

export function createPasskeyManagementRoutes({ database, kernel, sessions, publicUrl, mfaRequiredForPlatformAdmins }: {
  readonly database: Pick<DatabasePools, 'withPlatform'>
  readonly kernel: PasskeyHost
  readonly sessions: Pick<IdentitySessions, 'verify' | 'profile'>
  readonly publicUrl: string
  readonly mfaRequiredForPlatformAdmins: boolean
}): readonly HttpRoute[] {
  const { origin, rpId, validOrigin } = installationPasskeyScope(publicUrl)
  const challenges = createPasskeyChallenges(database, { mfaRequiredForPlatformAdmins })

  async function requireAccount(token: string | undefined) {
    const account = token ? await sessions.verify(token) : null
    if (!account || account.mfaPending || isFederatedLogin(account.primaryMethod)) throw new WfError('auth.unauthenticated', 'Authentication is required')
    return account
  }

  async function manage(event: HttpRequest) {
    if (!validOrigin || event.customDomain || event.request.headers.get('origin') !== origin) {
      throw new WfError('auth.forbidden', 'Passkeys must be managed on the installation’s sign-in origin')
    }
    const proof = sessionProof(event.request)
    const account = await requireAccount(proof.token)
    if (account.csrfToken !== proof.csrfToken) throw new WfError('auth.csrf_invalid', 'The CSRF token is missing or invalid')
    await event.consumeRateLimit({ namespace: 'passkey-management', subject: account.userId, limit: 20, windowMs: 15 * 60_000 })
    const scope = { purpose: 'registration', origin, userId: account.userId, sessionId: account.id } as const
    return { scope, token: proof.token }
  }

  function provider() {
    const active = activePasskeyProvider(kernel)
    if (!active) throw new WfError('plugin.unavailable', 'The passkey provider is not available')
    return active
  }

  return [{
    method: 'get', path: '/api/v1/me/passkeys', operationId: 'listPasskeys', summary: 'List the current account’s passkeys',
    responses: { 200: { description: 'Passkey availability and owned keys', schema: passkeyListSchema } },
    async handler({ request, customDomain }) {
      const { userId } = await requireAccount(readSessionCredentials(request).token)
      if (!validOrigin || customDomain) return jsonResponse({ origin: null, keys: [] }, 200, noStore)
      const keys = await database.withPlatform('identity', tx => listPasskeyCredentials(tx, { userId, rpId }))
      return jsonResponse({ origin: activePasskeyProvider(kernel) ? origin : null, keys: keys.map(serializeKey) }, 200, noStore)
    },
  }, {
    method: 'post', path: '/api/v1/me/passkeys/options', operationId: 'beginPasskeyRegistration', summary: 'Start a passkey registration',
    responses: { 200: { description: 'WebAuthn registration options', schema: passkeyRegistrationOptionsSchema } },
    async handler(event) {
      const { scope } = await manage(event)
      const active = provider()
      const profile = await sessions.profile(scope.userId)
      if (!profile) throw new WfError('auth.unauthenticated', 'Authentication is required')
      const challenge = await challenges.issue(scope)
      const excludedCredentials = await database.withPlatform('identity', tx => listPasskeyAuthenticatorIds(tx, { userId: scope.userId, rpId }))
      const options = await active.registrationOptions({ rpId, challenge, userId: scope.userId, userName: profile.user.email,
        displayName: profile.user.name, excludedCredentials })
      if (active !== provider()) throw new WfError('plugin.unavailable', 'The passkey provider changed during registration')
      return jsonResponse(passkeyRegistrationOptionsSchema.parse({ challenge, options }), 200, noStore)
    },
  }, jsonBodyRoute({
    method: 'post', path: '/api/v1/me/passkeys', operationId: 'registerPasskey', summary: 'Confirm a passkey registration',
    maxBodyBytes: 128 * 1024, body: confirmation,
    responses: { 201: { description: 'Registered passkey', schema: passkeySummarySchema } },
  }, async (event, { challenge, label, response }) => {
    const { scope } = await manage(event)
    const active = provider()
    const registered = await challenges.consume(scope, challenge, async tx => {
      const credential = await active.verifyRegistration({ rpId, challenge, origin, response })
      if (!credential) return { verified: false }
      if (active !== provider()) throw new WfError('plugin.unavailable', 'The passkey provider changed during verification')
      const value = await registerPasskeyCredential(tx, {
        userId: scope.userId, rpId, credentialId: credential.id, publicKey: Uint8Array.from(credential.publicKey), counter: credential.counter, label,
      })
      return { verified: true, value }
    })
    return jsonResponse(serializeKey(registered), 201, noStore)
  }), {
    method: 'delete', path: '/api/v1/me/passkeys/{id}', operationId: 'revokePasskey', summary: 'Revoke an owned passkey',
    parameters: [{ in: 'path', name: 'id', required: true, schema: passkeyIdSchema }],
    responses: { 204: { description: 'Passkey revoked' } },
    async handler(event) {
      const { scope, token } = await manage(event)
      const id = passkeyIdSchema.parse(event.params.id)
      const revoked = await database.withPlatform('identity', async tx => {
        await challenges.requireRecentManagementSession(tx, scope, token)
        return revokePasskeyCredential(tx, { userId: scope.userId, rpId, id })
      })
      if (!revoked) throw new WfError('passkey.not_found', 'The passkey was not found')
      return new Response(null, { status: 204, headers: noStore })
    },
  }]
}

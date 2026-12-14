import { createHash } from 'node:crypto'
import { v } from '@oxog/vld'
import { changePasswordSchema, createOpaqueToken, createPasswordRecovery, digestOpaqueToken, hasRecoveryTotp,
  listPasskeyAuthenticatorIds, opaqueTokenSchema, passkeyAuthenticationOptionsSchema, passwordCredentialsSchema,
  verifyRecoveryTotp, WfError } from '@wrongform/kernel'
import type { DatabasePools, RateLimitRule, SecretKeyRing } from '@wrongform/kernel'
import { jsonBodyRoute, jsonResponse } from '../../http/json.js'
import type { HttpRequest, HttpRoute } from '../../http/route.js'
import { readUniqueCookie } from '../../http/security.js'
import { installationPasskeyScope } from './passkey-http.js'
import type { activePasskeyProvider } from './passkey-http.js'
import { passkeyAssertionProof, verifyPasskeyAssertion } from './passkey-login.js'

const path = '/api/v1/auth/password-recovery'
const cookie = '__Host-wf_password_recovery'
const noStore = { 'Cache-Control': 'no-store' }
const windowMs = 15 * 60_000
const account = v.strictObject({ email: passwordCredentialsSchema.shape.email })
const emailProof = v.strictObject({ challenge: opaqueTokenSchema })
const factors = v.strictObject({
  passkey: passkeyAssertionProof.shape.response.exactOptional(), totp: v.string().regex(/^\d{6}$/u).exactOptional(),
})
const complete = emailProof.extend({
  method: v.enum(['email', 'passkey']), newPassword: changePasswordSchema.shape.newPassword, ...factors.shape,
})

interface RecoveryRoutesOptions {
  readonly database: Pick<DatabasePools, 'withPlatform'>
  readonly publicUrl: string
  readonly mfaRequiredForPlatformAdmins: boolean
  readonly secretKeys: SecretKeyRing
  readonly passwordAvailable: () => boolean
  readonly totpAvailable: () => boolean
  readonly passkeyProvider: () => ReturnType<typeof activePasskeyProvider>
  readonly email?: {
    readonly ready: () => Promise<boolean>
    readonly deliver: (recipient: string, locale: string, url: string) => Promise<void>
    readonly onFailure: () => void
  }
}

function cookieHeader(token: string, maxAge = 300) {
  return `${cookie}=${token}; Max-Age=${maxAge}; Path=/; Secure; HttpOnly; SameSite=Strict`
}

function browserProof(request: Request) {
  const parsed = opaqueTokenSchema.safeParse(readUniqueCookie(request, cookie))
  return parsed.success ? parsed.data : null
}

function invalidRecovery(): never {
  throw new WfError('auth.invalid_credentials', 'The password recovery could not be verified')
}

function emailPasskeyChallenge(challenge: string) {
  return createHash('sha256').update('wrongform:password-recovery:email-mfa:v1:').update(challenge).digest('base64url')
}

function ipLimit({ clientIp }: HttpRequest): RateLimitRule {
  return { namespace: 'password-recovery-ip', subject: clientIp ?? 'unavailable', limit: 50, windowMs }
}

export function createPasswordRecoveryRoutes({ database, publicUrl, mfaRequiredForPlatformAdmins, secretKeys,
  passwordAvailable, totpAvailable, passkeyProvider, email }: RecoveryRoutesOptions): readonly HttpRoute[] {
  const { origin, rpId, validOrigin } = installationPasskeyScope(publicUrl)
  const recovery = validOrigin ? createPasswordRecovery<v.infer<typeof factors>>(database, {
    origin, mfaRequiredForPlatformAdmins,
    async availableFactors(tx, account, { method }) {
      const passkey = passkeyProvider() !== null && (await listPasskeyAuthenticatorIds(tx, { userId: account.userId, rpId })).length > 0
      if (method === 'passkey' && !passkey) return null
      const totp = totpAvailable() && await hasRecoveryTotp(tx, account.userId)
      return [...(passkey ? ['passkey'] as const : []), ...(totp ? ['totp'] as const : [])]
    },
    async verifyFactors(tx, { userId, createdAt }, proof, { method, challenge }) {
      if (!passwordAvailable()) return null
      const verified: Array<'passkey' | 'totp'> = []
      if (method === 'passkey' || proof.passkey) {
        const provider = passkeyProvider()
        if (!provider || !proof.passkey) return null
        const accepted = await verifyPasskeyAssertion(tx, provider, {
          origin, rpId, challenge: method === 'email' ? emailPasskeyChallenge(challenge) : challenge,
          response: proof.passkey, userId, registeredBefore: createdAt,
        })
        if (!accepted || provider !== passkeyProvider()) return null
        if (method === 'email') verified.push('passkey')
      }
      if (proof.totp) {
        if (!totpAvailable() || !await verifyRecoveryTotp(tx, secretKeys, userId, proof.totp) || !totpAvailable()) return null
        verified.push('totp')
      }
      return verified
    },
  }) : null

  function check(event: HttpRequest) {
    if (!recovery || event.customDomain || event.request.headers.get('origin') !== origin) {
      throw new WfError('auth.forbidden', 'Recover your password on the installation’s origin')
    }
    if (!passwordAvailable()) throw new WfError('plugin.unavailable', 'Password recovery is unavailable')
    return recovery
  }

  async function start(event: HttpRequest, address: string) {
    const recovery = check(event)
    await event.consumeRateLimit({ namespace: 'password-recovery-account', subject: address, limit: 10, windowMs })
    return { recovery, browserToken: browserProof(event.request) ?? createOpaqueToken() }
  }

  async function authenticatedBrowser(event: HttpRequest) {
    const recovery = check(event)
    const token = browserProof(event.request)
    if (!token) invalidRecovery()
    await event.consumeRateLimit({ namespace: 'password-recovery-browser', subject: digestOpaqueToken(token), limit: 10, windowMs })
    return { recovery, browserToken: token }
  }

  async function options(challenge: string) {
    const provider = passkeyProvider()
    if (!provider) throw new WfError('plugin.unavailable', 'Passkey recovery is unavailable')
    const options = await provider.authenticationOptions({ challenge, rpId })
    if (provider !== passkeyProvider()) throw new WfError('plugin.unavailable', 'Passkey recovery is unavailable')
    return passkeyAuthenticationOptionsSchema.parse({ challenge, options })
  }

  const optionsResponse = { description: 'Recovery WebAuthn options', schema: passkeyAuthenticationOptionsSchema }
  return [jsonBodyRoute({
    method: 'post', path: `${path}/email`, operationId: 'requestPasswordRecoveryEmail', summary: 'Request a password recovery email',
    body: account, maxBodyBytes: 4_096, rateLimit: ipLimit, responses: { 202: { description: 'Request accepted' } },
  }, async (event, { email: address }) => {
    const { recovery, browserToken } = await start(event, address)
    if (!email || !await email.ready()) throw new WfError('plugin.unavailable', 'Password recovery email is unavailable')
    void recovery.begin({ origin, method: 'email', email: address, browserToken }).then(async ({ challenge, recipient }) => {
      if (!recipient) return
      const link = new URL('/admin/login?recovery=email', origin)
      link.hash = challenge
      await email.deliver(recipient.email, recipient.locale, link.href)
    }).catch(() => email.onFailure())
    return new Response(null, { status: 202, headers: { ...noStore, 'Set-Cookie': cookieHeader(browserToken) } })
  }), jsonBodyRoute({
    method: 'post', path: `${path}/passkey`, operationId: 'beginPasswordRecoveryPasskey', summary: 'Start password recovery with a passkey',
    body: account, maxBodyBytes: 4_096, rateLimit: ipLimit, responses: { 200: optionsResponse },
  }, async (event, { email: address }) => {
    const { recovery, browserToken } = await start(event, address)
    if (!passkeyProvider()) throw new WfError('plugin.unavailable', 'Passkey recovery is unavailable')
    const { challenge } = await recovery.begin({ origin, method: 'passkey', email: address, browserToken })
    return jsonResponse(await options(challenge), 200, { ...noStore, 'Set-Cookie': cookieHeader(browserToken) })
  }), jsonBodyRoute({
    method: 'post', path: `${path}/email/passkey`, operationId: 'beginPasswordRecoveryEmailMfa', summary: 'Prepare an additional passkey assertion',
    body: emailProof, maxBodyBytes: 4_096, rateLimit: ipLimit, responses: { 200: optionsResponse },
  }, async (event, { challenge }) => {
    await authenticatedBrowser(event)
    return jsonResponse(await options(emailPasskeyChallenge(challenge)), 200, noStore)
  }), jsonBodyRoute({
    method: 'post', path: `${path}/complete`, operationId: 'completePasswordRecovery', summary: 'Replace a local password with recovery proof',
    body: complete, maxBodyBytes: 128 * 1024, rateLimit: ipLimit, responses: { 204: { description: 'Password replaced' } },
  }, async (event, { method, challenge, newPassword, ...factors }) => {
    const { recovery, browserToken } = await authenticatedBrowser(event)
    await recovery.complete({ origin, method, browserToken, challenge, newPassword, factors })
    return new Response(null, { status: 204, headers: { ...noStore, 'Set-Cookie': cookieHeader('', 0) } })
  })]
}

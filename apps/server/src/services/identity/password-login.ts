import { v } from '@oxog/vld'
import { passwordCredentialsSchema, WfError } from '@wrongform/kernel'
import type { IdentitySessions, WrongformKernel } from '@wrongform/kernel'
import { jsonBodyRoute } from '../../http/json.js'
import type { HttpRoute } from '../../http/route.js'
import { sessionCookies } from './session-http.js'

const windowMs = 15 * 60 * 1_000
const providerName = 'auth-password/password'
const responseSchema = v.union([
  v.strictObject({ mfaRequired: v.literal(false) }),
  v.strictObject({ mfaRequired: v.literal(true), challengeId: v.string() }),
])

export interface PasswordLoginOptions {
  readonly kernel: Pick<WrongformKernel, 'plugins' | 'registries'>
  readonly sessions: Pick<IdentitySessions, 'issue' | 'recordLoginFailure'>
}

export function activePasswordProvider(kernel: PasswordLoginOptions['kernel']) {
  const provider = kernel.registries.authProviders.get(providerName)
  return provider?.password && kernel.plugins.status(provider.pluginId)?.state === 'ready' ? provider : null
}

export function createPasswordLoginRoute({ kernel, sessions }: PasswordLoginOptions): HttpRoute {
  function findProvider() {
    const provider = activePasswordProvider(kernel)
    if (!provider) {
      throw new WfError('plugin.unavailable', 'The password provider is not available')
    }
    return provider
  }
  return jsonBodyRoute({
    method: 'post', path: '/api/v1/auth/login', operationId: 'loginWithPassword', summary: 'Sign in with a password',
    body: passwordCredentialsSchema, maxBodyBytes: 16_384,
    responses: {
      200: { description: 'Password accepted', schema: responseSchema },
      401: { description: 'Invalid credentials' }, 413: { description: 'Request body too large' },
      429: { description: 'Too many attempts' },
    },
    rateLimit: ({ clientIp }) => ({ namespace: 'login-ip', subject: clientIp ?? 'unavailable', limit: 50, windowMs }),
  }, async (event, credentials) => {
    await event.consumeRateLimit({ namespace: 'login', subject: credentials.email, limit: 10, windowMs })
    const provider = findProvider()
    const userId = await provider.password?.verify(credentials)
    if (findProvider() !== provider) throw new WfError('plugin.unavailable', 'The password provider changed during verification')
    const session = userId ? await sessions.issue(userId, {
      method: 'password', mfaSatisfied: false, ip: event.clientIp, userAgent: event.request.headers.get('user-agent'),
    }).catch((error: unknown) => {
      if (error instanceof WfError && error.code === 'auth.unauthenticated') return null
      throw error
    }) : null
    if (!session) {
      await sessions.recordLoginFailure('password')
      throw new WfError('auth.invalid_credentials', 'Invalid email or password')
    }
    const headers = new Headers({ 'Cache-Control': 'no-store' })
    for (const cookie of sessionCookies(session)) headers.append('Set-Cookie', cookie)
    return Response.json(session.mfaPending ? { mfaRequired: true, challengeId: session.id } : { mfaRequired: false }, { headers })
  })
}

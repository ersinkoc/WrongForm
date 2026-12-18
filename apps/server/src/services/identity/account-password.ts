import { accountPasswordStatusSchema, changePasswordSchema, digestOpaqueToken, WfError } from '@wrongform/kernel'
import type { IdentitySessions } from '@wrongform/kernel'
import { jsonBodyRoute, jsonResponse } from '../../http/json.js'
import type { HttpRoute } from '../../http/route.js'
import { readSessionCredentials } from '../../http/security.js'
import { sessionProof } from './session-http.js'

const path = '/api/v1/me/password'
const noStore = { 'Cache-Control': 'no-store' }
const windowMs = 15 * 60_000

export function createAccountPasswordRoutes(sessions: Pick<IdentitySessions, 'passwordStatus' | 'changePassword'>,
  providerAvailable: () => boolean): readonly HttpRoute[] {
  return [{
    method: 'get', path, operationId: 'getAccountPassword', summary: 'Read availability and minimum length for changing the account password',
    responses: { 200: { description: 'Account password status', schema: accountPasswordStatusSchema } },
    async handler({ request }) {
      const { token } = readSessionCredentials(request)
      const status = token && await sessions.passwordStatus(token)
      if (!status) throw new WfError('auth.unauthenticated', 'Authentication is required')
      return jsonResponse({ ...status, available: status.available && providerAvailable() }, 200, noStore)
    },
  }, jsonBodyRoute({
    method: 'post', path, operationId: 'changeAccountPassword', summary: 'Change the account’s existing local password',
    // Each supplementary Unicode character may occupy two six-byte JSON escapes.
    body: changePasswordSchema, maxBodyBytes: 32_768,
    rateLimit: ({ clientIp }) => ({ namespace: 'password-change-ip', subject: clientIp ?? 'unavailable', limit: 50, windowMs }),
    responses: { 204: { description: 'Password changed' } },
  }, async (event, input) => {
    const proof = sessionProof(event.request)
    await event.consumeRateLimit({ namespace: 'password-change-session', subject: digestOpaqueToken(proof.token), limit: 10, windowMs })
    if (!providerAvailable()) throw new WfError('plugin.unavailable', 'The password provider is unavailable')
    await sessions.changePassword(proof, input)
    return new Response(null, { status: 204, headers: noStore })
  })]
}

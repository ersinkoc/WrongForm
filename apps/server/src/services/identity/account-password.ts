import type { v } from '@oxog/vld'
import { accountPasswordStatusSchema, changePasswordSchema, createPasswordSchema, digestOpaqueToken, WfError } from '@wrongform/kernel'
import type { IdentitySessions } from '@wrongform/kernel'
import { jsonBodyRoute, jsonResponse } from '../../http/json.js'
import type { HttpRoute } from '../../http/route.js'
import { readSessionCredentials } from '../../http/security.js'
import { sessionProof } from './session-http.js'

const path = '/api/v1/me/password'
const noStore = { 'Cache-Control': 'no-store' }
const windowMs = 15 * 60_000

export function createAccountPasswordRoutes(sessions: Pick<IdentitySessions, 'passwordStatus' | 'changePassword' | 'createPassword'>,
  providerAvailable: () => boolean): readonly HttpRoute[] {
  function passwordWrite<Input>(route: Pick<HttpRoute, 'method' | 'operationId' | 'summary' | 'responses'> & { readonly body: v.Schema<Input, unknown, unknown> },
    write: (proof: ReturnType<typeof sessionProof>, input: Input) => Promise<void>) {
    return jsonBodyRoute({
      ...route, path,
      // Each supplementary Unicode character may occupy two six-byte JSON escapes.
      maxBodyBytes: 32_768,
      rateLimit: ({ clientIp }) => ({ namespace: 'password-change-ip', subject: clientIp ?? 'unavailable', limit: 50, windowMs }),
    }, async (event, input) => {
      const proof = sessionProof(event.request)
      await event.consumeRateLimit({ namespace: 'password-change-session', subject: digestOpaqueToken(proof.token), limit: 10, windowMs })
      if (!providerAvailable()) throw new WfError('plugin.unavailable', 'The password provider is unavailable')
      await write(proof, input)
      return new Response(null, { status: 204, headers: noStore })
    })
  }
  return [{
    method: 'get', path, operationId: 'getAccountPassword', summary: 'Read availability and minimum length for changing or creating the account password',
    responses: { 200: { description: 'Account password status', schema: accountPasswordStatusSchema } },
    async handler({ request }) {
      const { token } = readSessionCredentials(request)
      const status = token && await sessions.passwordStatus(token)
      if (!status) throw new WfError('auth.unauthenticated', 'Authentication is required')
      const { minLength, available, canCreate } = status
      const provider = providerAvailable()
      return jsonResponse({ minLength, available: available && provider, ...(canCreate && provider && { canCreate }) }, 200, noStore)
    },
  }, passwordWrite({
    method: 'post', operationId: 'changeAccountPassword', summary: 'Change the account’s existing local password',
    body: changePasswordSchema, responses: { 204: { description: 'Password changed' } },
  }, sessions.changePassword), passwordWrite({
    method: 'put', operationId: 'createAccountPassword', summary: 'Create the first local password for an account without one',
    body: createPasswordSchema, responses: { 204: { description: 'Password created' } },
  }, sessions.createPassword)]
}

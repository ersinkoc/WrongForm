import { v } from '@oxog/vld'
import { factorResetResultSchema, factorResetSchema, installationSessionTarget, revokedSessionsSchema } from '@wrongform/kernel'
import type { IdentitySessions, WrongformKernel } from '@wrongform/kernel'
import { jsonBodyRoute, jsonResponse } from '../../http/json.js'
import type { HttpRoute } from '../../http/route.js'
import { noStore, platformPath } from '../tenancy/platform-records.js'
import { sessionProof } from './session-http.js'

export function createPlatformSessionRoute(sessions: Pick<IdentitySessions, 'revokeInstallationSessions'>): HttpRoute {
  return jsonBodyRoute({
    method: 'post', path: `${platformPath}/sessions/revoke`, operationId: 'revokeInstallationSessions',
    summary: 'End the management sessions of one account or of every account', authentication: 'platform',
    body: installationSessionTarget, maxBodyBytes: 1_024,
    responses: {
      200: { description: 'Sessions closed, apart from the current one', schema: revokedSessionsSchema },
      403: { description: 'Recent sign-in is required' }, 404: { description: 'No account uses this email address' },
    },
  }, async ({ request }, target) => jsonResponse(await sessions.revokeInstallationSessions(sessionProof(request), target), 200, noStore))
}

export function createFactorResetRoute({ sessions, kernel, emailAvailable }: {
  readonly sessions: Pick<IdentitySessions, 'resetAccountFactors'>
  readonly kernel: Pick<WrongformKernel, 'requests'>
  readonly emailAvailable: () => Promise<boolean>
}): HttpRoute {
  return jsonBodyRoute({
    method: 'post', path: `${platformPath}/accounts/reset-factors`, operationId: 'resetAccountFactors',
    summary: 'Remove the second factors and passkeys of an account after checking the person’s identity', authentication: 'platform',
    body: factorResetSchema, maxBodyBytes: 1_024,
    responses: {
      200: { description: 'Factors removed and sessions closed', schema: factorResetResultSchema.extend({ emailAvailable: v.boolean() }) },
      403: { description: 'Recent sign-in is required' }, 404: { description: 'No active account uses this email address' },
      409: { description: 'The account belongs to a platform administrator' },
    },
  }, async ({ request }, input) => {
    const result = await sessions.resetAccountFactors(sessionProof(request), input, kernel.requests.require().requestId)
    return jsonResponse({ ...result, emailAvailable: await emailAvailable().catch(() => false) }, 200, noStore)
  })
}

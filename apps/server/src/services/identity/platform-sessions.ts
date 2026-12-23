import { installationSessionTarget, revokedSessionsSchema } from '@wrongform/kernel'
import type { IdentitySessions } from '@wrongform/kernel'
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

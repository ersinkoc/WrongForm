import { WfError, workflowNotificationPreferencesSchema } from '@wrongform/kernel'
import type { DatabasePools, RequestContextStore } from '@wrongform/kernel'
import { jsonBodyRoute, jsonResponse } from '../../http/json.js'
import type { HttpRoute } from '../../http/route.js'

const path = '/api/v1/me/notification-preferences'
const headers = { 'Cache-Control': 'no-store' }

export function createWorkflowNotificationPreferencesRoutes(database: Pick<DatabasePools, 'withPlatform'>,
  requests: RequestContextStore): readonly HttpRoute[] {
  const account = () => {
    const { actor } = requests.require()
    if (actor?.kind !== 'user') throw new WfError('auth.forbidden', 'An account session is required')
    return actor.id
  }
  const response = { description: 'Current account notification preferences', schema: workflowNotificationPreferencesSchema }
  function result(row: unknown) {
    if (!row) throw new WfError('auth.unauthenticated', 'Authentication is required')
    return jsonResponse(workflowNotificationPreferencesSchema.parse(row), 200, headers)
  }
  return [{
    path, method: 'get', operationId: 'getWorkflowNotificationPreferences', summary: 'Read workflow notification preferences',
    authentication: 'required', responses: { 200: response },
    async handler() {
      const userId = account()
      const [row] = await database.withPlatform('identity', tx => tx.query(`
        SELECT preferences -> 'workflowInApp' IS DISTINCT FROM 'false'::jsonb AS "inApp"
        FROM core.users WHERE id = $1 AND status = 'active'
      `, [userId]))
      return result(row)
    },
  }, jsonBodyRoute({
    path, method: 'patch', operationId: 'setWorkflowNotificationPreferences', summary: 'Set workflow notification preferences',
    authentication: 'required', body: workflowNotificationPreferencesSchema, maxBodyBytes: 64, responses: { 200: response },
  }, async (_request, { inApp }) => {
    const userId = account()
    const [row] = await database.withPlatform('identity', tx => tx.query(`
      UPDATE core.users SET preferences = jsonb_set(preferences, '{workflowInApp}', to_jsonb($2::boolean))
      WHERE id = $1 AND status = 'active'
      RETURNING preferences -> 'workflowInApp' AS "inApp"
    `, [userId, inApp]))
    return result(row)
  })]
}

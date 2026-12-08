import { WfError, workflowNotificationPreferencesPatchSchema, workflowNotificationPreferencesSchema } from '@wrongform/kernel'
import type { DatabasePools, RequestContextStore } from '@wrongform/kernel'
import { jsonBodyRoute, jsonResponse } from '../../http/json.js'
import type { HttpRoute } from '../../http/route.js'

const path = '/api/v1/me/notification-preferences'
const headers = { 'Cache-Control': 'no-store' }
const preferenceFields = `preferences -> 'workflowInApp' IS DISTINCT FROM 'false'::jsonb AS "inApp",
  COALESCE(preferences -> 'workflowEmail' = 'true'::jsonb, false) AS email,
  COALESCE(preferences -> 'workflowDailyDigest' = 'true'::jsonb, false) AS "dailyDigest"`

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
        SELECT ${preferenceFields}
        FROM core.users WHERE id = $1 AND status = 'active'
      `, [userId]))
      return result(row)
    },
  }, jsonBodyRoute({
    path, method: 'patch', operationId: 'setWorkflowNotificationPreferences', summary: 'Set workflow notification preferences',
    authentication: 'required', body: workflowNotificationPreferencesPatchSchema, maxBodyBytes: 64, responses: { 200: response },
  }, async (_request, { inApp, email, dailyDigest }) => {
    const userId = account()
    const [row] = await database.withPlatform('identity', tx => tx.query(`
      UPDATE core.users SET preferences = preferences || jsonb_strip_nulls(jsonb_build_object(
        'workflowInApp', $2::boolean, 'workflowEmail', $3::boolean, 'workflowDailyDigest', $4::boolean
      ))
      WHERE id = $1 AND status = 'active'
      RETURNING ${preferenceFields}
    `, [userId, inApp ?? null, email ?? null, dailyDigest ?? null]))
    return result(row)
  })]
}

import type { ContactKeys } from './verified-contact.js'
import type { DatabasePools, WrongformKernel } from '@wrongform/kernel'
import { maxRespondentSubmissionBytes, respondentDatasetSchema, respondentOptionsSchema, respondentSessionIdSchema } from '../../api/schemas/respondent.js'
import { storedTenantSettings } from '../../api/schemas/tenant-settings.js'
import { jsonBodyRoute, jsonResponse } from '../../http/json.js'
import type { HttpRoute } from '../../http/route.js'
import { respondentDatasetOptions, unknownDatasetSource } from '../datasets/respondent-options.js'
import { readPublishedTenantFunctions } from '../scripts/published-functions.js'
import { createSubmissionEngine, pinnedSubmissionPlugins } from '../submissions/submission-engine.js'
import { publishedFieldAtPath, respondentContributionIpLimit, respondentContributionSessionLimit } from './published-contributions.js'
import { locateRespondentSession, withLocatedRespondentSession } from './session-access.js'

export function createRespondentDatasetRoute({ database, kernel, contactKeys }: {
  readonly contactKeys?: ContactKeys
  readonly database: DatabasePools
  readonly kernel: Pick<WrongformKernel, 'isCurrentPlugin' | 'registries' | 'requests'>
}): HttpRoute {
  return jsonBodyRoute({
    path: '/api/public/v1/sessions/{id}/data-sources/core/dataset', method: 'post', operationId: 'readRespondentDatasetOptions',
    summary: 'Search dataset options for a published form field', body: respondentDatasetSchema, maxBodyBytes: maxRespondentSubmissionBytes,
    parameters: [{ in: 'path', name: 'id', required: true, schema: respondentSessionIdSchema }],
    rateLimit: ({ clientIp }) => respondentContributionIpLimit(clientIp),
    responses: {
      200: { description: 'Values and labels from the published dataset field', schema: respondentOptionsSchema },
      401: { description: 'Missing, expired or invalid form session credential' }, 410: { description: 'Closed form link' },
      404: { description: 'The published field or dataset is unavailable' }, 422: { description: 'Invalid option search criteria' },
      429: { description: 'Too many requests' }, 503: { description: 'The published data source is unavailable' },
    },
  }, async ({ request, params, consumeRateLimit, customDomain }, { path, q, values }) => {
    const id = respondentSessionIdSchema.parse(params.id)
    const { now } = kernel.requests.require()
    const proof = await locateRespondentSession(database, id, request.headers.get('authorization'), now, customDomain?.tenantId)
    await consumeRateLimit(respondentContributionSessionLimit(id))
    const signal = AbortSignal.any([request.signal, AbortSignal.timeout(5_000)])
    const options = await withLocatedRespondentSession(database, proof, now, async (tx, respondent) => {
      if (!publishedFieldAtPath(respondent.form.schema, path)) return unknownDatasetSource()
      const { tenantId } = respondent.link
      const [tenant] = await tx.query('SELECT settings FROM core.tenants WHERE id = $1 AND status = $2', [tenantId, 'active'])
      if (!tenant) return unknownDatasetSource()
      const { timezone } = storedTenantSettings.parse(tenant.settings)
      const enabled = await pinnedSubmissionPlugins(tx, respondent, kernel)
      const pinned = await readPublishedTenantFunctions(tx, tenantId, respondent.scriptLock)
      const engine = createSubmissionEngine({ ...respondent, ...(pinned && { tenantFunctions: pinned.functions }) },
        kernel.registries, enabled, timezone, values)
      const projection = engine.prepareDatasetOptions(path)
      pinned?.assertAvailable(engine.getState().diagnostics)
      if (!projection) return unknownDatasetSource()
      const available = await respondentDatasetOptions(tx, tenantId, projection, q, signal)
      pinned?.assertAvailable(engine.getState().diagnostics)
      return available
    }, contactKeys && { contactKeys })
    return jsonResponse(options, 200, { 'Cache-Control': 'no-store' })
  })
}

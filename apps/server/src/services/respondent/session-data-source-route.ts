import { v } from '@oxog/vld'
import { nodeTypeSchema, pluginIdSchema, WfError } from '@wrongform/kernel'
import type { DatabasePools, TenantContentRouter, WrongformKernel } from '@wrongform/kernel'
import { respondentDataSourceSchema, respondentOptionsSchema, respondentSessionIdSchema } from '../../api/schemas/respondent.js'
import { jsonBodyRoute, jsonResponse } from '../../http/json.js'
import type { HttpRoute } from '../../http/route.js'
import { dataSourceDefinition, fieldDataSource } from '../builder-catalog/contributions.js'
import { executeDataSource } from './contribution-executors.js'
import { publishedFieldAtPath, requirePinnedContribution, respondentContributionIpLimit, respondentContributionSessionLimit,
  unavailableContribution } from './published-contributions.js'
import { withRespondentSession } from './session-access.js'
import type { ContactKeys } from './verified-contact.js'

const sourceNameSchema = v.string().min(1).regex(/^[^/\s]+$/u)

export function createRespondentDataSourceRoute({ database, kernel, contactKeys, content }: {
  readonly content?: Pick<TenantContentRouter, 'write'>
  readonly database: DatabasePools
  readonly contactKeys?: ContactKeys
  readonly kernel: Pick<WrongformKernel, 'isCurrentPlugin' | 'registries' | 'requests'>
}): HttpRoute {
  return jsonBodyRoute({
    path: '/api/public/v1/sessions/{id}/data-sources/{pluginId}/{sourceName}', method: 'post', operationId: 'readRespondentOptions',
    summary: 'Read options for a published form field', body: respondentDataSourceSchema, maxBodyBytes: 16_384,
    parameters: [
      { in: 'path', name: 'id', required: true, schema: respondentSessionIdSchema },
      { in: 'path', name: 'pluginId', required: true, schema: pluginIdSchema },
      { in: 'path', name: 'sourceName', required: true, schema: sourceNameSchema },
    ],
    rateLimit: ({ clientIp }) => respondentContributionIpLimit(clientIp),
    responses: {
      200: { description: 'Options from the published source', schema: respondentOptionsSchema },
      401: { description: 'Missing, expired or invalid form session credential' }, 410: { description: 'Closed form link' },
      404: { description: 'No matching source in the published form' }, 422: { description: 'Invalid contribution parameters' },
      429: { description: 'Too many requests' }, 503: { description: 'The published data source is unavailable' },
    },
  }, async ({ request, params, consumeRateLimit, customDomain }, input) => {
    const id = respondentSessionIdSchema.parse(params.id)
    const sourceId = nodeTypeSchema.parse(params.pluginId + '/' + params.sourceName)
    const context = kernel.requests.require()
    const prepared = await withRespondentSession(database, id, request.headers.get('authorization'), context.now, customDomain?.tenantId, async (_tx, respondent, _linkAtLimit, authority) => {
      const field = publishedFieldAtPath(respondent.form.schema, input.path)
      const source = field && fieldDataSource(field.props)
      if (source?.id !== sourceId) throw new WfError('respondent.source.not_found', 'The form data source was not found')
      const definition = dataSourceDefinition(kernel.registries.dataSources.get(sourceId))
      if (!definition) return unavailableContribution()
      await requirePinnedContribution(authority, respondent, definition.pluginId, kernel)
      const parsed = definition.paramsSchema.safeParse(input.params)
      if (!parsed.success || Object.keys(input.params).some(key => !Object.hasOwn(source.params, key))) {
        throw new WfError('validation.source_params', 'Invalid parameters for the published data source')
      }
      return { definition, input: parsed.data, tenantId: respondent.link.tenantId, locale: respondent.session.locale }
    }, { ...(contactKeys && { contactKeys }), ...(content && { content }) })
    await consumeRateLimit(respondentContributionSessionLimit(id))
    const { definition, tenantId, locale } = prepared
    const actor = { kind: 'respondent', id } as const
    const options = await kernel.requests.run({ ...context, tenantId, locale, actor },
      () => executeDataSource(definition, prepared.input, { tenantId, locale }, request.signal))
    return jsonResponse(options, 200, { 'Cache-Control': 'no-store' })
  })
}

import { v } from '@oxog/vld'
import { nodeTypeSchema, pluginIdSchema, WfError } from '@wrongform/kernel'
import type { DatabasePools, WrongformKernel } from '@wrongform/kernel'
import { respondentDataSourceSchema, respondentOptionsSchema, respondentSessionIdSchema } from '../../api/schemas/respondent.js'
import { jsonBodyRoute } from '../../http/json.js'
import type { HttpRoute } from '../../http/route.js'
import { dataSourceDefinition, fieldDataSource } from '../builder-catalog/contributions.js'
import { publishedFieldAtPath, requirePinnedContribution, respondentContributionIpLimit, respondentContributionSessionLimit,
  runPublishedContribution, unavailableContribution } from './published-contributions.js'
import { withRespondentSession } from './session-access.js'

const sourceNameSchema = v.string().min(1).max(128).regex(/^[^/\s]+$/u)
const maxOptionBytes = 262_144
const maxTimeoutMs = 5_000

export function createRespondentDataSourceRoute({ database, kernel }: {
  readonly database: DatabasePools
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
  }, async ({ request, params, consumeRateLimit }, input) => {
    const id = respondentSessionIdSchema.parse(params.id)
    const sourceId = nodeTypeSchema.parse(params.pluginId + '/' + params.sourceName)
    const context = kernel.requests.require()
    const prepared = await withRespondentSession(database, id, request.headers.get('authorization'), context.now, async (tx, respondent) => {
      const field = publishedFieldAtPath(respondent.form.schema, input.path)
      const source = field && fieldDataSource(field.props)
      if (source?.id !== sourceId) throw new WfError('respondent.source.not_found', 'The form data source was not found')
      const definition = dataSourceDefinition(kernel.registries.dataSources.get(sourceId))
      if (!definition) return unavailableContribution()
      await requirePinnedContribution(tx, respondent, definition.pluginId, kernel)
      const parsed = definition.paramsSchema.safeParse(input.params)
      if (!parsed.success || Object.keys(input.params).some(key => !Object.hasOwn(source.params, key))) {
        throw new WfError('validation.source_params', 'Invalid parameters for the published data source')
      }
      return { definition, input: parsed.data, tenantId: respondent.link.tenantId, locale: respondent.session.locale }
    })
    await consumeRateLimit(respondentContributionSessionLimit(id))
    const { definition, tenantId, locale } = prepared
    const actor = { kind: 'respondent', id } as const
    try {
      const raw = await kernel.requests.run({ ...context, tenantId, locale, actor }, () => runPublishedContribution(
        request.signal, maxTimeoutMs, signal => definition.fetch(prepared.input, { tenantId, locale, signal }),
      ))
      const options = respondentOptionsSchema.parse(raw)
      const json = JSON.stringify(options)
      if (new TextEncoder().encode(json).length > maxOptionBytes) return unavailableContribution()
      return new Response(json, { status: 200, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } })
    } catch { return unavailableContribution() }
  })
}

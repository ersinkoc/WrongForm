import { WfError } from '@wrongform/kernel'
import type { DatabasePools, TenantContentRouter, WrongformKernel } from '@wrongform/kernel'
import { completedRemoteValidationSchema, respondentRemoteValidationSchema, respondentSessionIdSchema } from '../../api/schemas/respondent.js'
import { jsonBodyRoute, jsonResponse } from '../../http/json.js'
import type { HttpRoute } from '../../http/route.js'
import { canonicalJsonHash } from '../canonical-json.js'
import { executeRemoteValidator, remoteValidatorDefinition } from './contribution-executors.js'
import { publishedFieldAtPath, requirePinnedContribution, respondentContributionIpLimit, respondentContributionSessionLimit,
  unavailableContribution } from './published-contributions.js'
import { withRespondentSession } from './session-access.js'
import type { ContactKeys } from './verified-contact.js'

function declaredParams(authored: Readonly<Record<string, unknown>>, input: Readonly<Record<string, unknown>>) {
  const invalid = () => new WfError('validation.remote_params', 'Invalid parameters for the published validation rule')
  if (Object.keys(input).some(key => !Object.hasOwn(authored, key))) throw invalid()
  return Object.fromEntries(Object.entries(authored).flatMap(([key, value]) => {
    if (typeof value === 'object' && value !== null && '$expr' in value && typeof value.$expr === 'string') {
      return Object.hasOwn(input, key) ? [[key, input[key]]] : []
    }
    if (Object.hasOwn(input, key) && canonicalJsonHash({ value }) !== canonicalJsonHash({ value: input[key] })) throw invalid()
    return [[key, value]]
  }))
}

export function createRespondentRemoteValidatorRoute({ database, kernel, contactKeys, content }: {
  readonly content?: Pick<TenantContentRouter, 'write'>
  readonly database: DatabasePools
  readonly contactKeys?: ContactKeys
  readonly kernel: Pick<WrongformKernel, 'isCurrentPlugin' | 'registries' | 'requests'>
}): HttpRoute {
  return jsonBodyRoute({
    path: '/api/public/v1/sessions/{id}/remote-validate', method: 'post', operationId: 'validateRespondentField',
    summary: 'Run a published remote validation rule', body: respondentRemoteValidationSchema, maxBodyBytes: 16_384,
    parameters: [{ in: 'path', name: 'id', required: true, schema: respondentSessionIdSchema }],
    rateLimit: ({ clientIp }) => respondentContributionIpLimit(clientIp),
    responses: {
      200: { description: 'Remote validation result', schema: completedRemoteValidationSchema },
      401: { description: 'Missing, expired or invalid form session credential' }, 410: { description: 'Closed form link' },
      404: { description: 'No matching rule in the published form' }, 422: { description: 'Invalid contribution parameters' },
      429: { description: 'Too many requests' }, 503: { description: 'The published validator is unavailable' },
    },
  }, async ({ request, params, consumeRateLimit, customDomain }, input) => {
    const id = respondentSessionIdSchema.parse(params.id)
    const context = kernel.requests.require()
    const prepared = await withRespondentSession(database, id, request.headers.get('authorization'), context.now, customDomain?.tenantId, async (_tx, respondent, _linkAtLimit, authority) => {
      const field = publishedFieldAtPath(respondent.form.schema, input.path)
      const rule = field?.validations?.find(rule => rule.id === input.validatorId)
      if (!rule) throw new WfError('respondent.rule.not_found', 'The form validation rule was not found')
      const definition = remoteValidatorDefinition(kernel.registries, rule.id)
      if (!definition) return unavailableContribution()
      await requirePinnedContribution(authority, respondent, definition.pluginId, kernel)
      const parsed = definition.paramsSchema.safeParse(declaredParams(rule.params ?? {}, input.params))
      if (!parsed.success) throw new WfError('validation.remote_params', 'Invalid parameters for the published validation rule')
      return { definition, input: parsed.data, tenantId: respondent.link.tenantId, locale: respondent.session.locale }
    }, { ...(contactKeys && { contactKeys }), ...(content && { content }) })
    await consumeRateLimit(respondentContributionSessionLimit(id))
    const { definition, tenantId, locale } = prepared
    const actor = { kind: 'respondent', id } as const
    const result = await kernel.requests.run({ ...context, tenantId, locale, actor },
      () => executeRemoteValidator(definition, prepared.input, { tenantId, locale }, request.signal))
    return jsonResponse(result, 200, { 'Cache-Control': 'no-store' })
  })
}

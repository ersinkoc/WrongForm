import { v } from '@oxog/vld'
import { WfError } from '@wrongform/kernel'
import type { DatabasePools, WrongformKernel } from '@wrongform/kernel'
import { completedRemoteValidationSchema, respondentRemoteValidationSchema, respondentSessionIdSchema } from '../../api/schemas/respondent.js'
import { jsonBodyRoute, jsonResponse } from '../../http/json.js'
import type { HttpRoute } from '../../http/route.js'
import { enabledValidators } from '../builder-catalog/contributions.js'
import { canonicalJsonHash } from '../canonical-json.js'
import { publishedFieldAtPath, requirePinnedContribution, runPublishedContribution, unavailableContribution } from './published-contributions.js'
import { withRespondentSession } from './session-access.js'

const minuteMs = 60_000
const maxResultBytes = 65_536
const maxTimeoutMs = 15_000
const registeredRemote = v.object({
  timeoutMs: v.number().int().positive(),
  run: v.custom<(params: unknown, context: { tenantId: string; locale: string; signal: AbortSignal }) => Promise<unknown>>(value => typeof value === 'function'),
})
const pluginResult = v.strictObject({
  valid: v.boolean(), data: v.record(v.json<unknown>()).exactOptional(), messageKey: v.string().min(1).max(160).exactOptional(),
})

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

export function createRespondentRemoteValidatorRoute({ database, kernel }: {
  readonly database: DatabasePools
  readonly kernel: Pick<WrongformKernel, 'isCurrentPlugin' | 'registries' | 'requests'>
}): HttpRoute {
  return jsonBodyRoute({
    path: '/api/public/v1/sessions/{id}/remote-validate', method: 'post', operationId: 'validateRespondentField',
    summary: 'Run a published remote validation rule', body: respondentRemoteValidationSchema, maxBodyBytes: 16_384,
    parameters: [{ in: 'path', name: 'id', required: true, schema: respondentSessionIdSchema }],
    rateLimit: ({ clientIp }) => ({ namespace: 'respondent-remote-ip', subject: clientIp ?? 'unavailable', limit: 240, windowMs: minuteMs }),
    responses: {
      200: { description: 'Remote validation result', schema: completedRemoteValidationSchema },
      401: { description: 'Missing, expired or invalid form session credential' }, 410: { description: 'Closed form link' },
      404: { description: 'No matching rule in the published form' }, 422: { description: 'Invalid contribution parameters' },
      429: { description: 'Too many requests' }, 503: { description: 'The published validator is unavailable' },
    },
  }, async ({ request, params, consumeRateLimit }, input) => {
    const id = respondentSessionIdSchema.parse(params.id)
    const context = kernel.requests.require()
    const prepared = await withRespondentSession(database, id, request.headers.get('authorization'), context.now, async (tx, respondent) => {
      const field = publishedFieldAtPath(respondent.form.schema, input.path)
      const rule = field?.validations?.find(rule => rule.id === input.validatorId)
      if (!rule) throw new WfError('respondent.rule.not_found', 'The form validation rule was not found')
      const contribution = kernel.registries.remoteValidators.get(rule.id)
      if (!contribution) return unavailableContribution()
      const validator = enabledValidators(kernel.registries, new Set([contribution.pluginId])).get(rule.id)
      const definition = registeredRemote.safeParse(contribution)
      if (validator?.kind !== 'remote' || !definition.success) return unavailableContribution()
      await requirePinnedContribution(tx, respondent, contribution.pluginId, kernel)
      const parsed = validator.paramsSchema.safeParse(declaredParams(rule.params ?? {}, input.params))
      if (!parsed.success) throw new WfError('validation.remote_params', 'Invalid parameters for the published validation rule')
      return { definition: definition.data, input: parsed.data, tenantId: respondent.link.tenantId, locale: respondent.session.locale }
    })
    await consumeRateLimit({ namespace: 'respondent-remote-session', subject: id, limit: 60, windowMs: minuteMs })
    const { definition, tenantId, locale } = prepared
    const actor = { kind: 'respondent', id } as const
    try {
      const raw = await kernel.requests.run({ ...context, tenantId, locale, actor }, () => runPublishedContribution(
        request.signal, Math.min(definition.timeoutMs, maxTimeoutMs), signal => definition.run(prepared.input, { tenantId, locale, signal }),
      ))
      const { valid, data, messageKey } = pluginResult.parse(raw)
      const body = completedRemoteValidationSchema.parse({ status: 'done', valid, data: data ?? null, ...(messageKey && { messageKey }) })
      if (new TextEncoder().encode(JSON.stringify(body)).length > maxResultBytes) return unavailableContribution()
      return jsonResponse(body, 200, { 'Cache-Control': 'no-store' })
    } catch { return unavailableContribution() }
  })
}

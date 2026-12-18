import { v } from '@oxog/vld'
import { WfError } from '@wrongform/kernel'
import type { AiChatRequest, AiFeature, AiToolCall, DatabasePools, RateLimiter, WrongformKernel } from '@wrongform/kernel'
import { createAiGateway } from './gateway.js'
import type { AiGatewayDependencies, AiGatewayScope, AiPreparedRequest, AiProviderTarget } from './gateway.js'
import { aiSelectionSchema, storedAiSettings } from '../../api/schemas/tenant-ai.js'
import type { AiRates } from './pricing.js'
import { createAiQuota, defaultAiOutputTokens } from './quota.js'
import { protectResponseRequest, responseDataSchema, responsePrivacyGuardId, withResponseValues } from './response-privacy.js'

const settingsRow = v.object({ settings: storedAiSettings })
const configuration = v.record(v.string(), v.unknown())
const jsonObject = v.record(v.string(), v.json())
const part = v.discriminatedUnion('type', [
  v.strictObject({ type: v.literal('text'), text: v.string() }),
  v.strictObject({ type: v.literal('image'), mime: v.enum(['image/png', 'image/jpeg', 'image/webp']), data: v.instanceof(Uint8Array) }),
])
const content = v.union([v.string(), v.array(part)])
const message = v.discriminatedUnion('role', [
  v.strictObject({ role: v.literal('system'), content }),
  v.strictObject({ role: v.literal('user'), content }),
  v.strictObject({ role: v.literal('assistant'), content, toolCalls: v.array(v.strictObject({
    id: v.string().min(1), name: v.string().min(1), input: v.json<AiToolCall['input']>(),
  })).exactOptional() }),
  v.strictObject({ role: v.literal('tool'), toolCallId: v.string().min(1), content: v.string() }),
])

const requestData = v.strictObject({
  messages: v.array(message).min(1),
  tools: v.array(v.strictObject({ name: v.string().min(1), description: v.string(), inputSchema: jsonObject })).exactOptional(),
  toolChoice: v.union([v.literal('auto'), v.strictObject({ name: v.string().min(1) })]).exactOptional(),
  responseFormat: v.strictObject({ type: v.literal('json_schema'), schema: jsonObject }).exactOptional(),
  maxOutputTokens: v.number().int().positive().max(2_147_483_647).exactOptional(),
})
type ProviderKernel = Pick<WrongformKernel, 'configurations' | 'registries' | 'secrets'>
type AiKernel = ProviderKernel & Pick<WrongformKernel, 'hooks' | 'enabledTenantPlugins'>
interface TenantAiOptions {
  readonly database: Pick<DatabasePools, 'withTenant'>
  readonly kernel: AiKernel
  readonly rateLimiter: Pick<RateLimiter, 'consume'>
  readonly pricing?: (target: Parameters<AiGatewayDependencies['reserve']>[1]) => AiRates | undefined | Promise<AiRates | undefined>
}

function processesResponseData(feature: AiFeature) {
  return feature.startsWith('submission.') || feature === 'data.ask'
}

async function prepare({ database, kernel }: TenantAiOptions, scope: AiGatewayScope, input: AiChatRequest,
  mode?: AiProviderTarget['piiPolicy'],
): Promise<AiPreparedRequest> {
  const { feature, signal, stream, responseData, ...data } = input
  const source = responseData === undefined ? undefined : responseDataSchema.safeParse(responseData).data
  if ((mode || responseData) && (!source || !processesResponseData(feature))) {
    throw new WfError('validation.ai_privacy_scope', 'The response data scope is required and must be valid')
  }
  const ready = await prepareResponseValues(database, kernel, scope, input, source, mode)
  const { restoreResponse, ...preparedData } = ready
  const prepared = await kernel.hooks.run('ai.beforeRequest', { feature, request: { ...data, ...preparedData } }, scope)
  const parsed = requestData.safeParse(prepared.request)
  if (!parsed.success) throw new WfError('validation.ai_request', 'The AI request is invalid')
  const { messages, tools, toolChoice, responseFormat, maxOutputTokens = defaultAiOutputTokens } = parsed.data
  return {
    messages: messages.map(message => {
      if (message.role !== 'assistant') return message
      const { toolCalls, ...assistant } = message
      return { ...assistant, ...(toolCalls && { toolCalls }) }
    }),
    feature, stream, maxOutputTokens, ...(signal && { signal }), ...(tools && { tools }),
    ...(toolChoice && { toolChoice }), ...(responseFormat && { responseFormat }),
    ...(restoreResponse && { restoreResponse }),
  }
}

async function prepareResponseValues(database: TenantAiOptions['database'], kernel: AiKernel, scope: AiGatewayScope,
  request: AiChatRequest, source: v.infer<typeof responseDataSchema> | undefined, mode?: AiProviderTarget['piiPolicy'],
): Promise<Pick<AiPreparedRequest, 'messages' | 'tools' | 'responseFormat' | 'restoreResponse'>> {
  if (!source) return { messages: request.messages }
  if (!mode) return { messages: withResponseValues(request.messages, source.values) }
  const enabled = await database.withTenant(scope.tenantId, async tx => kernel.enabledTenantPlugins(scope.tenantId, tx))
  if (!enabled.has(responsePrivacyGuardId)) {
    throw new WfError('validation.ai_privacy_unavailable', 'Activate the AI response privacy guard')
  }
  return protectResponseRequest(kernel.hooks, scope, request, source, mode)
}

export async function resolveTenantProvider(kernel: ProviderKernel, tenantId: string, provider: string) {
  const entry = (await kernel.registries.aiProviders.forTenant(tenantId)).find(item => item.fullName === provider)
  if (!entry) return
  const config = configuration.parse(await kernel.configurations.forTenant(entry.pluginId, tenantId))
  delete config.apiKey
  const apiKey = await kernel.secrets?.get({ tenantId, owner: entry.pluginId, name: 'api-key' })
  return { entry, configuration: { ...config, ...(apiKey && { apiKey }) }, usesTenantKey: Boolean(apiKey) }
}

export function aiTargetForFeature(selection: v.infer<typeof aiSelectionSchema>, feature?: AiFeature) {
  const { provider, model } = (feature === undefined ? undefined : selection.perFeature?.[feature]) ?? selection
  return { provider, model }
}

export function aiFallbackTarget(selection: v.infer<typeof aiSelectionSchema>, primaryProvider: string) {
  const { provider, fallbackModel, fallback } = selection
  return fallback ?? (provider === primaryProvider && fallbackModel ? { provider, model: fallbackModel } : undefined)
}

export function createTenantAi(options: TenantAiOptions): ReturnType<typeof createAiGateway> {
  const { database, kernel, pricing, rateLimiter } = options
  const { reserve } = createAiQuota(database, pricing && { pricing })
  return createAiGateway({
    registries: kernel.registries,
    prepare: (scope, input, mode) => prepare(options, scope, input, mode),
    async admitModelLookup(tenantId) {
      const check = await rateLimiter.consume({ namespace: 'ai-generation-catalog', subject: tenantId, limit: 60, windowMs: 60_000 })
      if (!check.allowed) throw new WfError('rate_limited', 'The organization has reached its AI model lookup limit')
    },
    reserve,
    async resolveTarget({ tenantId }, feature) {
      const row = await database.withTenant(tenantId, async sql => {
        const [record] = await sql.query('SELECT settings FROM core.tenants WHERE id = $1 AND status = $2', [tenantId, 'active'])
        return record
      })
      const parsed = settingsRow.safeParse(row)
      if (!parsed.success) return
      const { ai: target, aiPrivacy } = parsed.data.settings
      if (!target) return
      const responsePrivacy = processesResponseData(feature) ? aiPrivacy : undefined
      const { requireLocalForSubmissionData: requireLocal, piiPolicy } = responsePrivacy ?? {}
      const { provider, model } = aiTargetForFeature(target, feature)
      const fallback = aiFallbackTarget(target, provider)
      const resolved = await resolveTenantProvider(kernel, tenantId, provider)
      if (!resolved) return
      return {
        provider, model, configuration: resolved.configuration, usesTenantKey: resolved.usesTenantKey, ...(requireLocal && { requireLocal }),
        ...(piiPolicy && piiPolicy !== 'off' && { piiPolicy }),
        ...(fallback && { fallback: {
          ...fallback, ...(fallback.provider !== provider && {
            resolveConfiguration: () => resolveTenantProvider(kernel, tenantId, fallback.provider),
          }),
        } }),
      }
    },
  })
}

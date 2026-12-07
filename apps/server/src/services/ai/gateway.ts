import { v } from '@oxog/vld'
import { WfError } from '@wrongform/kernel'
import type { AiChatRequest, AiChunk, AiFeature, RegistryCatalog } from '@wrongform/kernel'
import { aiConnectionSchema } from '../../api/schemas/tenant-ai.js'
import { withAiCancellation } from './cancellation.js'

export interface AiGatewayScope {
  readonly tenantId: string
  readonly requestId: string
}

interface AiModelTarget {
  readonly provider: string
  readonly model: string
}

export interface AiProviderTarget extends AiModelTarget {
  readonly configuration: unknown
  readonly fallbackModel?: string
}

export interface AiUsage {
  readonly inputTokens: number
  readonly outputTokens: number
}

export interface AiReservation {
  settle(result: { readonly status: 'completed' | 'failed' | 'cancelled'; readonly usage: AiUsage | undefined }): Promise<void>
}

export interface AiGatewayDependencies {
  readonly registries: Pick<RegistryCatalog, 'aiProviders'>
  readonly resolveTarget: (scope: AiGatewayScope, feature: AiFeature) => Promise<AiProviderTarget | undefined>
  readonly prepare?: (scope: AiGatewayScope, request: AiChatRequest) => Promise<AiChatRequest>
  readonly reserve: (scope: AiGatewayScope, target: AiModelTarget, request: AiChatRequest) => Promise<AiReservation>
}

const tokens = v.number().int().min(0).max(2_147_483_647)
const chunkSchema = v.discriminatedUnion('type', [
  v.strictObject({ type: v.literal('text'), delta: v.string() }),
  v.strictObject({ type: v.literal('toolCall'), id: v.string().min(1), name: v.string().min(1).exactOptional(), inputDelta: v.string() }),
  v.strictObject({ type: v.literal('usage'), inputTokens: tokens, outputTokens: tokens }),
  v.strictObject({ type: v.literal('done') }),
])

const providerHttpError = v.object({ code: v.literal('ai.provider_http_error'), status: v.number().int().min(400).max(599) })
class RetryableAiProviderFailure extends WfError {}

function retryableProviderError(error: unknown) {
  if (error instanceof WfError && error.code === 'network.timeout') return true
  if (!(error instanceof Error)) return false
  const http = providerHttpError.safeParse(error).data
  return !!http && (http.status === 408 || http.status === 429 || http.status >= 500)
}

async function* providerAttempt(
  run: () => AsyncIterable<AiChunk>, reservation: AiReservation, signal: AbortSignal | undefined,
): AsyncIterable<AiChunk> {
  let status: 'completed' | 'failed' | 'cancelled' = 'cancelled'
  let usage: AiUsage | undefined
  const calls = new Map<string, string>()
  try {
    signal?.throwIfAborted()
    for await (const chunk of run()) {
      signal?.throwIfAborted()
      const parsed = chunkSchema.safeParse(chunk)
      if (!parsed.success) throw new Error('Invalid provider chunk')
      const data = parsed.data
      if (data.type === 'done') {
        status = 'completed'
        break
      }
      if (data.type === 'usage') {
        const { inputTokens, outputTokens } = data
        if (usage && (inputTokens < usage.inputTokens || outputTokens < usage.outputTokens)) throw new Error('Invalid provider accounting')
        usage = { inputTokens, outputTokens }
      } else if (data.type === 'toolCall') {
        const { id, name, inputDelta } = data
        const original = calls.get(id)
        if (!original && !name || original && name && original !== name) throw new Error('Invalid provider tool call')
        if (name) calls.set(id, name)
        yield { type: 'toolCall', id, inputDelta, ...(!original && name && { name }) }
      } else yield data
    }
    if (status !== 'completed') throw new Error('Incomplete provider stream')
  } catch (error) {
    signal?.throwIfAborted()
    status = 'failed'
    const Failure = retryableProviderError(error) ? RetryableAiProviderFailure : WfError
    throw new Failure('ai.provider_failed', 'The AI provider could not complete the request')
  } finally {
    await reservation.settle({ status, usage })
  }
  if (usage) yield { type: 'usage', ...usage }
  yield { type: 'done' }
}

async function imageModels(list: (signal: AbortSignal) => Promise<unknown>, signal?: AbortSignal) {
  const timeout = AbortSignal.timeout(15_000)
  const lookup = signal ? AbortSignal.any([signal, timeout]) : timeout
  try {
    const models = aiConnectionSchema.shape.models.parse(await withAiCancellation(lookup, () => list(lookup)))
    return new Set(models.filter(model => model.vision === true).map(model => model.id))
  } catch {
    signal?.throwIfAborted()
    throw new WfError('ai.connection_failed', 'The provider connection could not be verified')
  }
}

export function createAiGateway({ registries, resolveTarget, prepare, reserve }: AiGatewayDependencies) {
  return {
    async *chat(scope: AiGatewayScope, request: AiChatRequest): AsyncIterable<AiChunk> {
      const { signal } = request
      signal?.throwIfAborted()
      const target = await resolveTarget(scope, request.feature)
      if (!target) throw new WfError('ai.provider_unavailable', 'Select an active AI provider and model')
      const { provider, model, configuration } = target
      const entry = (await registries.aiProviders.forTenant(scope.tenantId)).find(item => item.fullName === provider)
      if (!entry || !model.trim()) throw new WfError('ai.provider_unavailable', 'Select an active AI provider and model')
      const config = entry.configSchema.safeParse(configuration)
      if (!config.success) throw new WfError('validation.ai_configuration', 'The AI provider configuration is invalid')
      const prepared = prepare ? await prepare(scope, request) : request
      const includesImage = prepared.messages.some(({ content }) =>
        typeof content !== 'string' && content.some(part => part.type === 'image'))
      const vision = includesImage ? await imageModels(lookup => entry.listModels(config.data, lookup), signal) : undefined
      const fallback = target.fallbackModel?.trim()
      const models = fallback && fallback !== model ? [model, fallback] : [model]
      for (const [index, selected] of models.entries()) {
        if (vision && !vision.has(selected)) {
          throw new WfError('validation.ai_model_capability', 'The selected model does not declare image support')
        }
        const input = { ...prepared, feature: request.feature, model: selected, ...(signal && { signal }) }
        signal?.throwIfAborted()
        const reservation = await reserve(scope, { provider, model: selected }, input)
        let emitted = false
        try {
          for await (const chunk of providerAttempt(() => entry.chat(config.data, input), reservation, signal)) {
            emitted = true
            yield chunk
          }
          return
        } catch (error) {
          if (index === models.length - 1 || emitted || signal?.aborted ||
              !(error instanceof RetryableAiProviderFailure)) throw error
        }
      }
    },
  }
}

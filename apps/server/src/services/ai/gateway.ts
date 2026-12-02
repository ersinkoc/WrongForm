import { v } from '@oxog/vld'
import { WfError } from '@wrongform/kernel'
import type { AiChatRequest, AiChunk, AiFeature, RegistryCatalog } from '@wrongform/kernel'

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
      const input = { ...prepared, feature: request.feature, model, ...(signal && { signal }) }
      signal?.throwIfAborted()
      const reservation = await reserve(scope, { provider, model }, input)
      let status: 'completed' | 'failed' | 'cancelled' = 'cancelled'
      let usage: AiUsage | undefined
      const calls = new Map<string, string>()
      try {
        signal?.throwIfAborted()
        for await (const chunk of entry.chat(config.data, input)) {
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
      } catch {
        signal?.throwIfAborted()
        status = 'failed'
        throw new WfError('ai.provider_failed', 'The AI provider could not complete the request')
      } finally {
        await reservation.settle({ status, usage })
      }
      if (usage) yield { type: 'usage', ...usage }
      yield { type: 'done' }
    },
  }
}

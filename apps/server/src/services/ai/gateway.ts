import { v } from '@oxog/vld'
import { WfError } from '@wrongform/kernel'
import type { AiChatRequest, AiChunk, AiFeature, RegistryCatalog } from '@wrongform/kernel'
import { aiConnectionSchema } from '../../api/schemas/tenant-ai.js'
import { withAiCancellation } from './cancellation.js'
import { hasAiImages, restoreAiResponse } from './response-privacy.js'
import type { ResponseRestorer } from './response-privacy.js'

export interface AiGatewayScope {
  readonly tenantId: string
  readonly requestId: string
  readonly requireResponsePrivacy?: boolean
  readonly unclassifiedDocumentText?: true
  readonly prompt?: { readonly id: string; readonly version: number }
}

interface AiModelTarget {
  readonly provider: string
  readonly model: string
}

interface AiProviderConfiguration {
  readonly configuration: unknown
  readonly usesTenantKey?: boolean
}

export interface AiProviderTarget extends AiModelTarget, AiProviderConfiguration {
  readonly requireLocal?: boolean
  readonly piiPolicy?: 'mask' | 'block'
  readonly fallback?: AiModelTarget & { readonly resolveConfiguration?: () => Promise<AiProviderConfiguration | undefined> }
}

export interface AiUsage {
  readonly inputTokens: number
  readonly outputTokens: number
}

export interface AiReservation {
  settle(result: { readonly status: 'completed' | 'failed' | 'cancelled'; readonly usage: AiUsage | undefined }): Promise<void>
}

export type AiPreparedRequest = Omit<AiChatRequest, 'responseData'> & { readonly restoreResponse?: ResponseRestorer }

export interface AiGatewayDependencies {
  readonly registries: Pick<RegistryCatalog, 'aiProviders'>
  readonly resolveTarget: (scope: AiGatewayScope, feature: AiFeature) => Promise<AiProviderTarget | undefined>
  readonly prepare?: (scope: AiGatewayScope, request: AiChatRequest, piiPolicy?: AiProviderTarget['piiPolicy']) => Promise<AiPreparedRequest>
  readonly admitModelLookup?: (tenantId: string) => Promise<void>
  readonly reserve: (scope: AiGatewayScope, target: AiModelTarget & { readonly usesTenantKey?: true }, request: AiChatRequest) => Promise<AiReservation>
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
const providerAttemptTimeoutMs = 240_000

function retryableProviderError(error: unknown) {
  if (error instanceof WfError && error.code === 'network.timeout') return true
  if (!(error instanceof Error)) return false
  const http = providerHttpError.safeParse(error).data
  return !!http && (http.status === 408 || http.status === 429 || http.status >= 500)
}

async function* providerChunks(run: () => AsyncIterable<AiChunk>, signal: AbortSignal) {
  signal.throwIfAborted()
  const iterator = run()[Symbol.asyncIterator]()
  let ended = false
  try {
    for (;;) {
      const next = await withAiCancellation(signal, () => iterator.next())
      if (next.done) { ended = true; return }
      yield next.value
    }
  } finally {
    if (!ended && iterator.return) {
      const close = Promise.resolve().then(() => iterator.return?.())
      if (signal.aborted) void close.catch(() => {})
      else await withAiCancellation(signal, () => close)
    }
  }
}

async function* providerAttempt(
  run: () => AsyncIterable<AiChunk>, reservation: AiReservation, signal: AbortSignal,
): AsyncIterable<AiChunk> {
  let status: 'completed' | 'failed' | 'cancelled' = 'cancelled'
  let usage: AiUsage | undefined
  const calls = new Map<string, string>()
  try {
    for await (const chunk of providerChunks(run, signal)) {
      signal.throwIfAborted()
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
    if (signal.aborted) { status = 'cancelled'; throw signal.reason }
    status = 'failed'
    const Failure = retryableProviderError(error) ? RetryableAiProviderFailure : WfError
    throw new Failure('ai.provider_failed', 'The AI provider could not complete the request')
  } finally {
    await reservation.settle({ status, usage })
  }
  if (usage) yield { type: 'usage', ...usage }
  yield { type: 'done' }
}

async function providerModels(list: (signal: AbortSignal) => Promise<unknown>, signal?: AbortSignal) {
  const timeout = AbortSignal.timeout(15_000)
  const lookup = signal ? AbortSignal.any([signal, timeout]) : timeout
  try {
    return aiConnectionSchema.shape.models.parse(await withAiCancellation(lookup, () => list(lookup)))
  } catch {
    signal?.throwIfAborted()
    throw new WfError('ai.connection_failed', 'The provider connection could not be verified')
  }
}

export function createAiGateway({ registries, resolveTarget, prepare, reserve, admitModelLookup }: AiGatewayDependencies) {
  async function resolveProvider(tenantId: string, provider: string, { configuration, usesTenantKey }: AiProviderConfiguration) {
    const entry = (await registries.aiProviders.forTenant(tenantId)).find(item => item.fullName === provider)
    if (!entry) return
    const config = entry.configSchema.safeParse(configuration)
    if (!config.success) throw new WfError('validation.ai_configuration', 'The AI provider configuration is invalid')
    return {
      usesTenantKey,
      listModels: (signal: AbortSignal) => entry.listModels(config.data, signal),
      chat: (request: AiChatRequest & { model: string }) => entry.chat(config.data, request),
    }
  }

  async function* attempt(scope: AiGatewayScope, target: AiModelTarget, request: AiChatRequest,
    provider: NonNullable<Awaited<ReturnType<typeof resolveProvider>>>, models: Awaited<ReturnType<typeof providerModels>> | undefined,
    needs: { readonly vision: boolean; readonly local: boolean },
  ) {
    const { provider: name, model } = target
    const { signal } = request
    signal?.throwIfAborted()
    const matches = models?.filter(item => item.id === model)
    if (needs.local && (!matches?.length || matches.some(item => item.local !== true))) {
      throw new WfError('validation.ai_model_local_required', 'The organization requires a confirmed local AI model for this feature')
    }
    if (needs.vision && (!matches?.length || matches.some(item => item.vision !== true))) {
      throw new WfError('validation.ai_model_capability', 'The selected model does not declare image support')
    }
    const deadline = AbortSignal.timeout(providerAttemptTimeoutMs)
    const attemptSignal = signal ? AbortSignal.any([signal, deadline]) : deadline
    const input = { ...request, model, signal: attemptSignal }
    const reservation = await reserve(scope, { provider: name, model, ...(provider.usesTenantKey && { usesTenantKey: true }) }, input)
    try { yield* providerAttempt(() => provider.chat(input), reservation, attemptSignal) } catch (error) {
      if (deadline.aborted && !signal?.aborted) throw new WfError('ai.timed_out', 'The AI provider exceeded the attempt deadline')
      throw error
    }
  }

  async function* runAttempts(scope: AiGatewayScope, target: AiProviderTarget, input: AiChatRequest,
    primary: NonNullable<Awaited<ReturnType<typeof resolveProvider>>>,
  ) {
    const { provider, model, fallback, requireLocal, piiPolicy } = target
    const { signal } = input
    const vision = hasAiImages(input.messages)
    if (vision && piiPolicy === 'block') {
      throw new WfError('validation.ai_pii_blocked', 'The organization blocks sensitive AI response inputs')
    }
    const needs = { vision, local: requireLocal === true || scope.unclassifiedDocumentText === true || (vision && piiPolicy === 'mask') }
    async function readCatalog(list: typeof primary.listModels) {
      if (!needs.vision && !needs.local) return
      signal?.throwIfAborted()
      await admitModelLookup?.(scope.tenantId)
      return providerModels(list, signal)
    }
    const models = await readCatalog(primary.listModels)
    let emitted = false
    try {
      for await (const chunk of attempt(scope, target, input, primary, models, needs)) {
        emitted = true
        yield chunk
      }
    } catch (error) {
      if (!fallback?.model.trim() || emitted || signal?.aborted || !(error instanceof RetryableAiProviderFailure)) throw error
      if (fallback.provider === provider) {
        if (fallback.model === model) throw error
        yield* attempt(scope, fallback, input, primary, models, needs)
        return
      }
      const resolved = await fallback.resolveConfiguration?.()
      signal?.throwIfAborted()
      const alternate = resolved && await resolveProvider(scope.tenantId, fallback.provider, resolved)
      if (!alternate) throw error
      const alternateModels = await readCatalog(alternate.listModels)
      yield* attempt(scope, fallback, input, alternate, alternateModels, needs)
    }
  }

  return {
    async *chat(scope: AiGatewayScope, request: AiChatRequest): AsyncIterable<AiChunk> {
      const { signal } = request
      signal?.throwIfAborted()
      const configured = await resolveTarget(scope, request.feature)
      if (!configured?.model.trim()) throw new WfError('ai.provider_unavailable', 'Select an active AI provider and model')
      const target = (scope.requireResponsePrivacy || scope.unclassifiedDocumentText) && !configured.piiPolicy ? { ...configured, piiPolicy: 'mask' as const } : configured
      const { provider, piiPolicy } = target
      if (scope.unclassifiedDocumentText && piiPolicy === 'block') {
        throw new WfError('validation.ai_pii_blocked', 'The organization blocks sensitive AI response inputs')
      }
      const primary = await resolveProvider(scope.tenantId, provider, target)
      if (!primary) throw new WfError('ai.provider_unavailable', 'Select an active AI provider and model')
      if (!prepare && (piiPolicy || request.responseData)) {
        throw new WfError('validation.ai_privacy_unavailable', 'The response privacy guard could not prepare the request')
      }
      const prepared: AiPreparedRequest & Pick<AiChatRequest, 'responseData'> = prepare
        ? await (piiPolicy ? prepare(scope, request, piiPolicy) : prepare(scope, request)) : request
      const { restoreResponse } = prepared
      const input = { ...prepared, feature: request.feature, ...(signal && { signal }) }
      delete input.restoreResponse
      delete input.responseData
      const results = runAttempts(scope, target, input, primary)
      yield* restoreResponse ? restoreAiResponse(results, restoreResponse, input.responseFormat?.type === 'json_schema', signal) : results
    },
  }
}

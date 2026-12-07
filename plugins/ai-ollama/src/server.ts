import { v } from '@oxog/vld'
import { AiProviderHttpError, defineServer } from '@wrongform/plugin-sdk'
import type { AiModelInfo, AiProviderDef, OllamaTransport } from '@wrongform/plugin-sdk'
import { settings } from './config.js'
import { builderProposalFormat } from './proposal-format.js'
import { expandedBuilderContext, ollamaChatBody, readOllamaChat } from './protocol.js'

const modelName = v.string().min(1).max(240)
const tags = v.object({
  models: v.array(v.object({ model: modelName.nullish(), name: modelName.nullish() })).max(10_000),
})
const contextLength = v.number().int().positive().max(Number.MAX_SAFE_INTEGER)
const details = v.object({
  remote_model: v.string().nullish(), remote_host: v.string().nullish(),
  capabilities: v.array(v.string()).nullish(),
  model_info: v.record(v.string(), v.unknown()).nullish(),
  serving_context_length: v.number().int().min(0).max(Number.MAX_SAFE_INTEGER).nullish(),
})

async function requireSuccess(response: Response) {
  if (response.ok) return
  await response.body?.cancel().catch(() => {})
  throw new AiProviderHttpError(response.status, 'The local model service rejected the request')
}

async function localModel(transport: OllamaTransport, id: string, signal?: AbortSignal) {
  const response = await transport.inspectModel(id, signal)
  if (response.status === 404) {
    await response.body?.cancel().catch(() => {})
    return
  }
  await requireSuccess(response)
  const data = details.parse(await response.json())
  if (data.remote_model || data.remote_host || !data.capabilities?.includes('completion')) return
  const architecture = data.model_info?.['general.architecture']
  const architectureContext = typeof architecture === 'string' ? data.model_info?.[architecture + '.context_length'] : undefined
  const modelLimit = contextLength.safeParse(architectureContext).data
  const contextTokens = data.serving_context_length || modelLimit
  const info: AiModelInfo = {
    id, local: true, vision: data.capabilities.includes('vision'), tools: data.capabilities.includes('tools'),
    jsonSchema: true, ...(contextTokens && { contextTokens }),
  }
  return { info, modelLimit }
}

export function createOllamaProvider(transport: OllamaTransport): AiProviderDef<v.infer<typeof settings>> {
  return {
    name: 'chat',
    configSchema: settings,
    async listModels(_config, signal) {
      const response = await transport.listModels(signal)
      await requireSuccess(response)
      const { models } = tags.parse(await response.json())
      const ids = [...new Set(models.flatMap(({ model, name }) => model ? [model] : name ? [name] : []))]
      const discovered: AiModelInfo[] = []
      for (let index = 0; index < ids.length; index += 4) {
        signal?.throwIfAborted()
        const batch = await Promise.all(ids.slice(index, index + 4).map(id => localModel(transport, id, signal)))
        discovered.push(...batch.flatMap(item => item ? [item.info] : []))
      }
      return discovered
    },
    async *chat(_config, request) {
      const { model, signal, stream, feature } = request
      const target = await localModel(transport, model, signal)
      if (!target) throw new Error('The local model is unavailable for generation')
      if (!target.info.vision && request.messages.some(({ content }) =>
        typeof content !== 'string' && content.some(part => part.type === 'image'))) {
        throw new Error('The local model does not support image input')
      }
      if (!target.info.tools && request.tools?.length) throw new Error('The local model does not support tool calls')
      const proposal = builderProposalFormat(request)
      const body = ollamaChatBody(request, proposal)
      const options = { stream, ...(signal && { signal }) }
      let response = await transport.chat(body, options)
      const builderTools = request.tools?.length && (feature === 'builder.generate' || feature === 'builder.edit' || feature === 'builder.chat')
      if (response.status === 400 && builderTools && request.maxOutputTokens !== undefined) {
        const context = await expandedBuilderContext(response, request.maxOutputTokens, target.modelLimit)
        if (context !== undefined) {
          signal?.throwIfAborted()
          response = await transport.chat({ ...body, options: { ...body.options, num_ctx: context } }, options)
        }
      }
      await requireSuccess(response)
      yield* readOllamaChat(response, stream, proposal?.toolName)
    },
  }
}

export default defineServer(ctx => {
  const transport = ctx.aiProviders.ollama
  if (transport) ctx.aiProviders.register(createOllamaProvider(transport))
})

import { v } from '@oxog/vld'
import { AiProviderHttpError, defineServer } from '@wrongform/plugin-sdk'
import type { AiChatRequest, AiMessage, AiProviderDef, PluginNetContext } from '@wrongform/plugin-sdk'
import { runtimeSettings } from './config.js'
import type { OpenAiSettings } from './config.js'
import { readCompletion, readCompletionStream } from './protocol.js'

const strings = v.array(v.string())
const catalog = v.object({
  data: v.array(v.object({
    id: v.string().min(1), context_length: v.number().int().min(0).nullish(), max_model_len: v.number().int().min(0).nullish(),
    architecture: v.object({ input_modalities: strings.nullish() }).nullish(),
    supported_parameters: strings.nullish(),
  })),
})
const nativeContextTokens: Readonly<Record<string, number>> = Object.freeze({
  'gpt-4.1': 1_047_576,
  'gpt-4.1-2025-04-14': 1_047_576,
  'gpt-4.1-mini': 1_047_576,
  'gpt-4.1-mini-2025-04-14': 1_047_576,
  'gpt-5.4': 1_050_000,
  'gpt-5.4-2026-03-05': 1_050_000,
  'gpt-5.4-mini': 400_000,
  'gpt-5.4-mini-2026-03-17': 400_000,
})

function openAiMessage(message: AiMessage) {
  if (message.role === 'tool') return { role: message.role, tool_call_id: message.toolCallId, content: message.content }
  const content = typeof message.content === 'string' ? message.content : message.content.map(part => part.type === 'text'
    ? { type: 'text', text: part.text }
    : { type: 'image_url', image_url: { url: `data:${part.mime};base64,${Buffer.from(part.data).toString('base64')}` } })
  return { role: message.role, content, ...(message.role === 'assistant' && message.toolCalls && {
    tool_calls: message.toolCalls.map(({ id, name, input }) => ({
      id, type: 'function', function: { name, arguments: JSON.stringify(input) },
    })),
  }) }
}

function endpoint(base: string, operation: string): URL {
  const url = new URL(base)
  url.pathname = url.pathname.replace(/\/+$/u, '') + '/' + operation
  return url
}

function payload(config: OpenAiSettings, request: AiChatRequest & { readonly model: string }, native: boolean) {
  const tokenParameter = config.tokenParameter === 'auto' ? native ? 'max_completion_tokens' : 'max_tokens' : config.tokenParameter
  const { model, messages, tools, toolChoice, responseFormat, stream, maxOutputTokens } = request
  return {
    model, stream, messages: messages.map(openAiMessage),
    ...(maxOutputTokens !== undefined && { [tokenParameter]: maxOutputTokens }),
    ...(native && { store: false }),
    ...(stream && config.includeUsage && { stream_options: { include_usage: true } }),
    ...(tools && { tools: tools.map(({ name, description, inputSchema }) => ({ type: 'function', function: { name, description, parameters: inputSchema } })) }),
    ...(toolChoice && { tool_choice: toolChoice === 'auto' ? toolChoice : { type: 'function', function: { name: toolChoice.name } } }),
    ...(responseFormat && { response_format: { type: 'json_schema', json_schema: {
      name: 'wrongform_output', schema: responseFormat.schema, strict: true,
    } } }),
  }
}

function auth(config: OpenAiSettings): Record<string, string> {
  return config.apiKey ? { Authorization: `Bearer ${config.apiKey}` } : {}
}

async function requireSuccess(response: Response): Promise<void> {
  if (response.ok) return
  await response.body?.cancel().catch(() => {})
  throw new AiProviderHttpError(response.status, 'The model service rejected the request')
}

export function createOpenAiProvider(net: PluginNetContext): AiProviderDef<OpenAiSettings> {
  return {
    name: 'chat',
    configSchema: runtimeSettings,
    async listModels(config, signal) {
      const url = endpoint(config.baseUrl, 'models')
      const native = url.origin === 'https://api.openai.com'
      const response = await net.fetch(url.href, { redirect: 'error', headers: auth(config), ...(signal && { signal }) })
      await requireSuccess(response)
      const { data } = catalog.parse(await response.json())
      return data.map(model => {
        const documented = native && Object.hasOwn(nativeContextTokens, model.id) ? nativeContextTokens[model.id] : undefined
        const contextTokens = model.context_length || model.max_model_len || documented
        const modalities = model.architecture?.input_modalities
        const options = model.supported_parameters
        return {
          id: model.id, local: false,
          ...(documented && { vision: true, tools: true, jsonSchema: true }),
          ...(contextTokens && { contextTokens }),
          ...(modalities && { vision: modalities.includes('image') }),
          ...(options && { tools: options.includes('tools'), jsonSchema: options.includes('structured_outputs') }),
        }
      })
    },
    async *chat(config, request) {
      const url = endpoint(config.baseUrl, 'chat/completions')
      const response = await net.fetch(url.href, {
        method: 'POST', redirect: 'error', timeoutMs: 120_000, stream: request.stream,
        headers: { ...auth(config), 'Content-Type': 'application/json', Accept: request.stream ? 'text/event-stream' : 'application/json' },
        body: JSON.stringify(payload(config, request, url.hostname === 'api.openai.com')),
        ...(request.signal && { signal: request.signal }),
      })
      await requireSuccess(response)
      yield* request.stream ? readCompletionStream(response) : readCompletion(response)
    },
  }
}

export default defineServer(ctx => { ctx.aiProviders.register(createOpenAiProvider(ctx.net)) })

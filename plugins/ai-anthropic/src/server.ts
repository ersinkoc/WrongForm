import { v } from '@oxog/vld'
import { AiProviderHttpError, defineServer } from '@wrongform/plugin-sdk'
import type { AiChatRequest, AiContentPart, AiModelInfo, AiProviderDef, PluginNetContext } from '@wrongform/plugin-sdk'
import { runtimeSettings } from './config.js'
import type { AnthropicSettings } from './config.js'
import { readMessage, readMessageStream } from './protocol.js'

const base = 'https://api.anthropic.com/v1/'
const capability = v.object({ supported: v.boolean() }).nullish()
const objectInput = v.record(v.string(), v.json())
const modelsPage = v.object({
  data: v.array(v.object({
    id: v.string().min(1), max_input_tokens: v.number().int().min(0).nullish(),
    capabilities: v.object({ image_input: capability, structured_outputs: capability, tool_use: capability }).nullish(),
  })),
  has_more: v.boolean(), last_id: v.string().min(1).nullish(),
})

function textParts(content: string | readonly AiContentPart[]) {
  return typeof content === 'string' ? [{ type: 'text' as const, text: content }] : content
}

function anthropicContent(content: string | readonly AiContentPart[]) {
  return textParts(content).filter(part => part.type !== 'text' || part.text).map(part => part.type === 'text' ? part : {
    type: 'image' as const, source: { type: 'base64' as const, media_type: part.mime, data: Buffer.from(part.data).toString('base64') },
  })
}

type MessagePart = ReturnType<typeof anthropicContent>[number]
  | { type: 'tool_result'; tool_use_id: string; content: string }
  | { type: 'tool_use'; id: string; name: string; input: ReturnType<typeof objectInput.parse> }

function requestBody(request: AiChatRequest & { readonly model: string }) {
  const system: { type: 'text'; text: string }[] = []
  const messages: { role: 'user' | 'assistant'; content: MessagePart[] }[] = []
  for (const message of request.messages) {
    if (message.role === 'system') {
      for (const part of textParts(message.content)) {
        if (part.type !== 'text') throw new Error('Claude system messages accept text')
        if (part.text) system.push(part)
      }
    } else if (message.role === 'tool') {
      messages.push({ role: 'user', content: [{ type: 'tool_result', tool_use_id: message.toolCallId, content: message.content }] })
    } else {
      const content: MessagePart[] = anthropicContent(message.content)
      if (message.role === 'assistant') {
        for (const { id, name, input } of message.toolCalls ?? []) {
          content.push({ type: 'tool_use', id, name, input: objectInput.parse(input) })
        }
      }
      messages.push({ role: message.role, content })
    }
  }
  const { model, stream, tools, toolChoice, responseFormat } = request
  return {
    model, stream, messages, max_tokens: request.maxOutputTokens ?? 1_024,
    ...(system.length > 0 && { system }),
    ...(tools && { tools: tools.map(({ name, description, inputSchema }) => ({ name, description, input_schema: inputSchema })) }),
    ...(toolChoice && { tool_choice: toolChoice === 'auto' ? { type: 'auto' } : { type: 'tool', name: toolChoice.name } }),
    ...(responseFormat && { output_config: { format: { type: 'json_schema', schema: responseFormat.schema } } }),
  }
}

function headers(config: AnthropicSettings) {
  return { 'x-api-key': config.apiKey, 'anthropic-version': '2023-06-01' }
}

async function ensureSuccess(response: Response) {
  if (response.ok) return
  await response.body?.cancel().catch(() => {})
  throw new AiProviderHttpError(response.status, 'The Claude service rejected the request')
}

export function createAnthropicProvider(net: PluginNetContext): AiProviderDef<AnthropicSettings> {
  return {
    name: 'chat',
    configSchema: runtimeSettings,
    async listModels(config, signal) {
      const url = new URL('models', base)
      url.searchParams.set('limit', '100')
      const result = new Map<string, AiModelInfo>()
      const cursors = new Set<string>()
      for (let index = 0; index < 20; index++) {
        const response = await net.fetch(url.href, { redirect: 'error', headers: headers(config), ...(signal && { signal }) })
        await ensureSuccess(response)
        const page = modelsPage.safeParse(await response.json().catch(() => undefined))
        if (!page.success) throw new Error('The Claude model catalog is unavailable')
        for (const model of page.data.data) {
          const contextTokens = model.max_input_tokens
          const capabilities = model.capabilities
          result.set(model.id, {
            id: model.id, local: false,
            ...(contextTokens && { contextTokens }),
            ...(capabilities?.image_input && { vision: capabilities.image_input.supported }),
            ...(capabilities?.tool_use && { tools: capabilities.tool_use.supported }),
            ...(capabilities?.structured_outputs && { jsonSchema: capabilities.structured_outputs.supported }),
          })
        }
        if (!page.data.has_more) return [...result.values()]
        const next = page.data.last_id
        if (!next || cursors.has(next)) break
        cursors.add(next)
        url.searchParams.set('after_id', next)
      }
      throw new Error('The Claude model catalog is unavailable')
    },
    async *chat(config, request) {
      const response = await net.fetch(new URL('messages', base).href, {
        method: 'POST', redirect: 'error', timeoutMs: 120_000, stream: request.stream,
        headers: { ...headers(config), 'Content-Type': 'application/json', Accept: request.stream ? 'text/event-stream' : 'application/json' },
        body: JSON.stringify(requestBody(request)),
        ...(request.signal && { signal: request.signal }),
      })
      await ensureSuccess(response)
      yield* request.stream ? readMessageStream(response) : readMessage(response)
    },
  }
}

export default defineServer(ctx => { ctx.aiProviders.register(createAnthropicProvider(ctx.net)) })

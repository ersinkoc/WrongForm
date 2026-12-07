import { v } from '@oxog/vld'
import { WfError } from '@wrongform/kernel'
import type { AiChatRequest, AiChunk, WrongformKernel } from '@wrongform/kernel'
import type { AiGatewayScope } from './gateway.js'

type ResponseData = NonNullable<AiChatRequest['responseData']>
type Json = ResponseData['values']
type Message = AiChatRequest['messages'][number]
type Hooks = WrongformKernel['hooks']
export type ResponseRestorer = (payload: Json) => Promise<Json>
type ProtectedRequest = Pick<AiChatRequest, 'messages' | 'tools' | 'responseFormat'> & { readonly restoreResponse?: ResponseRestorer }

const json = v.json<Json>()
const path = v.array(v.union([v.string(), v.number().int().min(0)])).min(1)
export const responseDataSchema = v.strictObject({ values: json, sensitive: v.array(path) })
const outputMessage = v.strictObject({ text: v.array(v.string().nullable()), toolInputs: v.array(json) })
const jsonRecord = v.record(v.string(), json)
const toolData = v.strictObject({ description: v.string(), inputSchema: jsonRecord })
const maskedResult = v.strictObject({
  privacyApplied: v.literal(true),
  payload: v.strictObject({
    values: json, messages: v.array(outputMessage), tools: v.array(toolData), outputSchema: jsonRecord.nullable(),
  }),
  masks: v.array(v.strictObject({ token: v.string().regex(/^⟦PII_[1-9]\d*⟧$/u), value: json })),
})
const restoredResult = v.strictObject({ privacyApplied: v.literal(true), payload: json })
export const responsePrivacyGuardId = 'ai-pii-guard'
const maskPlugin = new Set([responsePrivacyGuardId])
const maximumResponseBytes = 262_144

function unavailable() {
  return new WfError('validation.ai_privacy_unavailable', 'The response privacy guard could not prepare the request')
}

export function withResponseValues(messages: readonly Message[], values: Json): readonly Message[] {
  return [...messages, { role: 'user', content: 'Response data (JSON)\n' + JSON.stringify(values) }]
}

export function hasAiImages(messages: readonly Message[]) {
  return messages.some(({ content }) => typeof content !== 'string' && content.some(part => part.type === 'image'))
}

function projected(messages: readonly Message[]) {
  return messages.map(message => ({
    text: typeof message.content === 'string' ? [message.content]
      : message.content.map(part => part.type === 'text' ? part.text : null),
    toolInputs: message.role === 'assistant' ? message.toolCalls?.map(call => call.input) ?? [] : [],
  }))
}

function applyProjection(messages: readonly Message[], reviewed: readonly v.infer<typeof outputMessage>[]): readonly Message[] {
  if (messages.length !== reviewed.length) throw unavailable()
  return messages.map((message, index) => {
    const projection = reviewed[index]
    if (!projection) throw unavailable()
    const textAt = (position: number) => {
      const text = projection.text[position]
      if (typeof text !== 'string') throw unavailable()
      return text
    }
    if (message.role === 'tool') return { ...message, content: textAt(0) }
    const content = typeof message.content === 'string' ? textAt(0) : message.content.map((part, position) =>
      part.type === 'text' ? { ...part, text: textAt(position) } : part)
    if (message.role !== 'assistant' || !message.toolCalls) return { ...message, content }
    return { ...message, content, toolCalls: message.toolCalls.map((call, position) => {
      const input = projection.toolInputs[position]
      if (input === undefined) throw unavailable()
      return { ...call, input }
    }) }
  })
}

export async function protectResponseRequest(hooks: Hooks, scope: AiGatewayScope,
  request: AiChatRequest, source: ResponseData, mode: 'mask' | 'block',
): Promise<ProtectedRequest> {
  const { feature, messages, tools, responseFormat } = request
  const result = await hooks.run('ai.beforeRequest', { feature, request: {
    responsePrivacy: {
      mode, hasImages: hasAiImages(messages), payload: {
        values: source.values, messages: projected(messages),
        tools: tools?.map(({ description, inputSchema }) => ({ description, inputSchema })) ?? [],
        outputSchema: responseFormat?.schema ?? null,
      },
      paths: source.sensitive.map(path => ['values', ...path]),
    },
  } }, scope, maskPlugin)
  const protectedInput = maskedResult.safeParse(result.request)
  if (!protectedInput.success) throw unavailable()
  const { payload, masks } = protectedInput.data
  if ((tools?.length ?? 0) !== payload.tools.length || Boolean(responseFormat) !== Boolean(payload.outputSchema)) throw unavailable()
  const safe = {
    messages: withResponseValues(applyProjection(messages, payload.messages), payload.values),
    ...(tools && { tools: tools.map((tool, index) => {
      const details = payload.tools[index]
      if (!details) throw unavailable()
      return { name: tool.name, ...details }
    }) }),
    ...(responseFormat && payload.outputSchema && { responseFormat: { ...responseFormat, schema: payload.outputSchema } }),
  }
  if (!masks.length) return safe
  return {
    ...safe,
    async restoreResponse(payload) {
      const output = await hooks.run('ai.afterResponse', {
        feature, request: {}, response: { responsePrivacy: { payload, masks } },
      }, scope, maskPlugin)
      const restored = restoredResult.safeParse(output.response)
      if (!restored.success) throw new WfError('validation.ai_privacy_unavailable', 'The response privacy guard could not restore the result')
      return restored.data.payload
    },
  }
}

function parseJson(value: string) {
  try { return json.parse(JSON.parse(value)) } catch {
    throw new WfError('ai.provider_failed', 'The AI provider returned an invalid structured result')
  }
}

const response = v.strictObject({ text: json, inputs: v.array(json) })

export async function* restoreAiResponse(stream: AsyncIterable<AiChunk>, restore: ResponseRestorer,
  structured: boolean, signal?: AbortSignal,
): AsyncIterable<AiChunk> {
  const text: string[] = []
  const calls = new Map<string, { name: string; arguments: string }>()
  let bytes = 0
  for await (const chunk of stream) {
    if (chunk.type === 'usage') { yield chunk; continue }
    if (chunk.type === 'done') {
      const content = text.join('')
      const toolCalls = [...calls]
      const result = response.safeParse(await restore({
        text: structured && content ? parseJson(content) : content,
        inputs: toolCalls.map(([, call]) => parseJson(call.arguments)),
      }))
      signal?.throwIfAborted()
      if (!result.success || result.data.inputs.length !== toolCalls.length) throw unavailable()
      if (content) yield { type: 'text', delta: structured || typeof result.data.text !== 'string'
        ? JSON.stringify(result.data.text) : result.data.text }
      for (const [index, [id, { name }]] of toolCalls.entries()) {
        yield { type: 'toolCall', id, name, inputDelta: JSON.stringify(result.data.inputs[index]) }
      }
      yield chunk
      return
    }
    const value = chunk.type === 'text' ? chunk.delta : chunk.inputDelta
    bytes += Buffer.byteLength(value)
    if (bytes > maximumResponseBytes) throw new WfError('ai.provider_failed', 'The AI provider returned too much data to restore safely')
    if (chunk.type === 'text') text.push(value)
    else {
      const previous = calls.get(chunk.id)
      calls.set(chunk.id, { name: previous?.name ?? chunk.name ?? '', arguments: (previous?.arguments ?? '') + value })
    }
  }
}

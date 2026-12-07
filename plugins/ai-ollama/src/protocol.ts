import { v } from '@oxog/vld'
import type { AiChatRequest, AiChunk } from '@wrongform/plugin-sdk'
import { readBuilderProposal } from './proposal-format.js'
import type { builderProposalFormat } from './proposal-format.js'

const text = v.string().nullish()
const count = v.number().int().min(0).max(2_147_483_647)
const tool = v.object({
  id: text, function: v.object({ name: v.string().min(1), arguments: v.record(v.string(), v.json()) }),
})
const frame = v.object({
  done: v.boolean(), done_reason: text, error: text, remote_model: text, remote_host: text,
  prompt_eval_count: count.nullish(), eval_count: count.nullish(),
  message: v.object({ content: text, tool_calls: v.array(tool).nullish() }).nullish(),
})
type Json = null | boolean | number | string | Json[] | { readonly [name: string]: Json }
const toolParameters = v.record(v.string(), v.json<Json>())
const schemaMaps = new Set(['$defs', 'definitions', 'dependentSchemas', 'dependencies', 'patternProperties', 'properties'])
const nestedSchemas = new Set([
  'additionalItems', 'additionalProperties', 'allOf', 'anyOf', 'contains', 'contentSchema', 'else', 'if', 'items', 'not',
  'oneOf', 'prefixItems', 'propertyNames', 'then', 'unevaluatedItems', 'unevaluatedProperties',
])
const maximumLine = 1_048_576
const maxProposalBytes = 262_144

function failure() { return new Error('The local model could not complete the request') }

function compatibleToolSchema(value: Json): Json {
  if (Array.isArray(value)) return value.map(compatibleToolSchema)
  if (typeof value !== 'object' || value === null) return value
  const { type, prefixItems, items, minItems, maxItems } = value
  const closedTuple = type === 'array' && items === false && Array.isArray(prefixItems) &&
    minItems === prefixItems.length && maxItems === prefixItems.length
  const result: [string, Json][] = []
  for (const [key, child] of Object.entries(value)) {
    if (closedTuple && key === 'items') continue
    if (schemaMaps.has(key) && typeof child === 'object' && child !== null && !Array.isArray(child)) {
      result.push([key, Object.fromEntries(Object.entries(child).map(([name, schema]) => [name, compatibleToolSchema(schema)]))])
    } else if (key === 'pattern' && typeof child === 'string') {
      // Paired backslashes represent literal backslashes in the pattern.
      result.push([key, child.replace(/(\\+)\//gu, (match, escapes: string) => escapes.length % 2 ? escapes.slice(1) + '/' : match)])
    } else result.push([key, nestedSchemas.has(key) ? compatibleToolSchema(child) : child])
  }
  return Object.fromEntries(result)
}

const contextError = /request \(([0-9]{1,8}) tokens\) exceeds the available context size \(([0-9]{1,8}) tokens\)/u
const maxContextErrorBytes = 2_048
const maxBuilderContext = 16_384

export async function expandedBuilderContext(response: Response, maxOutputTokens: number, modelLimit: number | undefined) {
  const reader = response.body?.getReader()
  if (!reader) return
  const decoder = new TextDecoder()
  let bytes = 0
  let text = ''
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) { text += decoder.decode(); break }
      bytes += value.byteLength
      if (bytes > maxContextErrorBytes) return
      text += decoder.decode(value, { stream: true })
    }
  } finally { void reader.cancel().catch(() => {}); reader.releaseLock() }
  const match = contextError.exec(text)
  if (!match) return
  const input = Number(match[1])
  const context = Number(match[2])
  const required = input + maxOutputTokens
  const limit = Math.min(modelLimit ?? maxBuilderContext, maxBuilderContext)
  if (input <= context || required > limit) return
  return Math.min(2 ** Math.ceil(Math.log2(required)), limit)
}

export function ollamaChatBody(request: AiChatRequest & { readonly model: string }, proposal?: ReturnType<typeof builderProposalFormat>) {
  const { model, stream, tools, toolChoice, responseFormat, maxOutputTokens } = request
  const names = new Map<string, string>()
  const messages = request.messages.map(message => {
    if (message.role === 'tool') {
      const name = names.get(message.toolCallId)
      if (!name) throw failure()
      return { role: 'tool', content: message.content, tool_name: name, tool_call_id: message.toolCallId }
    }
    const parts = typeof message.content === 'string' ? [{ type: 'text' as const, text: message.content }] : message.content
    const content = parts.flatMap(part => part.type === 'text' ? [part.text] : []).join('')
    const images = parts.flatMap(part => part.type === 'image' ? [Buffer.from(part.data).toString('base64')] : [])
    const calls = message.role === 'assistant' ? message.toolCalls : undefined
    return {
      role: message.role, content, ...(images.length && { images }),
      ...(calls && { tool_calls: calls.map(({ id, name, input }) => {
        names.set(id, name)
        const args = v.record(v.string(), v.json()).safeParse(input)
        if (!args.success) throw failure()
        return { id, function: { name, arguments: args.data } }
      }) }),
    }
  })
  if (proposal) {
    const initial = messages[0]
    if (initial?.role === 'system') messages[0] = { ...initial, content: initial.content + '\n\n' + proposal.instruction }
    else messages.unshift({ role: 'system', content: proposal.instruction })
  }
  const requestedTools = typeof toolChoice === 'object' ? tools?.filter(entry => entry.name === toolChoice.name) : tools
  if (typeof toolChoice === 'object' && !requestedTools?.length) throw failure()
  const format = proposal ? compatibleToolSchema(toolParameters.parse(proposal.schema)) : responseFormat?.schema
  return {
    model, stream, messages,
    ...(!proposal && requestedTools && { tools: requestedTools.map(({ name, description, inputSchema }) => ({
      type: 'function', function: { name, description, parameters: compatibleToolSchema(toolParameters.parse(inputSchema)) },
    })) }),
    ...(format && { format }),
    ...(maxOutputTokens !== undefined && { options: { num_predict: maxOutputTokens, ...(proposal && { temperature: 0 }) } }),
  }
}

function readFrame(line: string): unknown {
  if (line.length > maximumLine) throw failure()
  try { return JSON.parse(line) as unknown } catch { throw failure() }
}

async function* readLines(response: Response) {
  const reader = response.body?.getReader()
  if (!reader) throw failure()
  const decoder = new TextDecoder('utf-8', { fatal: true })
  let buffer = ''
  try {
    for (;;) {
      const { done, value } = await reader.read()
      buffer += done ? decoder.decode() : decoder.decode(value, { stream: true })
      const lines = buffer.split('\n')
      buffer = lines.pop() ?? ''
      for (const line of lines) if (line.trim()) yield readFrame(line)
      if (done) {
        if (buffer.trim()) yield readFrame(buffer)
        return
      }
      if (buffer.length > maximumLine) throw failure()
    }
  } finally {
    void reader.cancel().catch(() => {})
    reader.releaseLock()
  }
}

async function* singleFrame(response: Response) {
  yield await response.json().catch(() => { throw failure() })
}

export async function* readOllamaChat(response: Response, stream: boolean, proposal?: ReturnType<typeof builderProposalFormat>): AsyncIterable<AiChunk> {
  const calls = new Set<string>()
  const proposalParts: string[] = []
  let proposalBytes = 0
  for await (const raw of stream ? readLines(response) : singleFrame(response)) {
    const parsed = frame.safeParse(raw)
    if (!parsed.success || parsed.data.error || parsed.data.remote_host || parsed.data.remote_model) throw failure()
    const { message, done, done_reason, prompt_eval_count, eval_count } = parsed.data
    if (done && (prompt_eval_count != null || eval_count != null)) {
      yield { type: 'usage', inputTokens: prompt_eval_count ?? 0, outputTokens: eval_count ?? 0 }
    }
    if (done && done_reason && !['stop', 'tool_calls'].includes(done_reason)) throw failure()
    if (proposal) {
      if (message?.tool_calls?.length) throw failure()
      if (message?.content) {
        proposalBytes += Buffer.byteLength(message.content)
        if (proposalBytes > maxProposalBytes) throw failure()
        proposalParts.push(message.content)
      }
    } else if (message?.content) yield { type: 'text', delta: message.content }
    for (const call of message?.tool_calls ?? []) {
      const id = call.id || `ollama-call-${calls.size + 1}`
      if (calls.has(id)) throw failure()
      calls.add(id)
      yield { type: 'toolCall', id, name: call.function.name, inputDelta: JSON.stringify(call.function.arguments) }
    }
    if (done) {
      const inputDelta = proposal && readBuilderProposal(proposalParts.join(''), proposal.initialPageId, proposal.planLanguages)
      if (proposal && inputDelta) yield { type: 'toolCall', id: 'ollama-proposal', name: proposal.toolName, inputDelta }
      yield { type: 'done' }
      return
    }
  }
  throw failure()
}

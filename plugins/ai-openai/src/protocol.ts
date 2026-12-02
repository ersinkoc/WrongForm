import { v } from '@oxog/vld'
import { readServerEvents } from '@wrongform/plugin-sdk'
import type { AiChunk } from '@wrongform/plugin-sdk'

const text = v.string().nullish()
const tokens = v.number().int().min(0).max(2_147_483_647)
const usageSchema = v.object({ prompt_tokens: tokens, completion_tokens: tokens })
const toolFunction = v.object({ name: v.string().min(1), arguments: v.string() })
const toolDelta = v.object({
  index: v.number().int().min(0), id: text, function: v.object({ name: text, arguments: text }).nullish(),
})
const streamStep = v.object({
  choices: v.array(v.object({
    index: v.number().int().min(0), finish_reason: text,
    delta: v.object({ content: text, refusal: text, tool_calls: v.array(toolDelta).nullish() }),
  })),
  usage: usageSchema.nullish(),
})
const singleReply = v.object({
  choices: v.array(v.object({
    index: v.number().int().min(0), finish_reason: text,
    message: v.object({ content: text, refusal: text,
      tool_calls: v.array(v.object({ id: v.string().min(1), function: toolFunction })).nullish() }),
  })),
  usage: usageSchema.nullish(),
})

function failure() { return new Error('The model could not complete the request') }
function account(usage: v.infer<typeof usageSchema>): AiChunk {
  return { type: 'usage', inputTokens: usage.prompt_tokens, outputTokens: usage.completion_tokens }
}
function incomplete(reason: string | null | undefined): boolean {
  return reason != null && !['stop', 'tool_calls', 'function_call'].includes(reason)
}

export async function* readCompletion(response: Response): AsyncIterable<AiChunk> {
  const reply = singleReply.safeParse(await response.json().catch(() => undefined))
  if (!reply.success) throw failure()
  if (reply.data.usage) yield account(reply.data.usage)
  const choice = reply.data.choices.find(item => item.index === 0)
  if (!choice || choice.message.refusal || incomplete(choice.finish_reason)) throw failure()
  const { content, tool_calls } = choice.message
  if (content) yield { type: 'text', delta: content }
  for (const call of tool_calls ?? []) {
    yield { type: 'toolCall', id: call.id, name: call.function.name, inputDelta: call.function.arguments }
  }
  yield { type: 'done' }
}

interface PartialCall {
  id: string
  name: string
  started: boolean
}

function joinPartial(previous: string, value: string | null | undefined) {
  return !value || previous === value ? previous : previous + value
}

function accumulate(call: PartialCall, part: v.infer<typeof toolDelta>): AiChunk | undefined {
  const name = part.function?.name
  const args = part.function?.arguments ?? ''
  if (call.started) {
    if (part.id && part.id !== call.id || name && name !== call.name) throw failure()
    if (args) return { type: 'toolCall', id: call.id, inputDelta: args }
    return
  }
  call.id = joinPartial(call.id, part.id)
  call.name = joinPartial(call.name, name)
  if (!args) return
  if (!call.id || !call.name) throw failure()
  call.started = true
  return { type: 'toolCall', id: call.id, name: call.name, inputDelta: args }
}

export async function* readCompletionStream(response: Response): AsyncIterable<AiChunk> {
  const calls = new Map<number, PartialCall>()
  let rejected = false
  for await (const event of readServerEvents(response)) {
    if (event.type === 'error') throw failure()
    if (event.data.trim() === '[DONE]') {
      if (rejected) throw failure()
      for (const call of calls.values()) {
        if (call.started) continue
        if (!call.id || !call.name) throw failure()
        yield { type: 'toolCall', id: call.id, name: call.name, inputDelta: '' }
      }
      yield { type: 'done' }
      return
    }
    let value: unknown
    try { value = JSON.parse(event.data) } catch { throw failure() }
    const parsed = streamStep.safeParse(value)
    if (!parsed.success) throw failure()
    if (parsed.data.usage) yield account(parsed.data.usage)
    const choice = parsed.data.choices.find(item => item.index === 0)
    if (!choice) continue
    const { content, refusal, tool_calls } = choice.delta
    rejected ||= Boolean(refusal) || incomplete(choice.finish_reason)
    if (rejected) continue
    if (content) yield { type: 'text', delta: content }
    for (const part of tool_calls ?? []) {
      const call = calls.get(part.index) ?? { id: '', name: '', started: false }
      calls.set(part.index, call)
      const delta = accumulate(call, part)
      if (delta) yield delta
    }
  }
  throw failure()
}

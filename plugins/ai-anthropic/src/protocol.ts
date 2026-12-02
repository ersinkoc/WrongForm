import { v } from '@oxog/vld'
import { readServerEvents } from '@wrongform/plugin-sdk'
import type { AiChunk } from '@wrongform/plugin-sdk'

const text = v.string()
const tokens = v.number().int().min(0).max(2_147_483_647)
const measured = v.object({
  input_tokens: tokens,
  output_tokens: tokens,
  cache_creation_input_tokens: tokens.nullish(),
  cache_read_input_tokens: tokens.nullish(),
})
const update = measured.partial()
const eventType = v.looseObject({ type: text })
const message = v.object({ usage: measured })
const messageStart = v.object({ message })
const messageDelta = v.object({ usage: update, delta: v.object({ stop_reason: text.nullish() }) })
const index = v.number().int().min(0)
const blockStart = v.object({ index, content_block: eventType })
const blockDelta = v.object({ index, delta: eventType })
const tool = v.object({ id: text.min(1), name: text.min(1), input: v.record(v.string(), v.json()) })
const contentText = v.object({ text })
const toolInput = v.object({ partial_json: text })
const fullMessage = message.extend({ content: v.array(eventType), stop_reason: text })

interface Usage {
  readonly input: number
  readonly output: number
  readonly cacheRead: number
  readonly cacheCreation: number
}

function failure() { return new Error('The Claude model could not complete the request') }
function stopped(reason: string | null): boolean {
  return reason !== null && ['end_turn', 'stop_sequence', 'tool_use'].includes(reason)
}

function accounting(values: v.infer<typeof update>, previous?: Usage): Usage {
  return {
    input: values.input_tokens ?? previous?.input ?? 0,
    output: values.output_tokens ?? previous?.output ?? 0,
    cacheRead: values.cache_read_input_tokens ?? previous?.cacheRead ?? 0,
    cacheCreation: values.cache_creation_input_tokens ?? previous?.cacheCreation ?? 0,
  }
}

function report(usage: Usage): AiChunk {
  return { type: 'usage', inputTokens: tokens.parse(usage.input + usage.cacheRead + usage.cacheCreation), outputTokens: usage.output }
}

function payloadObject(value: unknown): v.infer<typeof eventType> {
  const parsed = eventType.safeParse(value)
  if (!parsed.success) throw failure()
  return parsed.data
}

export async function* readMessage(response: Response): AsyncIterable<AiChunk> {
  const value: unknown = await response.json().catch(() => undefined)
  const parsed = fullMessage.safeParse(value)
  if (!parsed.success) throw failure()
  yield report(accounting(parsed.data.usage))
  if (!stopped(parsed.data.stop_reason)) throw failure()
  for (const block of parsed.data.content) {
    switch (block.type) {
      case 'text': {
        const { text } = contentText.parse(block)
        if (text) yield { type: 'text', delta: text }
        break
      }
      case 'tool_use': {
        const { id, name, input } = tool.parse(block)
        yield { type: 'toolCall', id, name, inputDelta: JSON.stringify(input) }
        break
      }
    }
  }
  yield { type: 'done' }
}

export async function* readMessageStream(response: Response): AsyncIterable<AiChunk> {
  const tools = new Map<number, { id: string; received: boolean }>()
  let usage: Usage | undefined
  let reason: string | null = null
  for await (const event of readServerEvents(response)) {
    let value: unknown
    try { value = JSON.parse(event.data) } catch { throw failure() }
    const { type } = payloadObject(value)
    if (type !== event.type && event.type !== 'message') throw failure()
    if (type === 'error') throw failure()
    if (type === 'ping') continue
    if (type === 'message_start') {
      if (usage) throw failure()
      usage = accounting(messageStart.parse(value).message.usage)
      yield report(usage)
      continue
    }
    if (!usage) throw failure()
    switch (type) {
      case 'content_block_start': {
        const { index, content_block: block } = blockStart.parse(value)
        if (block.type === 'text') {
          const { text } = contentText.parse(block)
          if (text) yield { type: 'text', delta: text }
        } else if (block.type === 'tool_use') {
          const { id, name, input } = tool.parse(block)
          const received = Object.keys(input).length > 0
          tools.set(index, { id, received })
          yield { type: 'toolCall', id, name, inputDelta: received ? JSON.stringify(input) : '' }
        }
        break
      }
      case 'content_block_delta': {
        const { index, delta } = blockDelta.parse(value)
        if (delta.type === 'text_delta') {
          const { text } = contentText.parse(delta)
          if (text) yield { type: 'text', delta: text }
        } else if (delta.type === 'input_json_delta') {
          const call = tools.get(index)
          if (!call) throw failure()
          const { partial_json: inputDelta } = toolInput.parse(delta)
          if (inputDelta) {
            call.received = true
            yield { type: 'toolCall', id: call.id, inputDelta }
          }
        }
        break
      }
      case 'content_block_stop': {
        const { index: closed } = v.object({ index }).parse(value)
        const call = tools.get(closed)
        tools.delete(closed)
        if (call && !call.received) yield { type: 'toolCall', id: call.id, inputDelta: '{}' }
        break
      }
      case 'message_delta': {
        const delta = messageDelta.parse(value)
        reason = delta.delta.stop_reason ?? reason
        usage = accounting(delta.usage, usage)
        yield report(usage)
        break
      }
      case 'message_stop':
        if (!stopped(reason) || tools.size > 0) throw failure()
        yield { type: 'done' }
        return
    }
  }
  throw failure()
}

import type { AiChunk, PluginNetContext } from '@wrongform/plugin-sdk'
import { expect, test, vi } from 'vitest'
import { runtimeSettings } from './config.js'
import { createAnthropicProvider } from './server.js'

const request = { feature: 'builder.generate', model: 'claude-fixture', messages: [{ role: 'user', content: 'Test form' }] } as const
const config = runtimeSettings.parse({ apiKey: 'fixture-key' })
const start = { type: 'message_start', message: { usage: { input_tokens: 4, output_tokens: 1, cache_read_input_tokens: 2, cache_creation_input_tokens: 3 } } }
const messageStop = { type: 'message_stop' }

async function collect(result: AsyncIterable<AiChunk>) {
  const chunks: AiChunk[] = []
  for await (const chunk of result) chunks.push(chunk)
  return chunks
}

function sse(events: readonly { readonly type: string; readonly [key: string]: unknown }[]) {
  return new Response(events.map(event => `event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`).join(''), {
    headers: { 'content-type': 'text/event-stream' },
  })
}

test('normalizes named Claude events, split tool JSON and cumulative usage', async () => {
  const delta = (index: number, partial_json: string) => ({ type: 'content_block_delta', index, delta: { type: 'input_json_delta', partial_json } })
  const block = (index: number, id: string, name: string) => ({ type: 'content_block_start', index, content_block: { type: 'tool_use', id, name, input: {} } })
  const end = (index: number) => ({ type: 'content_block_stop', index })
  const textDelta = { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'Ready' } }
  const done = { type: 'message_delta', delta: { stop_reason: 'tool_use' }, usage: { output_tokens: 7 } }
  const fetch = vi.fn<PluginNetContext['fetch']>(async () => sse([
    start, { type: 'ping' }, { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } },
    textDelta, end(0), block(1, 'tool-first', 'propose_changes'), delta(1, '{'), delta(1, '}'), end(1),
    block(2, 'tool-empty', 'confirm'), end(2), done, messageStop,
  ]))
  const provider = createAnthropicProvider({ fetch })
  const signal = new AbortController().signal
  await expect(collect(provider.chat(config, { ...request, signal, stream: true }))).resolves.toEqual([
    { type: 'usage', inputTokens: 9, outputTokens: 1 }, { type: 'text', delta: 'Ready' },
    { type: 'toolCall', id: 'tool-first', name: 'propose_changes', inputDelta: '' },
    { type: 'toolCall', id: 'tool-first', inputDelta: '{' }, { type: 'toolCall', id: 'tool-first', inputDelta: '}' },
    { type: 'toolCall', id: 'tool-empty', name: 'confirm', inputDelta: '' }, { type: 'toolCall', id: 'tool-empty', inputDelta: '{}' },
    { type: 'usage', inputTokens: 9, outputTokens: 7 }, { type: 'done' },
  ])
  expect(fetch).toHaveBeenCalledExactlyOnceWith('https://api.anthropic.com/v1/messages', expect.objectContaining({
    signal, stream: true, redirect: 'error', headers: expect.objectContaining({ 'x-api-key': 'fixture-key', 'anthropic-version': '2023-06-01' }),
  }))
})

test('sends system, image, tool and structured output data and reads a single response', async () => {
  const text = { type: 'text', text: 'Ready' }
  const result = { type: 'tool_use', id: 'new-tool', name: 'propose', input: { pages: 1 } }
  const fetch = vi.fn<PluginNetContext['fetch']>(async () => Response.json({
    content: [text, result], stop_reason: 'tool_use', usage: { input_tokens: 11, output_tokens: 7 },
  }))
  const provider = createAnthropicProvider({ fetch })
  const schema = { type: 'object', additionalProperties: false }
  await expect(collect(provider.chat(config, {
    ...request, stream: false, maxOutputTokens: 42, responseFormat: { type: 'json_schema', schema },
    toolChoice: { name: 'propose' }, tools: [{ name: 'propose', description: 'Propose a form', inputSchema: schema }],
    messages: [
      { role: 'system', content: 'Manage forms.' },
      { role: 'user', content: [{ type: 'image', data: Uint8Array.of(0, 1, 2), mime: 'image/jpeg' }] },
      { role: 'assistant', content: '', toolCalls: [{ id: 'old-tool', name: 'read', input: { id: 'demo' } }] },
      { role: 'tool', toolCallId: 'old-tool', content: 'result' },
    ],
  }))).resolves.toEqual([
    { type: 'usage', inputTokens: 11, outputTokens: 7 }, { type: 'text', delta: 'Ready' },
    { type: 'toolCall', id: 'new-tool', name: 'propose', inputDelta: '{"pages":1}' }, { type: 'done' },
  ])
  expect(JSON.parse(String(fetch.mock.calls[0]?.[1]?.body))).toEqual({
    model: 'claude-fixture', stream: false, max_tokens: 42, system: [{ type: 'text', text: 'Manage forms.' }],
    messages: [
      { role: 'user', content: [{ type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: 'AAEC' } }] },
      { role: 'assistant', content: [{ type: 'tool_use', id: 'old-tool', name: 'read', input: { id: 'demo' } }] },
      { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'old-tool', content: 'result' }] },
    ],
    tools: [{ name: 'propose', description: 'Propose a form', input_schema: schema }],
    tool_choice: { type: 'tool', name: 'propose' },
    output_config: { format: { type: 'json_schema', schema } },
  })
})

test('paginates model capabilities and handles errors without reflecting response bodies', async () => {
  const cancel = vi.fn()
  const fetch = vi.fn<PluginNetContext['fetch']>()
    .mockResolvedValueOnce(Response.json({ has_more: true, last_id: 'first/page', data: [{ id: 'first', max_input_tokens: 80_000 }] }))
    .mockResolvedValueOnce(Response.json({ has_more: false, data: [{
      id: 'second', capabilities: { image_input: { supported: true }, structured_outputs: { supported: false } },
    }] }))
    .mockResolvedValueOnce(new Response(new ReadableStream<Uint8Array>({ cancel }), { status: 429 }))
    .mockResolvedValueOnce(sse([start, { type: 'error' }]))
    .mockResolvedValueOnce(sse([start]))
  const provider = createAnthropicProvider({ fetch })
  expect(await provider.listModels(config)).toEqual([
    { id: 'first', local: false, contextTokens: 80_000 }, { id: 'second', local: false, vision: true, jsonSchema: false },
  ])
  expect(new URL(String(fetch.mock.calls[1]?.[0])).searchParams.get('after_id')).toBe('first/page')
  const call = () => collect(provider.chat(config, { ...request, stream: true }))
  await expect(call()).rejects.toMatchObject({
    code: 'ai.provider_http_error', status: 429, message: 'The Claude service rejected the request',
  })
  expect(cancel).toHaveBeenCalledOnce()
  await expect(call()).rejects.toThrow('The Claude model could not complete the request')
  await expect(call()).rejects.toThrow('The Claude model could not complete the request')
})

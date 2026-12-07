import type { AiChatRequest, AiChunk, PluginNetContext } from '@wrongform/plugin-sdk'
import { expect, test, vi } from 'vitest'
import { runtimeSettings } from './config.js'
import { createOpenAiProvider } from './server.js'

const input = { feature: 'builder.generate', model: 'test-model', messages: [{ role: 'user', content: 'Synthetic question' }] } as const
const usage = { prompt_tokens: 9, completion_tokens: 5 }
const choice = (delta: object, finish_reason: string | null = null) => ({ choices: [{ index: 0, delta, finish_reason }] })

async function collect(result: AsyncIterable<AiChunk>) {
  const chunks: AiChunk[] = []
  for await (const chunk of result) chunks.push(chunk)
  return chunks
}

function sse(frames: readonly (string | object)[]) {
  return new Response(frames.map(frame => `data: ${typeof frame === 'string' ? frame : JSON.stringify(frame)}\r\n\r\n`).join(''), {
    headers: { 'content-type': 'text/event-stream' },
  })
}

test('streams text, partial tool identities, JSON fragments and usage through the network facade', async () => {
  const fetch = vi.fn<PluginNetContext['fetch']>(async () => sse([
    choice({ content: 'Hazır' }),
    choice({ tool_calls: [{ index: 0, id: 'call_', function: { name: 'propose_', arguments: '' } }] }),
    choice({ tool_calls: [{ index: 0, id: '1', function: { name: 'changes', arguments: '{"title":' } }] }),
    choice({ tool_calls: [{ index: 0, function: { arguments: '"Example"}' } }] }),
    choice({}, 'tool_calls'), { choices: [], usage }, '[DONE]',
  ]))
  const provider = createOpenAiProvider({ fetch })
  const config = runtimeSettings.parse({ apiKey: 'fixture-key' })
  const signal = new AbortController().signal
  const tools = [{ name: 'propose_changes', description: 'Propose edit', inputSchema: { type: 'object' } }]
  const request: AiChatRequest & { model: string } = { ...input, stream: true, signal, tools, maxOutputTokens: 44,
    toolChoice: { name: 'propose_changes' } }
  await expect(collect(provider.chat(config, request))).resolves.toEqual([
    { type: 'text', delta: 'Hazır' },
    { type: 'toolCall', id: 'call_1', name: 'propose_changes', inputDelta: '{"title":' },
    { type: 'toolCall', id: 'call_1', inputDelta: '"Example"}' },
    { type: 'usage', inputTokens: 9, outputTokens: 5 },
    { type: 'done' },
  ])
  const [url, options] = fetch.mock.calls[0] ?? []
  expect(url).toBe('https://api.openai.com/v1/chat/completions')
  expect(options).toMatchObject({ method: 'POST', redirect: 'error', stream: true, signal, headers: { Authorization: 'Bearer fixture-key' } })
  expect(JSON.parse(String(options?.body))).toEqual({
    model: 'test-model', stream: true, store: false, messages: input.messages,
    max_completion_tokens: 44, stream_options: { include_usage: true },
    tools: [{ type: 'function', function: { name: 'propose_changes', description: 'Propose edit', parameters: { type: 'object' } } }],
    tool_choice: { type: 'function', function: { name: 'propose_changes' } },
  })
})

test('reads compatible model metadata and sends image, tool and structured output data without invented capabilities', async () => {
  const fetch = vi.fn<PluginNetContext['fetch']>()
    .mockResolvedValueOnce(Response.json({ data: [
      { id: 'generic' },
      { id: 'supported', context_length: 128_000, architecture: { input_modalities: ['text', 'image'] },
        supported_parameters: ['tools', 'structured_outputs'] },
    ] }))
    .mockResolvedValueOnce(Response.json({
      choices: [{ index: 0, finish_reason: 'stop', message: { content: '{}' } }], usage,
    }))
  const provider = createOpenAiProvider({ fetch })
  const config = runtimeSettings.parse({ baseUrl: 'https://openrouter.ai/api/v1/', selfHosted: true })
  expect(await provider.listModels(config)).toEqual([
    { id: 'generic', local: false },
    { id: 'supported', local: false, contextTokens: 128_000, vision: true, tools: true, jsonSchema: true },
  ])
  expect(fetch.mock.calls[0]?.[0]).toBe('https://openrouter.ai/api/v1/models')
  const schema = { type: 'object', additionalProperties: false }
  const request = { ...input, stream: false, maxOutputTokens: 44, responseFormat: { type: 'json_schema', schema },
    messages: [
      { role: 'user', content: [{ type: 'image', mime: 'image/png', data: Uint8Array.of(0, 1, 2) }] },
      { role: 'assistant', content: '', toolCalls: [{ id: 'call_1', name: 'propose', input: { ok: true } }] },
      { role: 'tool', toolCallId: 'call_1', content: 'accepted' },
    ],
  } as const
  await expect(collect(provider.chat(config, request))).resolves.toEqual([
    { type: 'usage', inputTokens: 9, outputTokens: 5 }, { type: 'text', delta: '{}' }, { type: 'done' },
  ])
  const [url, options] = fetch.mock.calls[1] ?? []
  expect(url).toBe('https://openrouter.ai/api/v1/chat/completions')
  expect(JSON.parse(String(options?.body))).toEqual({
    model: 'test-model', stream: false, max_tokens: 44,
    messages: [
      { role: 'user', content: [{ type: 'image_url', image_url: { url: 'data:image/png;base64,AAEC' } }] },
      { role: 'assistant', content: '', tool_calls: [{ id: 'call_1', type: 'function', function: { name: 'propose', arguments: '{"ok":true}' } }] },
      { role: 'tool', content: 'accepted', tool_call_id: 'call_1' },
    ],
    response_format: { type: 'json_schema', json_schema: { name: 'wrongform_output', schema, strict: true } },
  })
})

test('fills model capabilities from documented exact IDs only on the official OpenAI origin', async () => {
  const data = [
    { id: 'gpt-4.1' },
    { id: 'gpt-5.4-mini-2026-03-17' },
    { id: 'gpt-5.4-mini-custom' },
    { id: 'gpt-5.4', context_length: 128_000, architecture: { input_modalities: ['text'] }, supported_parameters: [] },
  ]
  const fetch = vi.fn<PluginNetContext['fetch']>(async () => Response.json({ data }))
  const provider = createOpenAiProvider({ fetch })
  expect(await provider.listModels(runtimeSettings.parse({ selfHosted: true }))).toEqual([
    { id: 'gpt-4.1', contextTokens: 1_047_576, vision: true, tools: true, jsonSchema: true, local: false },
    { id: 'gpt-5.4-mini-2026-03-17', contextTokens: 400_000, vision: true, tools: true, jsonSchema: true, local: false },
    { id: 'gpt-5.4-mini-custom', local: false },
    { id: 'gpt-5.4', contextTokens: 128_000, vision: false, tools: false, jsonSchema: false, local: false },
  ])
  expect(await provider.listModels(runtimeSettings.parse({ baseUrl: 'https://openrouter.ai/api/v1' }))).toEqual([
    { id: 'gpt-4.1', local: false }, { id: 'gpt-5.4-mini-2026-03-17', local: false }, { id: 'gpt-5.4-mini-custom', local: false },
    { id: 'gpt-5.4', contextTokens: 128_000, vision: false, tools: false, jsonSchema: false, local: false },
  ])
})

test('fails on rejection or incomplete streams with safe messages and closes the response', async () => {
  const cancel = vi.fn()
  const source = new ReadableStream<Uint8Array>({ cancel })
  const fetch = vi.fn<PluginNetContext['fetch']>()
    .mockResolvedValueOnce(new Response(source, { status: 401 }))
    .mockResolvedValueOnce(sse([choice({ content: 'Truncated' })]))
    .mockResolvedValueOnce(sse([choice({}, 'length'), { choices: [], usage }, '[DONE]']))
  const provider = createOpenAiProvider({ fetch })
  const config = runtimeSettings.parse({})
  const call = () => collect(provider.chat(config, { ...input, stream: true }))
  await expect(call()).rejects.toMatchObject({
    code: 'ai.provider_http_error', status: 401, message: 'The model service rejected the request',
  })
  expect(cancel).toHaveBeenCalledOnce()
  await expect(call()).rejects.toThrow('The model could not complete the request')
  await expect(call()).rejects.toThrow('The model could not complete the request')
})

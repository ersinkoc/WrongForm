import { v } from '@oxog/vld'
import type { AiChatRequest, AiChunk, OllamaTransport } from '@wrongform/plugin-sdk'
import { expect, test, vi } from 'vitest'
import { createOllamaProvider } from './server.js'
import { builderProposalFormat, readBuilderProposal } from './proposal-format.js'

const request = {
  model: 'fixture:latest', feature: 'builder.chat', stream: false, messages: [{ role: 'user', content: 'Synthetic question' }],
} as const satisfies AiChatRequest & { model: string }

async function collect(stream: AsyncIterable<AiChunk>) {
  const chunks: AiChunk[] = []
  for await (const chunk of stream) chunks.push(chunk)
  return chunks
}

test('discovers capability metadata only for models served locally', async () => {
  const listModels = vi.fn<OllamaTransport['listModels']>(async () => Response.json({
    models: [{ model: 'fixture:latest' }, { name: 'remote:cloud' }, { name: 'vanished' }, { model: 'fixture:latest' }],
  }))
  const inspectModel = vi.fn<OllamaTransport['inspectModel']>()
    .mockResolvedValueOnce(Response.json({
      capabilities: ['completion', 'vision', 'tools'], model_info: { 'general.architecture': 'fixture', 'fixture.context_length': 4_096 },
    }))
    .mockResolvedValueOnce(Response.json({ capabilities: ['completion'], remote_model: 'remote', remote_host: 'https://remote.test' }))
    .mockResolvedValueOnce(new Response(null, { status: 404 }))
  const chat = vi.fn<OllamaTransport['chat']>()
  const signal = new AbortController().signal
  await expect(createOllamaProvider({ listModels, inspectModel, chat }).listModels({}, signal)).resolves.toEqual([
    { id: 'fixture:latest', local: true, vision: true, tools: true, jsonSchema: true, contextTokens: 4_096 },
  ])
  expect(inspectModel.mock.calls).toEqual([['fixture:latest', signal], ['remote:cloud', signal], ['vanished', signal]])
  expect(chat).not.toHaveBeenCalled()
})

test('sends local image, tool and structured output data and normalizes a terminal reply', async () => {
  const listModels = vi.fn<OllamaTransport['listModels']>()
  const inspectModel = vi.fn<OllamaTransport['inspectModel']>(async () => Response.json({ capabilities: ['completion', 'vision', 'tools'] }))
  const chat = vi.fn<OllamaTransport['chat']>(async () => Response.json({
    done: true, done_reason: 'stop', prompt_eval_count: 7, eval_count: 2,
    message: { content: '{}', tool_calls: [{ function: { name: 'answer', arguments: { result: true } } }] },
  }))
  const signal = new AbortController().signal
  const provider = createOllamaProvider({ listModels, inspectModel, chat })
  const schema = { type: 'object', additionalProperties: false }
  await expect(collect(provider.chat({}, {
    ...request, signal, maxOutputTokens: 44, responseFormat: { type: 'json_schema', schema },
    toolChoice: { name: 'answer' }, tools: [{ name: 'answer', description: 'Answer', inputSchema: schema }],
    messages: [
      { role: 'user', content: [{ type: 'text', text: 'Read this' }, { type: 'image', mime: 'image/png', data: Uint8Array.of(0, 1, 2) }] },
      { role: 'assistant', content: '', toolCalls: [{ id: 'lookup', name: 'look', input: { value: 1 } }] },
      { role: 'tool', toolCallId: 'lookup', content: 'Result' },
    ],
  }))).resolves.toEqual([
    { type: 'usage', inputTokens: 7, outputTokens: 2 }, { type: 'text', delta: '{}' },
    { type: 'toolCall', id: 'ollama-call-1', name: 'answer', inputDelta: '{"result":true}' }, { type: 'done' },
  ])
  expect(inspectModel).toHaveBeenCalledExactlyOnceWith(request.model, signal)
  expect(chat).toHaveBeenCalledExactlyOnceWith({
    model: request.model, stream: false, format: schema, options: { num_predict: 44 },
    tools: [{ type: 'function', function: { name: 'answer', description: 'Answer', parameters: schema } }],
    messages: [
      { role: 'user', content: 'Read this', images: ['AAEC'] },
      { role: 'assistant', content: '', tool_calls: [{ id: 'lookup', function: { name: 'look', arguments: { value: 1 } } }] },
      { role: 'tool', tool_call_id: 'lookup', tool_name: 'look', content: 'Result' },
    ],
  }, { stream: false, signal })
})

test('sends fixed tuple items in the dialect used by the local tool parser', async () => {
  const inspectModel = vi.fn<OllamaTransport['inspectModel']>(async () => Response.json({ capabilities: ['completion', 'tools'] }))
  const chat = vi.fn<OllamaTransport['chat']>(async () => Response.json({ done: true, done_reason: 'stop' }))
  const tuple = v.tuple([v.literal('logic'), v.literal('visible')])
  const original = v.record(v.string(), v.json()).parse(v.strictObject({ path: tuple, values: v.array(v.string()) }).toJSONSchema())
  const fixed = { type: 'array', minItems: 2, maxItems: 2, prefixItems: [{ type: 'string', const: 'logic' }, { type: 'string', const: 'visible' }] }
  const input = { name: 'change', description: 'Change the field visibility', inputSchema: original }
  await expect(collect(createOllamaProvider({ listModels: vi.fn(), inspectModel, chat }).chat({}, { ...request, tools: [input] })))
    .resolves.toEqual([{ type: 'done' }])
  const sent = chat.mock.calls[0]?.[0]
  expect(sent).toMatchObject({ tools: [{ function: { parameters: { additionalProperties: false, properties: {
    values: { type: 'array', items: { type: 'string' } }, path: fixed,
  } } } }] })
  expect(sent).not.toHaveProperty('tools.0.function.parameters.properties.path.items')
  expect(original).toHaveProperty('properties.path.items', false)
  expect(tuple.safeParse(['logic', 'visible', 'extra']).success).toBe(false)
})

test('keeps literal data even when it resembles a fixed tuple schema', async () => {
  const inspectModel = vi.fn<OllamaTransport['inspectModel']>(async () => Response.json({ capabilities: ['completion', 'tools'] }))
  const chat = vi.fn<OllamaTransport['chat']>(async () => Response.json({ done: true, done_reason: 'stop' }))
  const fixed = { type: 'array', minItems: 1, maxItems: 1, prefixItems: [{ type: 'string' }] }
  const literal = { ...fixed, items: false }
  const property = { const: literal, enum: [literal], default: literal, examples: [literal] }
  const tools = [{ name: 'change', description: 'Change a field', inputSchema: {
    type: 'object', properties: { const: literal, payload: property },
    $defs: { field: { anyOf: [literal, { type: 'null' }] } },
  } }]
  await collect(createOllamaProvider({ listModels: vi.fn(), inspectModel, chat }).chat({}, { ...request, tools }))
  const sent = chat.mock.calls[0]?.[0]
  expect(sent).toHaveProperty('tools.0.function.parameters.properties.const', fixed)
  expect(sent).toHaveProperty('tools.0.function.parameters.properties.payload', property)
  expect(sent).toHaveProperty('tools.0.function.parameters.$defs.field.anyOf.0', fixed)
})

test('removes regex delimiter escapes without changing literal backslashes', async () => {
  const inspectModel = vi.fn<OllamaTransport['inspectModel']>(async () => Response.json({ capabilities: ['completion', 'tools'] }))
  const chat = vi.fn<OllamaTransport['chat']>(async () => Response.json({ done: true, done_reason: 'stop' }))
  const simple = String.raw`^package\/item$`
  const escapedBackslash = String.raw`^package\\/item$`
  const escapedBoth = String.raw`^package\\\/item$`
  const inputSchema = { type: 'object', properties: {
    path: { type: 'string', pattern: simple },
    alternatives: { anyOf: [{ pattern: escapedBackslash }, { pattern: escapedBoth }], examples: [{ pattern: simple }] },
  } }
  await collect(createOllamaProvider({ listModels: vi.fn(), inspectModel, chat }).chat({}, { ...request,
    tools: [{ name: 'change', description: 'Change a field', inputSchema }] }))
  const sent = chat.mock.calls[0]?.[0]
  expect(sent).toHaveProperty('tools.0.function.parameters.properties', {
    path: { type: 'string', pattern: '^package/item$' },
    alternatives: { anyOf: [{ pattern: escapedBackslash }, { pattern: escapedBackslash }], examples: [{ pattern: simple }] },
  })
  for (const candidate of ['package/item', String.raw`package\/item`, 'package-item']) {
    expect(new RegExp(simple, 'u').test(candidate)).toBe(/^package\/item$/u.test(candidate))
    expect(new RegExp(escapedBoth, 'u').test(candidate)).toBe(new RegExp(escapedBackslash, 'u').test(candidate))
  }
  expect(inputSchema.properties.alternatives.anyOf[1]?.pattern).toBe(escapedBoth)
})

const builderRequest = { ...request, feature: 'builder.generate' as const, maxOutputTokens: 4_096,
  tools: [{ name: 'propose', description: 'Propose form changes', inputSchema: { type: 'object' } }] }
const contextRejection = (input = 5_540) => Response.json({ error: `request (${input} tokens) exceeds the available context size (4096 tokens), try increasing it` }, { status: 400 })

function contextProvider(limit: number, chat: OllamaTransport['chat']) {
  const inspectModel = vi.fn<OllamaTransport['inspectModel']>(async () => Response.json({ capabilities: ['completion', 'tools'],
    model_info: { 'general.architecture': 'fixture', 'fixture.context_length': limit } }))
  return createOllamaProvider({ listModels: vi.fn(), inspectModel, chat })
}

test('enlarges the context once for a builder tool request while keeping its output budget', async () => {
  const chat = vi.fn<OllamaTransport['chat']>().mockResolvedValueOnce(contextRejection())
    .mockResolvedValueOnce(Response.json({ done: true, done_reason: 'stop' }))
  const signal = new AbortController().signal
  await expect(collect(contextProvider(12_288, chat).chat({}, { ...builderRequest, signal }))).resolves.toEqual([{ type: 'done' }])
  expect(chat).toHaveBeenCalledTimes(2)
  const [first, options] = chat.mock.calls[0] ?? []
  expect(first).toHaveProperty('options', { num_predict: 4_096 })
  expect(chat.mock.calls[1]).toEqual([{ ...first, options: { num_predict: 4_096, num_ctx: 12_288 } }, options])
})

test.each([
  { limit: 8_192, input: 5_540 },
  { limit: 65_536, input: 16_000 },
])('rejects prompts that cannot fit the permitted context ($limit, $input)', async ({ limit, input }) => {
  const chat = vi.fn<OllamaTransport['chat']>().mockResolvedValueOnce(contextRejection(input))
  await expect(collect(contextProvider(limit, chat).chat({}, builderRequest))).rejects.toMatchObject({ status: 400 })
  expect(chat).toHaveBeenCalledTimes(1)
})

test('keeps unrelated errors terminal and respects cancellation before a context retry', async () => {
  const chat = vi.fn<OllamaTransport['chat']>().mockResolvedValueOnce(Response.json({ error: 'Invalid tool' }, { status: 400 }))
  await expect(collect(contextProvider(32_768, chat).chat({}, builderRequest))).rejects.toMatchObject({ status: 400 })
  expect(chat).toHaveBeenCalledTimes(1)
  const controller = new AbortController()
  chat.mockImplementationOnce(async () => { controller.abort(); return contextRejection() })
  await expect(collect(contextProvider(32_768, chat).chat({}, { ...builderRequest, signal: controller.signal })))
    .rejects.toMatchObject({ name: 'AbortError' })
  expect(chat).toHaveBeenCalledTimes(2)
})

test('rejects cloud generation targets and unsupported images before sending the prompt', async () => {
  const inspectModel = vi.fn<OllamaTransport['inspectModel']>()
    .mockResolvedValueOnce(Response.json({ capabilities: ['completion'], remote_host: 'https://remote.test' }))
    .mockResolvedValueOnce(Response.json({ capabilities: ['completion'] }))
  const chat = vi.fn<OllamaTransport['chat']>()
  const provider = createOllamaProvider({ listModels: vi.fn(), inspectModel, chat })
  await expect(collect(provider.chat({}, request))).rejects.toThrow('The local model is unavailable for generation')
  await expect(collect(provider.chat({}, { ...request, messages: [
    { role: 'user', content: [{ type: 'image', mime: 'image/png', data: new Uint8Array() }] },
  ] }))).rejects.toThrow('The local model does not support image input')
  expect(chat).not.toHaveBeenCalled()
})

test('streams split NDJSON frames, accounts for usage and closes invalid streams safely', async () => {
  const inspectModel = vi.fn<OllamaTransport['inspectModel']>(async () => Response.json({ capabilities: ['completion'] }))
  const bytes = new TextEncoder()
  const text = bytes.encode('{"message":{"content":"Hazır"},"done":false}\n')
  const split = text.indexOf(0xc4) + 1
  const chat = vi.fn<OllamaTransport['chat']>()
    .mockResolvedValueOnce(new Response(new ReadableStream({ start(controller) {
      controller.enqueue(text.slice(0, split))
      controller.enqueue(text.slice(split))
      controller.enqueue(bytes.encode('{"done":true,"prompt_eval_count":5,"eval_count":2}'))
      controller.close()
    } })))
    .mockResolvedValueOnce(new Response('{"done":false,"remote_model":"private-cloud-model"}\n'))
    .mockResolvedValueOnce(new Response('{"done":false,"message":{"content":"Incomplete"}}\n'))
    .mockResolvedValueOnce(new Response('Private transport details', { status: 503 }))
  const provider = createOllamaProvider({ listModels: vi.fn(), inspectModel, chat })
  const response = () => collect(provider.chat({}, { ...request, stream: true }))
  await expect(response()).resolves.toEqual([
    { type: 'text', delta: 'Hazır' }, { type: 'usage', inputTokens: 5, outputTokens: 2 }, { type: 'done' },
  ])
  await expect(response()).rejects.toThrow('The local model could not complete the request')
  await expect(response()).rejects.toThrow('The local model could not complete the request')
  await expect(response()).rejects.toMatchObject({ status: 503, message: 'The local model service rejected the request' })
})

const proposalSchema = v.record(v.string(), v.json()).parse(v.strictObject({
  summary: v.string(),
  ops: v.array(v.discriminatedUnion('kind', [
    v.strictObject({ kind: v.literal('page.set'), pageId: v.string(), path: v.tuple([v.literal('title')]), value: v.json() }),
    v.strictObject({ kind: v.literal('node.set'), nodeId: v.string(), path: v.tuple([v.literal('label')]), value: v.json() }),
  ])).min(1).max(3),
}).toJSONSchema())
const forcedProposal = {
  ...builderRequest, stream: true, toolChoice: { name: 'propose_changes' },
  tools: [{ name: 'propose_changes', description: 'Propose ordered form operations', inputSchema: proposalSchema }],
} as const

test.each(['builder.generate', 'builder.edit'] as const)('uses the action schema and returns one normal tool call for %s', async feature => {
  const operation = { pageId: 'pg_01', path: ['title'], value: { en: 'Intake' } }
  const content = JSON.stringify({ summary: 'Set title', ops: [{ action: 'page.set', arguments: operation }] })
  const chat = vi.fn<OllamaTransport['chat']>().mockResolvedValueOnce(contextRejection())
    .mockResolvedValueOnce(new Response([
      { done: false, message: { content: content.slice(0, 27) } },
      { done: true, done_reason: 'stop', message: { content: content.slice(27) }, prompt_eval_count: 7, eval_count: 2 },
    ].map(line => JSON.stringify(line)).join('\n')))
  await expect(collect(contextProvider(16_384, chat).chat({}, { ...forcedProposal, feature }))).resolves.toEqual([
    { type: 'usage', inputTokens: 7, outputTokens: 2 },
    { type: 'toolCall', id: 'ollama-proposal', name: 'propose_changes',
      inputDelta: JSON.stringify({ summary: 'Set title', ops: [{ ...operation, kind: 'page.set' }] }) },
    { type: 'done' },
  ])
  const [first, options] = chat.mock.calls[0] ?? []
  expect(first).not.toHaveProperty('tools')
  expect(first).toHaveProperty('format.properties.ops.maxItems', 3)
  expect(first).toHaveProperty('format.properties.ops.items.oneOf.0.properties.action.const', 'page.set')
  expect(first).toHaveProperty('format.properties.ops.items.oneOf.0.properties.arguments.properties.path.prefixItems')
  expect(first).not.toHaveProperty('format.properties.ops.items.oneOf.0.properties.arguments.properties.path.items')
  expect(first).not.toHaveProperty('format.properties.ops.items.oneOf.0.properties.arguments.properties.kind')
  const alternatives = feature === 'builder.generate' ? 1 : 2
  expect(first).toHaveProperty('format.properties.ops.items.oneOf.length', alternatives)
  const guidance = feature === 'builder.generate' ? 'Use plain data keys at the root and == for equality'
    : 'A visible condition uses path ["logic","visible"]'
  expect(first).toHaveProperty('messages.0.content', expect.stringContaining(guidance))
  expect(first).toHaveProperty('messages.0.content', expect.stringContaining('form.set with path ["print","showQr"]'))
  expect(first).toHaveProperty('options', { num_predict: 4_096, temperature: 0 })
  expect(chat.mock.calls[1]).toEqual([{ ...first, options: { num_predict: 4_096, temperature: 0, num_ctx: 16_384 } }, options])
})

test('keeps auto-selected builder chat tools in the native format', async () => {
  const chat = vi.fn<OllamaTransport['chat']>().mockResolvedValueOnce(new Response('{"done":true}\n'))
  await expect(collect(contextProvider(16_384, chat).chat({}, { ...forcedProposal, feature: 'builder.chat', toolChoice: 'auto' })))
    .resolves.toEqual([{ type: 'done' }])
  expect(chat.mock.calls[0]?.[0]).toHaveProperty('tools.0.function.name', 'propose_changes')
  expect(chat.mock.calls[0]?.[0]).not.toHaveProperty('format')
})

test('lets the builder retry a malformed proposal and rejects partial or overlong frames', async () => {
  const malformed = new Response(JSON.stringify({ done: true, message: { content: '{"summary":"broken","ops":[]}' } }))
  const partial = new Response(JSON.stringify({ done: false, message: { content: '{"summary":"partial"}' } }))
  const large = new Response(JSON.stringify({ done: true, message: { content: 'X'.repeat(262_145) } }))
  const chat = vi.fn<OllamaTransport['chat']>().mockResolvedValueOnce(malformed).mockResolvedValueOnce(partial).mockResolvedValueOnce(large)
  const propose = () => collect(contextProvider(16_384, chat).chat({}, forcedProposal))
  await expect(propose()).resolves.toEqual([{ type: 'done' }])
  await expect(propose()).rejects.toThrow('The local model could not complete the request')
  await expect(propose()).rejects.toThrow('The local model could not complete the request')
})


test('puts the component and data key first while preserving nested property data', () => {
  const descriptor = { ...forcedProposal.tools[0], inputSchema: { ...proposalSchema, $defs: {
    node: { oneOf: [{ type: 'object', properties: { id: { type: 'string' }, type: { const: 'sample/text' },
      key: { type: 'string' }, props: { type: 'object' } },
      required: ['id', 'type', 'key', 'props'] }] },
  } } }
  const format = builderProposalFormat({ ...forcedProposal, tools: [descriptor] })
  expect(format?.schema.$defs).toMatchObject({
    node: { oneOf: [{ properties: { component: { const: 'sample/text' }, dataKey: { type: 'string' } },
      required: ['id', 'component', 'dataKey', 'props'] }] },
  })
  const raw = { summary: 'Insert field', ops: [{ action: 'node.insert', arguments: {
    node: { component: 'sample/text', dataKey: 'phone_number', props: { component: 'User data', dataKey: 'Property' } },
  } }] }
  expect(JSON.parse(readBuilderProposal(JSON.stringify(raw)) ?? '{}')).toMatchObject({
    ops: [{ kind: 'node.insert', node: { type: 'sample/text', key: 'phone_number', props: { component: 'User data', dataKey: 'Property' } } }],
  })
})

test('turns the generated first page title into an ordered edit of the known page', () => {
  const descriptor = { ...forcedProposal.tools[0], inputSchema: { ...proposalSchema, $defs: {
    pageReference: { anyOf: [{ const: 'pg_01' }, { type: 'string' }] },
  } } }
  const format = builderProposalFormat({ ...forcedProposal, tools: [descriptor] })
  expect(format?.initialPageId).toBe('pg_01')
  expect(format?.instruction).toContain('Copy only the title itself, preserving every letter’s original case.')
  expect(format?.schema).toMatchObject({ required: ['initialPageTitle', 'ops', 'summary'],
    properties: { initialPageTitle: { type: 'string' } } })
  const raw = { summary: 'Title the form', initialPageTitle: 'Destek talebi', ops: [] }
  expect(JSON.parse(readBuilderProposal(JSON.stringify(raw), format?.initialPageId) ?? '{}')).toEqual({
    summary: 'Title the form', ops: [{ kind: 'page.set', pageId: 'pg_01', path: ['title'], value: 'Destek talebi' }],
  })
  expect(readBuilderProposal(JSON.stringify(raw))).toBeUndefined()
})

test('applies requested additional languages before localized form operations', () => {
  const inputSchema = v.record(v.string(), v.json()).parse(v.strictObject({
    summary: v.string(),
    ops: v.array(v.discriminatedUnion('kind', [
      v.strictObject({ kind: v.literal('form.locale.add'), locale: v.string() }),
      v.strictObject({ kind: v.literal('page.set'), pageId: v.string(), path: v.tuple([v.literal('title')]), value: v.json() }),
    ])).min(1),
  }).toJSONSchema())
  const descriptor = { ...forcedProposal.tools[0], inputSchema: { ...inputSchema, $defs: {
    pageReference: { anyOf: [{ const: 'pg_01' }, { type: 'string' }] },
  } } }
  const format = builderProposalFormat({ ...forcedProposal, tools: [descriptor] })
  expect(format?.planLanguages).toBe(true)
  expect(format?.schema).toMatchObject({ required: ['additionalLocales', 'initialPageTitle', 'ops', 'summary'] })
  const secondPage = { pageId: 'pg_02', path: ['title'], value: { en: 'More', fr: 'Encore' } }
  const raw = { summary: 'Add French resources', additionalLocales: ['fr'], initialPageTitle: 'Resources',
    ops: [{ action: 'page.set', arguments: secondPage }] }
  expect(JSON.parse(readBuilderProposal(JSON.stringify(raw), format?.initialPageId, format?.planLanguages) ?? '{}')).toEqual({
    summary: 'Add French resources',
    ops: [{ kind: 'form.locale.add', locale: 'fr' }, { kind: 'page.set', pageId: 'pg_01', path: ['title'], value: 'Resources' },
      { kind: 'page.set', ...secondPage }],
  })
  const wizardDefinitions = { ...descriptor.inputSchema.$defs, wizardMode: { const: true } }
  const wizard = builderProposalFormat({ ...forcedProposal, tools: [{ ...descriptor, inputSchema: { ...inputSchema, $defs: wizardDefinitions } }] })
  expect(wizard?.planLanguages).toBe(false)
  expect(wizard?.schema).toHaveProperty('properties.ops.items.oneOf.0.properties.action.const', 'form.locale.add')
  expect(wizard?.instruction).not.toContain('printed form QR code setting')
  const printedWizard = builderProposalFormat({ ...forcedProposal, tools: [{ ...descriptor, inputSchema: {
    ...inputSchema, $defs: { ...wizardDefinitions, printQrRequested: { const: true } },
  } }] })
  expect(printedWizard?.instruction).toContain('printed form QR code setting')
})

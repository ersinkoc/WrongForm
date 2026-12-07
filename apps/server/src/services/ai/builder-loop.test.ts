import { v } from '@oxog/vld'
import { createRegistryCatalog, emptySchema } from '@wrongform/kernel'
import type { AiChatRequest, AiChunk } from '@wrongform/kernel'
import { expect, test, vi } from 'vitest'
import { createBuilderAiLoop } from './builder-loop.js'
import type { BuilderAiInput } from './builder-loop.js'
import type { AiGatewayScope } from './gateway.js'

const scope = { tenantId: 'fixture', requestId: 'builder-fixture' }
const registries = createRegistryCatalog(() => new Set(['sample']))
const contribution = { name: 'text', kind: 'field', version: 1, propsSchema: v.strictObject({}), exprType: 'string',
  ai: { description: 'Short text' } }
registries.fields.registerForReload('sample', contribution)
const enabled = new Set(['sample'])

function fixture(...streams: readonly AiChunk[][]) {
  const available = [...streams]
  const chat = vi.fn<(scope: AiGatewayScope, request: AiChatRequest) => AsyncIterable<AiChunk>>(async function* () {
    const next = available.shift() ?? []
    yield* next
  })
  return { chat, run: createBuilderAiLoop({ registries, gateway: { chat } }) }
}

function input(feature: BuilderAiInput['feature'] = 'builder.edit'): BuilderAiInput {
  return { feature, instruction: 'Ask for the spouse name when married.', locale: 'en', enabled,
    draft: { schema: { ...emptySchema('en'), pages: [{ id: 'pg_01', children: [] }] }, rev: 17, title: 'Family details' } }
}

function add(key: string, logic?: { visible: string }, index = 0) {
  return { kind: 'node.insert', parent: { page: 'pg_01' }, index, descendants: [], node: {
    id: '$new:' + key, kind: 'field', type: 'sample/text', typeVersion: 1, key, props: {}, label: { en: key },
    layout: { span: 12 }, ...(logic && { logic }),
  } }
}

function calls(value: object): AiChunk[] {
  const payload = JSON.stringify(value)
  const middle = Math.floor(payload.length / 2)
  return [
    { type: 'toolCall', id: 'tool-one', name: 'propose_changes', inputDelta: payload.slice(0, middle) },
    { type: 'toolCall', id: 'tool-one', inputDelta: payload.slice(middle) },
    { type: 'usage', inputTokens: 10, outputTokens: 3 },
    { type: 'done' },
  ]
}

async function collect<T>(stream: AsyncIterable<T>) {
  const results: T[] = []
  for await (const event of stream) results.push(event)
  return results
}

test('retries schema and WFX diagnostics and returns an unapplied proposal', async () => {
  const request = input()
  const original = structuredClone(request.draft.schema)
  const good = { summary: 'Add conditional spouse name', ops: [add('marital_status'), add('spouse_name', { visible: "marital_status == 'married'" }, 1)] }
  const { run, chat } = fixture(
    calls({ summary: 'Missing required operations', ops: [{ kind: 'node.insert', index: -1 }] }),
    calls({ summary: 'Wrong expression', ops: [add('spouse_name', { visible: "unknown_status == 'married'" })] }),
    calls(good),
  )
  const events = await collect(run(scope, request))
  expect(events.map(event => event.type)).toEqual(['attempt', 'attempt', 'attempt', 'proposal', 'done'])
  const proposal = events.find(event => event.type === 'proposal')
  expect(proposal?.transaction).toMatchObject({ baseRev: 17, source: 'ai', label: good.summary })
  expect(proposal?.transaction.ops).toHaveLength(2)
  expect(proposal?.original).toEqual(original)
  expect(Object.values(proposal?.preview.nodes ?? {})).toMatchObject([
    { kind: 'field', key: 'marital_status' }, { kind: 'field', key: 'spouse_name', logic: { visible: "marital_status == 'married'" } },
  ])
  expect(request.draft.schema).toEqual(original)
  expect(chat).toHaveBeenCalledTimes(3)
  expect(chat.mock.calls[0]?.[1]).toMatchObject({ feature: 'builder.edit', stream: true, toolChoice: { name: 'propose_changes' } })
  expect(chat.mock.calls[1]?.[1].messages.at(-1)?.content).toEqual(expect.stringContaining('index'))
  expect(chat.mock.calls[2]?.[1].messages.at(-1)?.content).toEqual(expect.stringContaining('expr.unknown_ref'))
})

test('applies exactly three attempts and reports the operation error without modifying the input', async () => {
  const request = input('builder.generate')
  const bad = { summary: 'Bad placement', ops: [add('spouse_name', undefined, 900)] }
  const { run, chat } = fixture(
    [{ type: 'toolCall', id: 'malformed', name: 'propose_changes', inputDelta: '{' }, { type: 'done' }],
    calls(bad), calls(bad),
  )
  await expect(collect(run(scope, request))).rejects.toMatchObject({ code: 'ai.proposal_invalid' })
  expect(chat).toHaveBeenCalledTimes(3)
  expect(chat.mock.calls[1]?.[1].messages.at(-1)?.content).toEqual(expect.stringContaining('invalid JSON'))
  expect(chat.mock.calls[2]?.[1].messages.at(-1)?.content).toEqual(expect.stringContaining('invalid_index'))
  expect(request.draft.schema.nodes).toEqual({})
})

test('rejects multiple calls and disabled types before returning a proposal', async () => {
  const valid = calls({ summary: 'Contact form', ops: [add('contact')] })
  const duplicate = [...valid.slice(0, 2), { type: 'toolCall', id: 'tool-two', name: 'propose_changes', inputDelta: '{}' },
    { type: 'done' }] satisfies AiChunk[]
  const { run, chat } = fixture(duplicate, valid, valid)
  const request = { ...input('builder.generate'), enabled: new Set<string>() }
  await expect(collect(run(scope, request))).rejects.toMatchObject({ code: 'ai.proposal_invalid' })
  expect(chat.mock.calls[1]?.[1].messages.at(-1)?.content).toEqual(expect.stringContaining('exactly one'))
  expect(chat.mock.calls[2]?.[1].messages.at(-1)?.content).toEqual(expect.stringContaining('type.unknown'))
  expect(request.draft.schema.nodes).toEqual({})
})

test('streams chat without edits and uses automatic tool selection', async () => {
  const { run, chat } = fixture([{ type: 'text', delta: 'Try a condition' }, { type: 'text', delta: ' on the field.' }, { type: 'done' }])
  await expect(collect(run(scope, { ...input('builder.chat'), history: [{ role: 'user', content: 'What is WFX?' }] }))).resolves.toEqual([
    { type: 'attempt', number: 1 }, { type: 'text', delta: 'Try a condition' }, { type: 'text', delta: ' on the field.' }, { type: 'done' },
  ])
  expect(chat).toHaveBeenCalledExactlyOnceWith({ ...scope, prompt: { id: 'builder.chat', version: 3 } },
    expect.objectContaining({ feature: 'builder.chat', toolChoice: 'auto',
      messages: expect.arrayContaining([{ role: 'user', content: 'What is WFX?' }]) }))
})

function pluginToolFixture(args: object = { name: 'Ada' }) {
  const toolRegistry = createRegistryCatalog(tenant => tenant === scope.tenantId ? new Set(['sample']) : new Set())
  const greet = vi.fn<(input: unknown, context: unknown) => Promise<{ message: string }>>().mockResolvedValue({ message: 'Hello, Ada!' })
  toolRegistry.aiTools.register('sample', {
    name: 'greet', description: 'Greet someone.', features: ['builder.chat'],
    inputSchema: v.strictObject({ name: v.string().min(1) }), run: greet,
  })
  const chat = vi.fn<(scope: AiGatewayScope, request: AiChatRequest) => AsyncIterable<AiChunk>>(async function* (_scope, request) {
    const last = request.messages.at(-1)
    if (last?.role === 'tool') {
      yield { type: 'text', delta: last.content }
    } else {
      const tool = request.tools?.find(tool => tool.name !== 'propose_changes')
      if (tool && request.messages.filter(message => message.role === 'user').length === 2) {
        yield { type: 'toolCall', id: 'greeting-call', name: tool.name, inputDelta: JSON.stringify(args) }
      } else yield { type: 'text', delta: 'No greeting tool used.' }
    }
    yield { type: 'done' }
  })
  const run = createBuilderAiLoop({ registries: toolRegistry, gateway: { chat } })
  return { chat, greet, run }
}

test('executes one enabled plugin tool and sends its JSON result back to the model', async () => {
  const { chat, greet, run } = pluginToolFixture()
  const request = { ...input('builder.chat'), toolFormId: 'frm_fixture' }
  const events = await collect(run(scope, request))
  const tool = chat.mock.calls[0]?.[1].tools?.find(item => item.name !== 'propose_changes')
  expect(tool).toMatchObject({ name: /^wf_[a-f0-9]+$/u, description: 'Greet someone.', inputSchema: { type: 'object' } })
  expect(greet).toHaveBeenCalledExactlyOnceWith({ name: 'Ada' }, expect.objectContaining({
    tenantId: scope.tenantId, feature: 'builder.chat', signal: expect.any(AbortSignal),
    form: { id: 'frm_fixture', schema: request.draft.schema },
  }))
  expect(chat.mock.calls[1]?.[1].tools?.map(item => item.name)).toEqual(['propose_changes'])
  expect(chat.mock.calls[1]?.[1].messages.slice(-2)).toEqual([
    { role: 'assistant', content: '', toolCalls: [{ id: 'greeting-call', name: tool?.name, input: { name: 'Ada' } }] },
    { role: 'tool', toolCallId: 'greeting-call', content: '{"message":"Hello, Ada!"}' },
  ])
  expect(events.at(-2)).toEqual({ type: 'text', delta: '{"message":"Hello, Ada!"}' })
  expect(events.at(-1)).toEqual({ type: 'done' })
})

test('does not execute invalid arguments or offer tools to a disabled tenant or read-only chat', async () => {
  const { chat, greet, run } = pluginToolFixture({ name: 7 })
  const request = { ...input('builder.chat'), toolFormId: 'frm_fixture' }
  await collect(run(scope, request))
  expect(chat.mock.calls[1]?.[1].messages.at(-1)?.content).toContain('tool parameters')
  expect(greet).not.toHaveBeenCalled()

  chat.mockClear()
  await collect(run({ ...scope, tenantId: 'disabled' }, request))
  await collect(run(scope, input('builder.chat')))
  expect(chat.mock.calls.map(([, request]) => request.tools?.map(item => item.name))).toEqual([
    ['propose_changes'], ['propose_changes'],
  ])
  expect(greet).not.toHaveBeenCalled()
})

test('bounds tool results and stops waiting when the caller cancels an active tool', async () => {
  const oversized = pluginToolFixture()
  oversized.greet.mockResolvedValueOnce({ message: 'a'.repeat(16_384) })
  const request = { ...input('builder.chat'), toolFormId: 'frm_fixture' }
  await expect(collect(oversized.run(scope, request))).rejects.toMatchObject({ code: 'ai.tool_failed' })
  expect(oversized.chat).toHaveBeenCalledOnce()

  const pending = pluginToolFixture()
  const controller = new AbortController()
  pending.greet.mockImplementationOnce(() => new Promise(() => {}))
  const interrupted = expect(collect(pending.run(scope, { ...request, signal: controller.signal })))
    .rejects.toMatchObject({ name: 'AbortError' })
  await vi.waitFor(() => expect(pending.greet).toHaveBeenCalledOnce())
  controller.abort()
  await interrupted
  expect(pending.greet.mock.calls[0]?.[1]).toHaveProperty('signal.aborted', true)
  expect(pending.chat).toHaveBeenCalledOnce()
})

test('does not retry after cancellation while a response is streaming', async () => {
  const { run, chat } = fixture([{ type: 'text', delta: 'Partial' }, { type: 'done' }], calls({ summary: 'Unexpected', ops: [] }))
  const cancel = new AbortController()
  const stream = run(scope, { ...input('builder.chat'), signal: cancel.signal })
  const iterator = stream[Symbol.asyncIterator]()
  await iterator.next()
  expect((await iterator.next()).value).toEqual({ type: 'text', delta: 'Partial' })
  cancel.abort()
  await expect(iterator.next()).rejects.toMatchObject({ name: 'AbortError' })
  expect(chat).toHaveBeenCalledTimes(1)
})

test('resolves the model’s initial page reference while keeping the real draft identity', async () => {
  const request = input('builder.generate')
  const pageId = 'pg_01M98SNQWNMJSSCPYKYYC2J788'
  const schema: BuilderAiInput['draft']['schema'] = { ...request.draft.schema, pages: [{ id: pageId, children: [] }] }
  const { run, chat } = fixture(calls({ summary: 'Contact form', ops: [
    { kind: 'page.set', pageId: 'pg_01', path: ['title'], value: { en: 'pg_01' } }, add('contact'),
  ] }))
  const events = await collect(run(scope, { ...request, draft: { ...request.draft, schema } }))
  expect(chat.mock.calls[0]?.[1].messages.at(1)?.content).toEqual(expect.stringContaining('pg_01'))
  expect(chat.mock.calls[0]?.[1].messages.at(1)?.content).not.toEqual(expect.stringContaining(pageId))
  expect(chat.mock.calls[0]?.[1].tools?.[0]?.inputSchema).toHaveProperty('$defs.pageReference.anyOf.0.const', 'pg_01')
  expect(events.find(event => event.type === 'proposal')).toMatchObject({
    base: { pageId }, preview: { pages: [{ id: pageId, title: { en: 'pg_01' } }] },
    transaction: { ops: [{ op: { pageId } }, { op: { parent: { page: pageId } } }] },
  })
  expect(schema.pages[0]?.children).toEqual([])
})

test.each([
  ['single', 'Build Warehouse intake. Collect a date.', 'Build Warehouse intake', 'Warehouse intake'],
  ['single', 'Bakım kaydı oluştur. Tarihi sor.', 'Bakım kaydı oluştur', 'Bakım kaydı'],
  ['single', 'İzin sayfası oluştur. Tarihi sor.', 'İzin sayfası', 'İzin'],
  ['single', 'Build a form titled “Build checkout”.', 'Build checkout', 'Build checkout'],
  ['wizard', 'Build Warehouse intake. Add two pages.', 'Build Warehouse intake', 'Build Warehouse intake'],
] as const)('uses the title from an explicit first command for %s / %s', async (mode, instruction, suggested, title) => {
  const request = input('builder.generate')
  const schema = { ...request.draft.schema, settings: { ...request.draft.schema.settings, mode } }
  const { run } = fixture(calls({ summary: 'Title the form', ops: [
    { kind: 'page.set', pageId: 'pg_01', path: ['title'], value: suggested },
  ] }))
  const events = await collect(run(scope, { ...request, instruction, draft: { ...request.draft, schema } }))
  expect(events.find(event => event.type === 'proposal')).toMatchObject({
    transaction: { ops: [{ op: { value: title } }] },
    preview: { pages: [{ title: { en: title } }] },
  })
})

test.each(['builder.generate', 'builder.edit'] as const)('offers missing text languages only for new forms (%s)', async feature => {
  const field = add('contact')
  const { run } = fixture(calls({ summary: 'Add a bilingual label', ops: [
    { ...field, node: { ...field.node, label: { en: 'Name', tr: 'Ad', fr: '' } } },
  ] }))
  const events = await collect(run(scope, input(feature)))
  const proposal = events.find(event => event.type === 'proposal')
  expect(proposal?.preview.settings).toMatchObject({ defaultLocale: 'en', locales: feature === 'builder.generate' ? ['en', 'tr'] : ['en'] })
  expect(proposal?.transaction.ops.map(({ op }) => op.kind)).toEqual(feature === 'builder.generate'
    ? ['node.insert', 'form.locale.add'] : ['node.insert'])
})

test('includes field and structure diagnostics when retrying a rejected proposal', async () => {
  const request = input('builder.generate')
  const good = add('contact')
  const badProps = { ...good, node: { ...good.node, props: { unregisteredSetting: 1 } } }
  const adjacent = add('adjacent', undefined, 1)
  const duplicate = { ...adjacent, node: { ...adjacent.node, key: good.node.key } }
  const { run, chat } = fixture(
    calls({ summary: 'Bad setting', ops: [badProps] }),
    calls({ summary: 'Duplicate keys', ops: [good, duplicate] }),
    calls({ summary: 'Working contact form', ops: [good] }),
  )
  const events = await collect(run(scope, request))
  expect(events.map(event => event.type)).toEqual(['attempt', 'attempt', 'attempt', 'proposal', 'done'])
  expect(chat.mock.calls[1]?.[1].messages.at(-1)?.content).toEqual(expect.stringContaining('unregisteredSetting'))
  expect(chat.mock.calls[2]?.[1].messages.at(-1)?.content).toEqual(expect.stringContaining('key.duplicate'))
  expect(request.draft.schema.nodes).toEqual({})
})

test.each([['en', 'en'], ['tr', 'tr'], ['fr', 'en']])('applies plain model text to a supported form language (%s)', async (locale, target) => {
  const request = input()
  const original = add('delivery').node
  const schema: BuilderAiInput['draft']['schema'] = { ...request.draft.schema,
    settings: { ...request.draft.schema.settings, locales: ['en', 'tr'] },
    pages: [{ id: 'pg_01', children: ['nd_01'], title: { en: 'Delivery', tr: 'Teslimat' } }],
    nodes: { nd_01: { ...original, kind: 'field', id: 'nd_01', type: 'sample/text', layout: { span: 12 },
      label: { en: 'Delivery instructions', tr: 'Teslimat talimatları' } } },
  }
  const { run } = fixture(calls({ summary: 'Rename delivery details', ops: [
    { kind: 'node.set', nodeId: 'nd_01', path: ['label'], value: 'Arrival instructions' },
    { kind: 'page.set', pageId: 'pg_01', path: ['title'], value: 'Arrival' },
    { kind: 'node.set', nodeId: 'nd_01', path: ['print', 'label'], value: 'Print label' },
    { kind: 'node.set', nodeId: 'nd_01', path: ['print', 'label'], value: 'Printed arrival label' },
    { kind: 'node.set', nodeId: 'nd_01', path: ['help'], value: { en: 'Help', tr: 'Yardım' } },
  ] }))
  const events = await collect(run(scope, { ...request, locale, draft: { ...request.draft, schema } }))
  expect(events.find(event => event.type === 'proposal')).toMatchObject({
    transaction: { ops: [
      { op: { path: ['label', target] } }, { op: { path: ['title', target] } },
      { op: { path: target === 'tr' ? ['print', 'label'] : ['print', 'label', 'en'] } },
      { op: { path: ['print', 'label', target] } },
      { op: { path: ['help'] } },
    ] },
    preview: {
      pages: [{ title: { en: 'Delivery', tr: 'Teslimat', [target]: 'Arrival' } }],
      nodes: { nd_01: { label: { en: 'Delivery instructions', tr: 'Teslimat talimatları', [target]: 'Arrival instructions' },
        print: { label: { en: 'Print label', [target]: 'Printed arrival label' } }, help: { en: 'Help', tr: 'Yardım' } } },
    },
  })
  expect(schema.nodes.nd_01?.label).toEqual({ en: 'Delivery instructions', tr: 'Teslimat talimatları' })
})

test('shows localized names from the active model catalog', async () => {
  const local = createRegistryCatalog(() => new Set(['sample']))
  const localized = { ...contribution, label: { en: 'Short text', tr: 'Kısa metin' } }
  local.fields.registerForReload('sample', localized)
  const chat = vi.fn<(scope: AiGatewayScope, request: AiChatRequest) => AsyncIterable<AiChunk>>(async function* () {
    yield* calls({ summary: 'Contact form', ops: [add('contact')] })
  })
  const run = createBuilderAiLoop({ registries: local, gateway: { chat } })
  await collect(run(scope, { ...input('builder.generate'), locale: 'tr' }))
  const context = chat.mock.calls[0]?.[1].messages.at(1)?.content
  expect(context).toEqual(expect.stringContaining('sample/text kind=field version=1 label="Kısa metin"'))
})

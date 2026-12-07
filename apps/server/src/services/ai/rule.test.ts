import { v } from '@oxog/vld'
import type { FormSchema, Node } from '@wrongform/builder-core'
import { createRegistryCatalog, emptySchema } from '@wrongform/kernel'
import type { AiChatRequest, AiChunk } from '@wrongform/kernel'
import { expect, test, vi } from 'vitest'
import { proposeBuilderRule } from './rule.js'
import type { AiGatewayScope } from './gateway.js'

const scope = { tenantId: 'fixture', requestId: 'rule-fixture' }
const fields: Node[] = ['country', 'detail'].map((key, index) => ({
  id: `nd_${index + 1}`, kind: 'field', type: 'sample/text', typeVersion: 1, props: {}, layout: { span: 12 }, key,
  label: { en: index === 0 ? 'Country' : 'Details', tr: index === 0 ? 'Ülke' : 'Ayrıntı' },
}))
const schema: FormSchema = { ...emptySchema('en'), pages: [{ id: 'pg_rule', children: fields.map(node => node.id) }],
  nodes: Object.fromEntries(fields.map(node => [node.id, node])) }
const registries = createRegistryCatalog(() => new Set(['sample']))
const field = { name: 'text', kind: 'field', version: 1, propsSchema: v.strictObject({}), exprType: 'string' }
registries.fields.registerForReload('sample', field)
const request = { nodeId: 'nd_2', setting: 'visible', rev: 8, instruction: 'Türkiye seçildiğinde göster.' } as const
const input = { draft: { schema, title: 'Address request' }, locale: 'tr', enabled: new Set(['sample']), request }

function gateway(...outputs: readonly string[]) {
  const available = [...outputs]
  return { chat: vi.fn<(scope: AiGatewayScope, input: AiChatRequest) => AsyncIterable<AiChunk>>(async function* () {
    yield { type: 'text', delta: available.shift() ?? '' }
    yield { type: 'done' }
  }) }
}

test('asks for one condition, retries schema and engine diagnostics, and independently explains the resulting WFX', async () => {
  const provider = gateway('{"expression":9}', '{"expression":"undefined_field == true","explanation":"Unsupported"}',
    '{"expression":"country == \'TR\'","explanation":"Model claim is not used."}')
  const before = structuredClone(schema)
  await expect(proposeBuilderRule(provider, registries, scope, input)).resolves.toEqual({
    rev: 8, expression: "country == 'TR'", explanation: '“Ülke” "TR" değerine eşit.',
  })
  expect(schema).toEqual(before)
  expect(provider.chat).toHaveBeenCalledTimes(3)
  expect(provider.chat.mock.calls[0]?.[0]).toEqual({ ...scope, prompt: { id: 'builder.rule', version: 2 } })
  const first = provider.chat.mock.calls[0]?.[1]
  expect(first).toMatchObject({ feature: 'builder.rule', responseFormat: { type: 'json_schema' } })
  expect(first?.messages[0]?.content).toEqual(expect.stringContaining('`amount < 10 or amount > 30`'))
  expect(first?.messages[0]?.content).toEqual(expect.stringContaining('`confirmed == false`'))
  expect(first?.messages[1]?.content).toContain('"key":"country"')
  expect(provider.chat.mock.calls[1]?.[1].messages.at(-1)?.content).toEqual(expect.stringContaining('expression'))
  expect(provider.chat.mock.calls[2]?.[1].messages.at(-1)?.content).toEqual(expect.stringContaining('expr.unknown_ref'))
})

test('stops after three invalid proposals and does not accept an unrelated valid formula', async () => {
  const provider = gateway('malformed provider output', '{"expression":"detail == \'x\'","explanation":"Circular"}',
    '{"expression":"length(country) > 2","explanation":"Unsupported"}')
  await expect(proposeBuilderRule(provider, registries, scope, input)).rejects.toMatchObject({ code: 'ai.proposal_invalid' })
  expect(provider.chat).toHaveBeenCalledTimes(3)
  expect(provider.chat.mock.calls[1]?.[1].messages.at(-1)?.content).toEqual(expect.stringContaining('JSON'))
  expect(provider.chat.mock.calls[2]?.[1].messages.at(-1)?.content).toEqual(expect.stringMatching(/expr\.(cycle|self_ref)/u))
})

test('rejects unknown targets before consulting the provider', async () => {
  const provider = gateway()
  await expect(proposeBuilderRule(provider, registries, scope, { ...input, request: { ...request, nodeId: 'nd_missing' } }))
    .rejects.toMatchObject({ code: 'validation.failed' })
  expect(provider.chat).not.toHaveBeenCalled()
})

test('accepts and explains scalar choice membership without modifying the model expression', async () => {
  const expression = 'country in ["DE", "TR", "FR"]'
  const provider = gateway(JSON.stringify({ expression, explanation: 'Recorded provider promise' }))
  await expect(proposeBuilderRule(provider, registries, scope, input)).resolves.toEqual({
    rev: 8, expression, explanation: '“Ülke” "DE", "TR", "FR" değerlerinden biri.',
  })
  expect(provider.chat).toHaveBeenCalledTimes(1)
})

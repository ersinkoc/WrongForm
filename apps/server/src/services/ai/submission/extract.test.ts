import { v } from '@oxog/vld'
import type { FormSchema, Node } from '@wrongform/builder-core'
import { createRegistryCatalog, emptySchema } from '@wrongform/kernel'
import type { AiChatRequest, AiChunk } from '@wrongform/kernel'
import { expect, test, vi } from 'vitest'
import type { DigitizePageImage } from '../digitize/extract-pages.js'
import type { AiGatewayScope } from '../gateway.js'
import { extractSubmissionDocument } from './extract.js'

const scope = { tenantId: 'fixture', requestId: 'extract-cases' }
const enabled = new Set(['sample'])
const registries = createRegistryCatalog(() => enabled)
const definition = { kind: 'field', version: 1, propsSchema: v.strictObject({}) }
const file = { ...definition, name: 'file', exprType: 'file' }
const text = { ...definition, name: 'text', exprType: 'string', valueSchema: () => v.string().min(1) }
const amount = { ...definition, name: 'amount', exprType: 'number', valueSchema: () => v.number().min(0) }
for (const field of [file, text, amount]) registries.fields.registerForReload('sample', field)
const fields: Node[] = [['source', 'file'], ['company', 'text'], ['total', 'amount'], ['extra', 'text']].map(([key, type], index) => ({
  id: `nd_${index + 1}`, kind: 'field', type: `sample/${type}`, typeVersion: 1, props: {}, layout: { span: 12 }, key: key!,
}))
const initial = emptySchema('en')
const schema: FormSchema = { ...initial, pages: [{ id: 'pg_F', children: fields.map(node => node.id) }],
  nodes: Object.fromEntries(fields.map(node => [node.id, node])), settings: { ...initial.settings, ai: {
    extract: [{ name: 'invoice', sourceFileKey: 'source', targets: [{ key: 'company' }, { key: 'total', instruction: 'Before tax' }],
      autoApply: false, autoRun: false }],
  } },
}
const image = (byte: number): DigitizePageImage => ({ type: 'image', mime: 'image/png', data: new Uint8Array([byte]) })
const input = { schema, enabled, locale: 'en', name: 'invoice', sourceFileKey: 'source', pages: [image(1), image(2)] }

function gateway(...outputs: readonly string[]) {
  const replies = [...outputs]
  return { chat: vi.fn<(scope: AiGatewayScope, input: AiChatRequest) => AsyncIterable<AiChunk>>(async function* () {
    yield { type: 'text', delta: replies.shift() ?? '' }
    yield { type: 'done' }
  }) }
}

test('validates target values against the active plan and keeps only matching page evidence', async () => {
  const same = '{"fields":[{"key":"company","value":"Acme"},{"key":"total","value":52}]}'
  const provider = gateway(same, '{"fields":[{"key":"company","value":"Acme"},{"key":"total","value":99}]}', same)
  await expect(extractSubmissionDocument(provider, registries, scope, { ...input, pages: [...input.pages, image(3)] })).resolves
    .toEqual({ kind: 'extract', data: { name: 'invoice', values: { company: 'Acme' } } })
  expect(provider.chat).toHaveBeenCalledTimes(3)
  for (const [index, [call, request]] of provider.chat.mock.calls.entries()) {
    expect(call.requireResponsePrivacy).toBe(true)
    expect(call.prompt).toEqual({ id: 'submission.extract', version: 1 })
    expect(request.responseData).toEqual({ values: {}, sensitive: [] })
    expect(request.messages.at(-1)?.content).toEqual([expect.objectContaining({ text: expect.stringContaining('Before tax') }), image(index + 1)])
  }
})

test('rejects unknown, repeated and wrong-type output targets', async () => {
  for (const result of ['{"fields":[{"key":"extra","value":"Other field"}]}',
    '{"fields":[{"key":"total","value":"52"}]}', '{"fields":[{"key":"total","value":-52}]}',
    '{"fields":[{"key":"total","value":null},{"key":"total","value":52}]}']) {
    await expect(extractSubmissionDocument(gateway(result), registries, scope, { ...input, pages: [image(1)] }))
      .rejects.toMatchObject({ code: 'ai.proposal_invalid' })
  }
})

test('rejects missing evidence and unrelated sources before calling the gateway', async () => {
  const provider = gateway('')
  for (const request of [{ ...input, pages: [] }, { ...input, sourceFileKey: 'extra' }, { ...input, enabled: new Set<string>() }]) {
    await expect(extractSubmissionDocument(provider, registries, scope, request)).rejects.toMatchObject({ code: 'validation.ai_request' })
  }
  expect(provider.chat).not.toHaveBeenCalled()
})

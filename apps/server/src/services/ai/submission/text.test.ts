import { v } from '@oxog/vld'
import type { FormSchema, Node } from '@wrongform/builder-core'
import { createRegistryCatalog, emptySchema } from '@wrongform/kernel'
import type { AiChatRequest, AiChunk } from '@wrongform/kernel'
import { expect, test, vi } from 'vitest'
import type { AiGatewayScope } from '../gateway.js'
import { analyzeSubmissionText } from './text.js'

const scope = { tenantId: 'fixture', requestId: 'text-analysis' }
const enabled = new Set(['sample'])
const registries = createRegistryCatalog(() => enabled)
const definition = { kind: 'field', version: 1, propsSchema: v.strictObject({}), exprType: 'string' }
registries.fields.registerForReload('sample', { ...definition, name: 'text' })
const emailDefinition = { ...definition, name: 'email', pii: true }
registries.fields.registerForReload('sample', emailDefinition)
const keys = ['message', 'notes', 'email', 'unselected', 'blank']
const fields: Node[] = keys.map((key, index) => ({
  id: `nd_${index + 1}`, kind: 'field', type: key === 'email' ? 'sample/email' : 'sample/text', typeVersion: 1,
  props: {}, layout: { span: 12 }, key, ...(key === 'notes' && { sensitive: true }),
}))
const initial = emptySchema('tr')
const schema: FormSchema = {
  ...initial, pages: [{ id: 'pg_F', children: fields.map(node => node.id) }],
  nodes: Object.fromEntries(fields.map(node => [node.id, node])),
  settings: { ...initial.settings, ai: {
    summarize: { sources: ['message', 'notes', 'email', 'blank'], autoRun: false, maxWords: 3 },
    classify: { sources: ['message'], autoRun: false, applyAsTag: false, labels: [{ key: 'billing', description: 'Billing questions' }] },
  } },
}
const input = { schema, enabled, locale: 'tr', values: {
  message: 'A billing question', notes: 'sensitive marker', email: 'mail@example.test', unselected: 'excluded marker', blank: '  ',
} }

function gateway(output: string, done = true) {
  return { chat: vi.fn<(scope: AiGatewayScope, input: AiChatRequest) => AsyncIterable<AiChunk>>(async function* () {
    yield { type: 'text', delta: output.slice(0, 10) }
    yield { type: 'text', delta: output.slice(10) }
    if (done) yield { type: 'done' }
  }) }
}

test('shares configured text only through the protected response-data payload', async () => {
  const provider = gateway('{"summary":"Fatura sorusu var."}')
  await expect(analyzeSubmissionText(provider, registries, scope, { ...input, kind: 'summary' })).resolves
    .toEqual({ kind: 'summary', data: { summary: 'Fatura sorusu var.' } })
  expect(provider.chat).toHaveBeenCalledOnce()
  const [context, request] = provider.chat.mock.calls[0] ?? expect.unreachable()
  expect(context.requireResponsePrivacy).toBe(true)
  expect(context.prompt).toEqual({ id: 'submission.summarize', version: 1 })
  expect(request).toMatchObject({ feature: 'submission.summarize', responseFormat: { type: 'json_schema' }, responseData: {
    values: { message: 'A billing question', notes: 'sensitive marker', email: 'mail@example.test' }, sensitive: [['notes'], ['email']],
  } })
  const { responseData, ...providerMetadata } = request
  expect(responseData?.values).not.toHaveProperty('unselected')
  expect(responseData?.values).not.toHaveProperty('blank')
  for (const raw of Object.values(input.values).filter(text => text.trim())) {
    expect(JSON.stringify(providerMetadata)).not.toContain(raw)
  }
})

test('accepts one configured classification and rejects extra output fields', async () => {
  await expect(analyzeSubmissionText(gateway('{"key":"billing","confidence":0.72}'), registries, scope,
    { ...input, kind: 'classification' })).resolves.toEqual({ kind: 'classification', data: { key: 'billing', confidence: 0.72 } })
  for (const response of ['{"key":"other","confidence":0.72}', '{"key":"billing","confidence":1.1}',
    '{"key":"billing","confidence":0.7,"reason":"Unexpected"}']) {
    await expect(analyzeSubmissionText(gateway(response), registries, scope, { ...input, kind: 'classification' }))
      .rejects.toMatchObject({ code: 'ai.proposal_invalid' })
  }
})

test('rejects invalid completion, overlong output and unresolved input before storage', async () => {
  const summary = { ...input, kind: 'summary' } as const
  for (const response of ['{}', '{"summary":"A four word summary"}', JSON.stringify({ summary: 'x'.repeat(16_384) })]) {
    await expect(analyzeSubmissionText(gateway(response), registries, scope, summary)).rejects.toMatchObject({ code: 'ai.proposal_invalid' })
  }
  await expect(analyzeSubmissionText(gateway('{"summary":"Fatura."}', false), registries, scope, summary))
    .rejects.toMatchObject({ code: 'ai.provider_failed' })
  const inactive = gateway('')
  for (const request of [{ ...summary, enabled: new Set<string>() }, { ...summary, values: { message: { secret: 'private' } } },
    { ...summary, values: { message: 'é'.repeat(16_384) } }]) {
    await expect(analyzeSubmissionText(inactive, registries, scope, request)).rejects.toMatchObject({ code: 'validation.ai_request' })
  }
  expect(inactive.chat).not.toHaveBeenCalled()
})

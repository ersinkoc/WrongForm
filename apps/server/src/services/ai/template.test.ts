import { v } from '@oxog/vld'
import { emptySchema } from '@wrongform/kernel'
import type { AiChatRequest, AiChunk } from '@wrongform/kernel'
import { expect, test } from 'vitest'
import { proposePdfTemplate } from './template.js'

const blockSchema = v.strictObject({ type: v.enum(['text', 'image']), asset: v.string().exactOptional() })
const schema = v.strictObject({ paper: v.literal('A4'), body: v.array(blockSchema) })
const layout = {
  definitionSchema: schema,
  plan(definition: unknown) {
    return { publishedFileIds: schema.parse(definition).body.flatMap(block => block.asset === undefined ? [] : [block.asset]),
      tenantLogo: false, verification: false }
  },
}
const scope = { tenantId: 'fixture', requestId: 'request' }
const input = { schema: emptySchema('tr'), title: 'Talep formu', instruction: 'Sade bir A4 şablonu oluştur.', locale: 'tr', layout }
function gateway(results: readonly unknown[]) {
  const requests: { request: AiChatRequest; prompt: unknown }[] = []
  return {
    requests,
    async *chat(attempt: { prompt?: unknown }, request: AiChatRequest): AsyncIterable<AiChunk> {
      const result = results[requests.length]
      requests.push({ prompt: attempt.prompt, request })
      yield { type: 'text', delta: JSON.stringify(result) }
      yield { type: 'done' }
    },
  }
}

test('retries invalid structure and an unapproved image before accepting the registered layout', async () => {
  const valid = { paper: 'A4', body: [{ type: 'text' }] }
  const provider = gateway([{ paper: 'legal' }, { paper: 'A4', body: [{ type: 'image', asset: 'file_unapproved' }] }, valid])
  expect(await proposePdfTemplate(provider, scope, input)).toEqual(valid)
  expect(provider.requests.map(({ prompt }) => prompt)).toEqual(Array.from({ length: 3 }, () => ({ id: 'template.generate', version: 1 })))
  expect(provider.requests[0]?.request.responseFormat).toMatchObject({ type: 'json_schema', schema: { properties: {
    paper: { const: 'A4' }, body: { type: 'array' },
  } } })
  expect(provider.requests[1]?.request.messages.at(-1)?.content).toContain('Correct the previous template.')
  expect(provider.requests[2]?.request.messages.at(-1)?.content).toContain('Do not introduce a file reference')
})

test('rejects three empty bodies and stops before contacting an aborted provider', async () => {
  const provider = gateway(Array.from({ length: 3 }, () => ({ paper: 'A4', body: [] })))
  await expect(proposePdfTemplate(provider, scope, input)).rejects.toMatchObject({ code: 'ai.proposal_invalid' })
  expect(provider.requests).toHaveLength(3)
  const controller = new AbortController()
  controller.abort()
  await expect(proposePdfTemplate(provider, scope, { ...input, signal: controller.signal })).rejects.toMatchObject({ name: 'AbortError' })
  expect(provider.requests).toHaveLength(3)
})

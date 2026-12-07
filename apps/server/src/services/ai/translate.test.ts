import { expect, test } from 'vitest'
import type { TranslationSource } from '@wrongform/builder-core/ai'
import type { AiChatRequest, AiChunk } from '@wrongform/kernel'
import { translateBuilderTexts } from './translate.js'

type Input = { rows: { id: number; source: string; feedback?: string }[]; glossary: { source: string; target: string }[] }
const scope = { tenantId: 'tenant', requestId: 'request' }
const terms = [
  { source: 'Request', target: 'Talep', locale: 'tr' },
  { source: 'Unrelated', target: 'Alakasız', locale: 'tr' },
  { source: 'Request', target: 'Demande', locale: 'fr' },
]
const sources = (...texts: string[]): TranslationSource[] => texts.map((source, index) => ({
  source, id: `field-${index}`, path: ['nodes', `nd_${index}`, 'label'], translations: {},
}))
const languages = { sourceLocale: 'en', targetLocale: 'tr' }
function recorder(complete: (input: Input, attempt: number) => unknown) {
  const requests: { request: AiChatRequest; input: Input; prompt: unknown }[] = []
  return {
    requests,
    async *chat(attemptScope: { prompt?: unknown }, request: AiChatRequest): AsyncGenerator<AiChunk> {
      const input = JSON.parse(String(request.messages[1]?.content)) as Input
      requests.push({ request, input, prompt: attemptScope.prompt })
      const json = JSON.stringify(complete(input, requests.length))
      yield { type: 'text', delta: json.slice(0, 9) }
      yield { type: 'text', delta: json.slice(9) }
      yield { type: 'done' }
    },
  }
}

test('batches at most twenty model rows and returns them in form order', async () => {
  const gateway = recorder(input => ({ rows: input.rows.toReversed().map(({ id }) => ({ id, text: `Çeviri ${id}` })) }))
  const entries = sources(...Array.from({ length: 101 }, (_, index) => `Text ${index}`))
  const result = await translateBuilderTexts(gateway, scope, { ...languages, entries })
  expect(gateway.requests.map(({ input }) => input.rows.length)).toEqual([20, 20, 20, 20, 20, 1])
  expect(result).toHaveLength(101)
  expect(result[0]).toEqual({ id: 'field-0', text: 'Çeviri 0' })
  expect(result.at(-1)).toEqual({ id: 'field-100', text: 'Çeviri 100' })
  expect(gateway.requests.every(({ request, prompt }) => request.feature === 'builder.translate' &&
    request.responseFormat?.type === 'json_schema' && request.tools === undefined &&
    JSON.stringify(prompt) === JSON.stringify({ id: 'builder.translate', version: 1 }))).toBe(true)
})

test('retries only omitted, ambiguous or invalid rows and protects tokens and applicable glossary terms', async () => {
  const gateway = recorder((input, attempt) => attempt === 1 ? { rows: [
    { id: 0, text: 'Başlangıç' },
    { id: 1, text: 'Talep {{ other }}' },
    { id: 2, text: '[Okuyun](#elsewhere)' },
    { id: 3, text: 'İleti' },
    { id: 4, text: 'Bir' }, { id: 4, text: 'İki' },
    { id: 43, text: 'Unknown row' },
  ] } : { rows: input.rows.map(({ id }) => ({ id, text: [
    '', 'Talep {{ number }}', '[Okuyun](#start)', 'Talep', 'Çift', 'Son',
  ][id] })) })
  const entries = sources('Intro', 'Request {{ number }}', '[Read](#start)', 'Request', 'Twice', 'Last')
  const result = await translateBuilderTexts(gateway, scope, { ...languages, entries, glossary: terms })
  expect(gateway.requests.map(({ input }) => input.rows.map(row => row.id))).toEqual([[0, 1, 2, 3, 4, 5], [1, 2, 3, 4, 5]])
  expect(gateway.requests[1]?.input.rows.map(row => row.feedback)).toEqual([
    'translation.interpolations_changed', 'translation.link_targets_changed', 'translation.glossary_changed',
    'translation.duplicate', 'translation.missing',
  ])
  expect(gateway.requests[0]?.input.glossary).toEqual([{ source: 'Request', target: 'Talep' }])
  expect(result.map(row => row.text)).toEqual(['Başlangıç', 'Talep {{ number }}', '[Okuyun](#start)', 'Talep', 'Çift', 'Son'])
})

test('limits input size and stops without a partial proposal on the third failed attempt', async () => {
  const gateway = recorder(input => ({ rows: input.rows.map(({ id }) => ({ id, text: 'Metin' })) }))
  const large = Array.from({ length: 9 }, () => 'Ö'.repeat(2_000))
  await translateBuilderTexts(gateway, scope, { ...languages, entries: sources(...large) })
  expect(gateway.requests.length).toBeGreaterThan(1)
  expect(gateway.requests.every(({ request }) => Buffer.byteLength(String(request.messages[1]?.content)) <= 16_384)).toBe(true)
  const failed = recorder(() => ({ rows: [] }))
  await expect(translateBuilderTexts(failed, scope, { ...languages, entries: sources('No match') }))
    .rejects.toMatchObject({ code: 'ai.proposal_invalid' })
  expect(failed.requests).toHaveLength(3)
  const abort = new AbortController()
  abort.abort()
  await expect(translateBuilderTexts(failed, scope, { ...languages, entries: sources('Cancelled'), signal: abort.signal }))
    .rejects.toMatchObject({ name: 'AbortError' })
  expect(failed.requests).toHaveLength(3)
})

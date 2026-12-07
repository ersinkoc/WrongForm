import type { AiChatRequest, AiChunk } from '@wrongform/kernel'
import { expect, test } from 'vitest'
import type { AiGatewayScope } from '../gateway.js'
import { extractDigitizePages } from './extract-pages.js'
import type { DigitizePageImage } from './extract-pages.js'

const scope = { tenantId: 'fixture', requestId: 'fixture-request' }
const page = (marker: number): DigitizePageImage => ({ type: 'image', mime: 'image/png', data: new Uint8Array([marker]) })

function provider(outputs: readonly unknown[]) {
  const calls: { scope: AiGatewayScope; request: AiChatRequest }[] = []
  return {
    calls,
    async *chat(chatScope: AiGatewayScope, request: AiChatRequest): AsyncIterable<AiChunk> {
      const current = outputs[calls.length]
      calls.push({ scope: chatScope, request })
      yield { type: 'text', delta: JSON.stringify(current) }
      yield { type: 'done' }
    },
  }
}

test('retries only the invalid page and reports the accepted pages in order', async () => {
  const first = { title: 'First form', sections: [{ items: [{ label: 'Contact', inferredType: 'text' }] }] }
  const second = { title: 'Appendix', sections: [] }
  const ollama = provider([{ sections: [{ items: [{ label: 'Invalid', inferredType: 'made-up' }] }] }, first, second])
  const progress: unknown[] = []
  expect(await extractDigitizePages(ollama, scope, [page(1), page(2)], { onPage: value => { progress.push(value) } })).toEqual([first, second])
  expect(progress).toEqual([{ page: 1, total: 2 }, { page: 2, total: 2 }])
  const calls = ollama.calls.map(({ request }) => request.messages[1]?.content)
  expect(calls.map(content => Array.isArray(content) ? content[1] : undefined)).toEqual([page(1), page(1), page(2)])
  expect(calls[1]).toMatchObject([{ type: 'text', text: expect.stringContaining('Extract page 1 of 2.') }, page(1)])
  expect(calls[2]).toMatchObject([{ type: 'text', text: 'Extract page 2 of 2.' }, page(2)])
  expect(ollama.calls[0]).toMatchObject({
    scope: { prompt: { id: 'digitize.page', version: 1 } }, request: { feature: 'digitize', responseFormat: { type: 'json_schema' } },
  })
})

test('stops after invalid or oversized results and never calls the provider for a pre-aborted job', async () => {
  const oversized = { title: 'X'.repeat(65_536), sections: [] }
  const ollama = provider([oversized, { sections: false }, { sections: [] }])
  await expect(extractDigitizePages(ollama, scope, [page(1), page(2)])).rejects.toMatchObject({ code: 'ai.proposal_invalid' })
  expect(ollama.calls).toHaveLength(2)
  await expect(extractDigitizePages(ollama, scope, [page(1)], { signal: AbortSignal.abort() })).rejects.toMatchObject({ name: 'AbortError' })
  await expect(extractDigitizePages(ollama, scope, [])).rejects.toMatchObject({ code: 'validation.ai_request' })
  expect(ollama.calls).toHaveLength(2)
})

test('does not send further pages after progress handling aborts the request', async () => {
  const ollama = provider([{ sections: [] }, { sections: [] }])
  const controller = new AbortController()
  await expect(extractDigitizePages(ollama, scope, [page(1), page(2)], {
    signal: controller.signal, onPage: () => controller.abort(),
  })).rejects.toMatchObject({ name: 'AbortError' })
  expect(ollama.calls).toHaveLength(1)
})

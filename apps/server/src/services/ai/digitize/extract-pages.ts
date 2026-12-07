import { toRetryMessage, v } from '@oxog/vld'
import { WfError } from '@wrongform/kernel'
import type { AiChatRequest, AiChunk } from '@wrongform/kernel'
import type { AiGatewayScope } from '../gateway.js'
import { loadPrompt } from '../versioned-prompt.js'
import { pageExtractionSchema } from './page-extraction.js'
import type { PageExtraction } from './page-extraction.js'

type Gateway = { chat(scope: AiGatewayScope, input: AiChatRequest): AsyncIterable<AiChunk> }
type PageImage = Extract<Extract<AiChatRequest['messages'][number], { role: 'user' | 'system' }>['content'], readonly unknown[]>[number]
export type DigitizePageImage = Extract<PageImage, { type: 'image' }>
const maxPageBytes = 8 * 1024 * 1024
const maxOutputBytes = 65_536
const maxPages = 20
const json = v.record(v.string(), v.json())

async function readPage(stream: AsyncIterable<AiChunk>) {
  const text: string[] = []
  let bytes = 0
  for await (const chunk of stream) {
    if (chunk.type === 'text') {
      bytes += Buffer.byteLength(chunk.delta)
      if (bytes > maxOutputBytes) return { error: 'Keep the extracted form structure below 64 KiB.' } as const
      text.push(chunk.delta)
    } else if (chunk.type === 'toolCall') {
      return { error: 'Return the page structure without tool calls.' } as const
    } else if (chunk.type === 'done') {
      try {
        const parsed = pageExtractionSchema.safeParse(JSON.parse(text.join('')))
        return parsed.success ? { page: parsed.data } as const : { error: toRetryMessage(parsed).slice(0, 500) } as const
      } catch {
        return { error: 'Return one valid JSON object describing the visible form page.' } as const
      }
    }
  }
  throw new WfError('ai.provider_failed', 'The AI provider did not finish its page extraction')
}

export async function extractDigitizePages(gateway: Gateway, scope: AiGatewayScope, images: readonly DigitizePageImage[],
  options: { readonly signal?: AbortSignal; readonly onPage?: (progress: { readonly page: number; readonly total: number }) => void } = {}) {
  const { signal, onPage } = options
  if (images.length < 1 || images.length > maxPages || images.some(image => image.data.byteLength === 0 || image.data.byteLength > maxPageBytes)) {
    throw new WfError('validation.ai_request', 'Provide up to 20 prepared pages, each no larger than 8 MiB')
  }
  signal?.throwIfAborted()
  const prompt = await loadPrompt(new URL('../prompts/digitize/1.md', import.meta.url), 'digitize', 1)
  const promptScope = { ...scope, prompt: { id: 'digitize.page', version: prompt.version } }
  const format = { type: 'json_schema' as const, schema: json.parse(pageExtractionSchema.toJSONSchema()) }
  const pages: PageExtraction[] = []
  for (const [index, image] of images.entries()) {
    const page = index + 1
    let feedback = ''
    for (let attempt = 0; attempt < 2; attempt++) {
      signal?.throwIfAborted()
      const request: AiChatRequest = {
        feature: 'digitize', stream: false, maxOutputTokens: 4_096, responseFormat: format,
        messages: [{ role: 'system', content: prompt.text }, { role: 'user', content: [
          { type: 'text', text: `Extract page ${page} of ${images.length}.${feedback ? ' ' + feedback : ''}` }, image,
        ] }], ...(signal && { signal }),
      }
      const result = await readPage(gateway.chat(promptScope, request))
      signal?.throwIfAborted()
      if ('page' in result) {
        pages.push(result.page)
        onPage?.({ page, total: images.length })
        break
      }
      feedback = result.error
    }
    if (pages.length !== page) throw new WfError('ai.proposal_invalid', 'The AI provider did not return valid form page structure')
  }
  signal?.throwIfAborted()
  return pages
}

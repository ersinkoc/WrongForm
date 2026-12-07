import { toRetryMessage, v } from '@oxog/vld'
import { WfError } from '@wrongform/kernel'
import type { AiChatRequest, AiChunk } from '@wrongform/kernel'
import type { AiGatewayScope } from '../gateway.js'
import { loadFeaturePrompt } from '../versioned-prompt.js'
import { textPageReply, toPageExtraction, visualPageReply } from './visual-reply.js'
import type { PageExtraction } from './page-extraction.js'

type Gateway = { chat(scope: AiGatewayScope, input: AiChatRequest): AsyncIterable<AiChunk> }
type PageImage = Extract<Extract<AiChatRequest['messages'][number], { role: 'user' | 'system' }>['content'], readonly unknown[]>[number]
export type DigitizePageImage = Extract<PageImage, { type: 'image' }>
const maxPageBytes = 8 * 1024 * 1024
const maxOutputBytes = 65_536
const maxPages = 20
const json = v.record(v.string(), v.json())

async function readPage(stream: AsyncIterable<AiChunk>, reply: typeof visualPageReply | typeof textPageReply) {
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
        const parsed = reply.safeParse(JSON.parse(text.join('')))
        return parsed.success ? { page: toPageExtraction(parsed.data) } as const : { error: toRetryMessage(parsed).slice(0, 500) } as const
      } catch {
        return { error: 'Return one valid JSON object describing the visible form page.' } as const
      }
    }
  }
  throw new WfError('ai.provider_failed', 'The AI provider did not finish its page extraction')
}

type Options = {
  readonly signal?: AbortSignal
  readonly onPage?: (progress: { readonly page: number; readonly total: number }) => void | Promise<void>
}
type PreparedPages = { readonly kind: 'visual'; readonly pages: readonly DigitizePageImage[] }
  | { readonly kind: 'text'; readonly pages: readonly string[] }

async function runExtraction(gateway: Gateway, scope: AiGatewayScope, source: PreparedPages, { signal, onPage }: Options) {
  signal?.throwIfAborted()
  const visual = source.kind === 'visual'
  const prompt = await loadFeaturePrompt('digitize', visual ? 2 : 3)
  const promptScope = { ...scope, prompt: { id: visual ? 'digitize.page' : 'digitize.text', version: prompt.version } }
  const reply = visual ? visualPageReply : textPageReply
  const format = { type: 'json_schema' as const, schema: json.parse(reply.toJSONSchema()) }
  const pages: PageExtraction[] = []
  const total = source.pages.length
  for (const [index, input] of source.pages.entries()) {
    const page = index + 1
    let feedback = ''
    for (let attempt = 0; attempt < 2; attempt++) {
      signal?.throwIfAborted()
      const retry = feedback ? ' ' + feedback : ''
      const content = typeof input === 'string'
        ? `Read text section ${page} of ${total}.${retry}\n${JSON.stringify({ documentText: input })}`
        : [{ type: 'text' as const, text: `Extract page ${page} of ${total}.${retry}` }, input]
      const request: AiChatRequest = {
        feature: 'digitize', stream: false, maxOutputTokens: 4_096, responseFormat: format,
        messages: [{ role: 'system', content: prompt.text }, { role: 'user', content }], ...(signal && { signal }),
      }
      const result = await readPage(gateway.chat(promptScope, request), reply)
      signal?.throwIfAborted()
      if ('page' in result) {
        pages.push(result.page)
        await onPage?.({ page, total })
        break
      }
      feedback = result.error
    }
    if (pages.length !== page) throw new WfError('ai.proposal_invalid', 'The AI provider did not return valid form page structure')
  }
  signal?.throwIfAborted()
  return pages
}

export async function extractDigitizePages(gateway: Gateway, scope: AiGatewayScope, images: readonly DigitizePageImage[], options: Options = {}) {
  if (images.length < 1 || images.length > maxPages || images.some(image => image.data.byteLength === 0 || image.data.byteLength > maxPageBytes)) {
    throw new WfError('validation.ai_request', 'Provide up to 20 prepared pages, each no larger than 8 MiB')
  }
  return runExtraction(gateway, scope, { kind: 'visual', pages: images }, options)
}

const maxTextSectionBytes = 8 * 1024

function groupTextSections(lines: readonly string[]) {
  const sections: string[] = []
  let current = ''
  let bytes = 0
  const flush = () => {
    if (current) sections.push(current)
    current = ''
    bytes = 0
  }
  for (const line of lines) {
    const size = Buffer.byteLength(line)
    if (bytes && bytes + size + 1 > maxTextSectionBytes) flush()
    if (size <= maxTextSectionBytes) {
      current += current ? '\n' + line : line
      bytes += size + (bytes ? 1 : 0)
    } else {
      for (const char of line) {
        const length = Buffer.byteLength(char)
        if (bytes + length > maxTextSectionBytes) flush()
        current += char
        bytes += length
      }
    }
  }
  flush()
  return sections
}

export async function extractDigitizeDocumentText(gateway: Gateway, scope: AiGatewayScope, lines: readonly string[], options: Options = {}) {
  options.signal?.throwIfAborted()
  const pages = groupTextSections(lines)
  if (pages.length < 1 || pages.length > maxPages) throw new WfError('validation.ai_request', 'Provide up to 20 prepared text sections')
  return runExtraction(gateway, scope, { kind: 'text', pages }, options)
}

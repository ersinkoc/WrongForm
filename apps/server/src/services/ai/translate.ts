import { v } from '@oxog/vld'
import { translationTextIssues } from '@wrongform/builder-core/ai'
import type { TranslationSource } from '@wrongform/builder-core/ai'
import { WfError } from '@wrongform/kernel'
import type { AiChatRequest, AiChunk } from '@wrongform/kernel'
import type { AiGatewayScope } from './gateway.js'
import { loadPrompt } from './versioned-prompt.js'

type Gateway = { chat(scope: AiGatewayScope, input: AiChatRequest): AsyncIterable<AiChunk> }
interface GlossaryEntry {
  readonly source: string
  readonly target: string
  readonly locale: string
}
interface TranslationInput {
  readonly sourceLocale: string
  readonly targetLocale: string
  readonly entries: readonly TranslationSource[]
  readonly glossary?: readonly GlossaryEntry[]
  readonly signal?: AbortSignal
}
interface PendingText {
  readonly id: number
  readonly source: string
  readonly terms: readonly GlossaryEntry[]
  readonly feedback?: string
}

export const maxTranslationModelRows = 20
const maxInputBytes = 16_384
const maxFeedbackBytesPerRow = 50
const maxResponseBytes = 65_536
const rowSchema = v.strictObject({ id: v.number().int().min(0), text: v.string().min(1).max(16_384) })
const outputSchema = v.strictObject({ rows: v.array(rowSchema).max(maxTranslationModelRows) })
const responseEnvelope = v.strictObject({ rows: v.array(v.unknown()).max(2 * maxTranslationModelRows) })
const jsonSchema = v.record(v.string(), v.json())

function containsTerm(text: string, term: string): boolean {
  const literal = term.normalize().replace(/[.*+?^${}()|[\]\\]/gu, '\\$&')
  const pattern = new RegExp(`(?<![\\p{L}\\p{M}\\p{N}_])${literal}(?![\\p{L}\\p{M}\\p{N}_])`, 'u')
  return pattern.test(text.normalize())
}

function requestContent(group: readonly PendingText[], { sourceLocale, targetLocale }: TranslationInput): string {
  const terms = new Set(group.flatMap(row => row.terms))
  return JSON.stringify({ sourceLocale, targetLocale,
    rows: group.map(({ id, source, feedback }) => ({ id, source, ...(feedback && { feedback }) })),
    glossary: [...terms].map(({ source, target }) => ({ source, target })),
  })
}

function fits(group: readonly PendingText[], input: TranslationInput): boolean {
  const requestBytes = Buffer.byteLength(requestContent(group, input))
  return requestBytes + group.length * maxFeedbackBytesPerRow <= maxInputBytes
}

function batches(input: TranslationInput): PendingText[][] {
  const glossary = input.glossary?.filter(entry => entry.locale === input.targetLocale && entry.source.trim() && entry.target.trim()) ?? []
  const groups: PendingText[][] = []
  let current: PendingText[] = []
  for (const [id, { source }] of input.entries.entries()) {
    const row = { id, source, terms: glossary.filter(entry => containsTerm(source, entry.source)) }
    const proposed = [...current, row]
    // Leave room for typed feedback when a row needs a second attempt.
    if (proposed.length <= maxTranslationModelRows && fits(proposed, input)) {
      current = proposed
      continue
    }
    if (current.length) groups.push(current)
    if (!fits([row], input)) {
      throw new WfError('validation.ai_request', 'A form text exceeds the translation request limit')
    }
    current = [row]
  }
  if (current.length) groups.push(current)
  return groups
}

async function readRows(stream: AsyncIterable<AiChunk>) {
  let response = ''
  let bytes = 0
  for await (const chunk of stream) {
    if (chunk.type === 'text') {
      bytes += Buffer.byteLength(chunk.delta)
      if (bytes > maxResponseBytes) return
      response += chunk.delta
    } else if (chunk.type === 'toolCall') {
      return
    } else if (chunk.type === 'done') {
      try { return responseEnvelope.safeParse(JSON.parse(response)).data?.rows }
      catch { return }
    }
  }
  throw new WfError('ai.provider_failed', 'The AI provider did not finish its translation response')
}

function indexRows(raw: readonly unknown[], requested: ReadonlySet<number>) {
  const rows = new Map<number, string>()
  const duplicates = new Set<number>()
  for (const candidate of raw) {
    const parsed = rowSchema.safeParse(candidate)
    if (!parsed.success || !requested.has(parsed.data.id)) continue
    const { id, text } = parsed.data
    if (rows.has(id)) duplicates.add(id)
    rows.set(id, text)
  }
  return { rows, duplicates }
}

function translationFeedback({ source, terms }: PendingText, text: string | undefined): string | undefined {
  if (!text?.trim()) return 'translation.missing'
  const issues = translationTextIssues(source, text)
  if (issues.length) return issues[0]
  if (terms.some(term => !containsTerm(text, term.target))) return 'translation.glossary_changed'
}

export async function translateBuilderTexts(gateway: Gateway, scope: AiGatewayScope, input: TranslationInput) {
  input.signal?.throwIfAborted()
  const groups = batches(input)
  if (!groups.length) return []
  const prompt = await loadPrompt(new URL('./prompts/builder.translate/1.md', import.meta.url), 'builder.translate', 1)
  const attemptScope = { ...scope, prompt: { id: prompt.id, version: prompt.version } }
  const responseFormat = { type: 'json_schema' as const, schema: jsonSchema.parse(outputSchema.toJSONSchema()) }
  const translations = new Map<number, string>()

  for (const group of groups) {
    let pending = group
    for (let attempt = 0; attempt < 3 && pending.length; attempt++) {
      input.signal?.throwIfAborted()
      const content = requestContent(pending, input)
      if (Buffer.byteLength(content) > maxInputBytes) throw new WfError('validation.ai_request', 'The translation request exceeds its size limit')
      const result = await readRows(gateway.chat(attemptScope, {
        feature: 'builder.translate', stream: false, responseFormat, maxOutputTokens: 4_096,
        messages: [{ role: 'system', content: prompt.text }, { role: 'user', content }],
        ...(input.signal && { signal: input.signal }),
      }))
      if (!result) {
        pending = pending.map(row => ({ ...row, feedback: 'translation.invalid_response' }))
        continue
      }
      const { rows, duplicates } = indexRows(result, new Set(pending.map(row => row.id)))
      pending = pending.flatMap(row => {
        const text = rows.get(row.id)
        const feedback = duplicates.has(row.id) ? 'translation.duplicate' : translationFeedback(row, text)
        if (feedback) return [{ ...row, feedback }]
        if (text !== undefined) translations.set(row.id, text)
        return []
      })
    }
    if (pending.length) throw new WfError('ai.proposal_invalid', 'The AI provider could not produce all requested translations')
  }

  return input.entries.map(({ id }, index) => {
    const text = translations.get(index)
    if (text === undefined) throw new WfError('ai.proposal_invalid', 'The AI provider did not return a requested translation')
    return { id, text }
  })
}

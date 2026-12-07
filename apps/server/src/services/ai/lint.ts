import { toRetryMessage, v } from '@oxog/vld'
import { describeForm, nodeIdSchema } from '@wrongform/builder-core'
import { translationTextIssues } from '@wrongform/builder-core/ai'
import type { FormSchema } from '@wrongform/builder-core'
import {
  aiFormReviewCategory, aiFormReviewField, aiFormReviewMessage, aiFormReviewSeverity, aiFormReviewText, maxAiFormReviewSuggestions,
  resolveText, WfError,
} from '@wrongform/kernel'
import type { AiChatRequest, AiChunk, AiFormReview, AiFormReviewRequest, AiFormReviewSuggestion } from '@wrongform/kernel'
import type { AiGatewayScope } from './gateway.js'
import { loadPrompt } from './versioned-prompt.js'

type Gateway = { chat(scope: AiGatewayScope, input: AiChatRequest): AsyncIterable<AiChunk> }
const suggestions = v.strictObject({ suggestions: v.array(v.strictObject({
  category: aiFormReviewCategory, severity: aiFormReviewSeverity, message: aiFormReviewMessage,
  nodeId: nodeIdSchema.exactOptional(),
  replacement: v.strictObject({ field: aiFormReviewField, text: aiFormReviewText }).exactOptional(),
})).max(maxAiFormReviewSuggestions) })
const jsonSchema = v.record(v.string(), v.json())
const outputBytes = 32_768
const contextBytes = 65_536

async function readReview(stream: AsyncIterable<AiChunk>) {
  const fragments: string[] = []
  let bytes = 0
  for await (const chunk of stream) {
    if (chunk.type === 'text') {
      bytes += Buffer.byteLength(chunk.delta)
      if (bytes > outputBytes) return { error: 'Keep the structured response under 32 KiB.' } as const
      fragments.push(chunk.delta)
    } else if (chunk.type === 'toolCall') {
      return { error: 'Return the suggestion list without tool calls.' } as const
    } else if (chunk.type === 'done') {
      try {
        const result = suggestions.safeParse(JSON.parse(fragments.join('')))
        return result.success ? { entries: result.data.suggestions } as const : { error: toRetryMessage(result).slice(0, 500) } as const
      } catch {
        return { error: 'Return one valid JSON object with a suggestions list.' } as const
      }
    }
  }
  throw new WfError('ai.provider_failed', 'The AI provider did not finish its form review')
}

function validatedSuggestions(entries: v.infer<typeof suggestions>['suggestions'], schema: FormSchema,
  locale: string): AiFormReviewSuggestion[] {
  const seen = new Set<string>()
  const rows: AiFormReviewSuggestion[] = []
  for (const { category, severity, message, nodeId, replacement } of entries) {
    const node = nodeId && Object.hasOwn(schema.nodes, nodeId) ? schema.nodes[nodeId] : undefined
    if (nodeId && !node) continue
    const key = JSON.stringify([category, message, node?.id])
    if (seen.has(key)) continue
    seen.add(key)
    const row: AiFormReviewSuggestion = { id: `review-${rows.length + 1}`, category, severity, message, ...(node && { nodeId: node.id }) }
    if (!node || !replacement) { rows.push(row); continue }
    const original = resolveText(node[replacement.field] ?? {}, locale, schema.settings.defaultLocale)
    rows.push(original === replacement.text || translationTextIssues(original, replacement.text).length > 0
      ? row : { ...row, ops: [{ kind: 'node.set', nodeId: node.id, path: [replacement.field, locale], value: replacement.text }] })
  }
  return rows
}

export async function reviewFormDraft(gateway: Gateway, scope: AiGatewayScope,
  draft: { readonly title: string; readonly schema: FormSchema }, { rev, locale }: AiFormReviewRequest, signal?: AbortSignal): Promise<AiFormReview> {
  const context = JSON.stringify({ locale, form: describeForm(draft.schema, locale, { title: draft.title }) })
  if (Buffer.byteLength(context) > contextBytes) throw new WfError('validation.ai_request', 'This form is too large for a review')
  const prompt = await loadPrompt(new URL('./prompts/builder.lint/1.md', import.meta.url), 'builder.lint', 1)
  const promptScope = { ...scope, prompt: { id: prompt.id, version: prompt.version } }
  const responseFormat = { type: 'json_schema' as const, schema: jsonSchema.parse(suggestions.toJSONSchema()) }
  const messages: AiChatRequest['messages'] = [{ role: 'system', content: prompt.text }, { role: 'user', content: context }]
  let feedback: string | undefined
  for (let attempt = 0; attempt < 2; attempt++) {
    signal?.throwIfAborted()
    const result = await readReview(gateway.chat(promptScope, {
      feature: 'builder.lint', stream: false, responseFormat, maxOutputTokens: 4_096,
      messages: feedback ? [...messages, { role: 'user', content: feedback }] : messages,
      ...(signal && { signal }),
    }))
    signal?.throwIfAborted()
    if ('entries' in result) return { rev, suggestions: validatedSuggestions(result.entries, draft.schema, locale) }
    feedback = result.error
  }
  throw new WfError('ai.proposal_invalid', 'The AI provider did not return valid form suggestions')
}

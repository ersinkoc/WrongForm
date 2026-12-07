import { v } from '@oxog/vld'
import { nodesInScope } from '@wrongform/builder-core'
import type { FormSchema } from '@wrongform/builder-core'
import { WfError } from '@wrongform/kernel'
import type { AiChatRequest, AiChunk, WrongformKernel } from '@wrongform/kernel'
import { enabledFields } from '../../builder-catalog/contributions.js'
import type { AiGatewayScope } from '../gateway.js'
import { loadFeaturePrompt } from '../versioned-prompt.js'

type Gateway = { chat(scope: AiGatewayScope, input: AiChatRequest): AsyncIterable<AiChunk> }
type Registry = WrongformKernel['registries']
type ResponseData = NonNullable<AiChatRequest['responseData']>
interface TextAnalysisInput {
  readonly schema: FormSchema
  readonly enabled: ReadonlySet<string>
  readonly values: Readonly<Record<string, unknown>>
  readonly locale: string
  readonly kind: 'summary' | 'classification'
  readonly signal?: AbortSignal
}

const inputLimit = 32_768
const outputLimit = 16_384
const jsonSchema = v.record(v.string(), v.json())
const summaryResult = v.strictObject({ summary: v.string().trim().min(1) })
const classificationResult = v.strictObject({ key: v.string().min(1), confidence: v.number().min(0).max(1) })

function invalidInput() {
  return new WfError('validation.ai_request', 'Select available form fields and a valid response analysis configuration')
}

function invalidResult() {
  return new WfError('ai.proposal_invalid', 'The AI provider returned an invalid response analysis result')
}

function responseValues(registries: Registry, input: TextAnalysisInput, sources: readonly string[], context: string): ResponseData {
  const { schema, enabled, values } = input
  const contributions = new Map(enabledFields(registries, enabled).map(definition => [definition.entry.fullName, definition]))
  const fields = new Map([...nodesInScope(schema.nodes, schema.pages.flatMap(page => page.children))]
    .flatMap(node => node.kind === 'field' ? [[node.key, node] as const] : []))
  const selected: [string, string][] = []
  const sensitive: string[][] = []
  let bytes = Buffer.byteLength(context) + 2
  for (const key of new Set(sources)) {
    const field = fields.get(key)
    const definition = field && contributions.get(field.type)
    if (!field || definition?.kind !== 'field' || definition.version !== field.typeVersion) throw invalidInput()
    const text = Object.hasOwn(values, key) ? values[key] : undefined
    if (typeof text !== 'string' || !text.trim()) continue
    if (Buffer.byteLength(text) > inputLimit) throw invalidInput()
    bytes += Buffer.byteLength(JSON.stringify(key)) + Buffer.byteLength(JSON.stringify(text)) + 2
    if (bytes > inputLimit) throw invalidInput()
    selected.push([key, text])
    const { entry } = definition
    if (field.sensitive || ('pii' in entry && entry.pii === true)) sensitive.push([key])
  }
  if (!selected.length) throw invalidInput()
  return { values: Object.fromEntries(selected), sensitive }
}

async function readResult(stream: AsyncIterable<AiChunk>): Promise<unknown> {
  const fragments: string[] = []
  let bytes = 0
  for await (const chunk of stream) {
    if (chunk.type === 'text') {
      bytes += Buffer.byteLength(chunk.delta)
      if (bytes > outputLimit) throw invalidResult()
      fragments.push(chunk.delta)
    } else if (chunk.type === 'toolCall') {
      throw invalidResult()
    } else if (chunk.type === 'done') {
      try { return JSON.parse(fragments.join('')) } catch { throw invalidResult() }
    }
  }
  throw new WfError('ai.provider_failed', 'The AI provider did not finish its response analysis')
}

function segmenter(locale: string) {
  try { return new Intl.Segmenter(locale, { granularity: 'word' }) }
  catch { return new Intl.Segmenter('en', { granularity: 'word' }) }
}

export async function analyzeSubmissionText(gateway: Gateway, registries: Registry, scope: AiGatewayScope, input: TextAnalysisInput) {
  const { schema, kind, locale, signal } = input
  signal?.throwIfAborted()
  const summary = kind === 'summary' ? schema.settings.ai?.summarize : undefined
  const classification = kind === 'classification' ? schema.settings.ai?.classify : undefined
  const setting = summary ?? classification
  if (!setting || (classification && (!classification.labels.length ||
    new Set(classification.labels.map(label => label.key)).size !== classification.labels.length))) throw invalidInput()

  const feature = kind === 'summary' ? 'submission.summarize' : 'submission.classify'
  const context = JSON.stringify({ locale, ...(summary && { maxWords: summary.maxWords }),
    ...(classification && { labels: classification.labels }) })
  const responseData = responseValues(registries, input, setting.sources, context)
  const prompt = await loadFeaturePrompt(feature, 1)
  const schemaHint = summary ? summaryResult : classificationResult
  const raw = await readResult(gateway.chat({ ...scope, prompt: { id: prompt.id, version: prompt.version } }, {
    feature, stream: false, maxOutputTokens: summary ? 4_096 : 256,
    responseFormat: { type: 'json_schema', schema: jsonSchema.parse(schemaHint.toJSONSchema()) },
    messages: [{ role: 'system', content: prompt.text }, { role: 'user', content: context }],
    responseData, ...(signal && { signal }),
  }))
  signal?.throwIfAborted()
  if (summary) {
    const result = summaryResult.safeParse(raw)
    if (!result.success) throw invalidResult()
    const words = Array.from(segmenter(locale).segment(result.data.summary)).filter(part => part.isWordLike).length
    if (!words || words > summary.maxWords) throw invalidResult()
    return { kind: 'summary' as const, data: result.data }
  }
  const result = classificationResult.safeParse(raw)
  if (!result.success || !classification?.labels.some(label => label.key === result.data.key)) throw invalidResult()
  return { kind: 'classification' as const, data: result.data }
}

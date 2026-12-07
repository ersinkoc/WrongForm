import { v } from '@oxog/vld'
import { nodesInScope } from '@wrongform/builder-core'
import type { FormSchema } from '@wrongform/builder-core'
import { dataKeySchema, resolveText, WfError } from '@wrongform/kernel'
import type { AiChatRequest, AiChunk, WrongformKernel } from '@wrongform/kernel'
import { enabledFields, engineFields } from '../../builder-catalog/contributions.js'
import type { DigitizePageImage } from '../digitize/extract-pages.js'
import type { AiGatewayScope } from '../gateway.js'
import { loadFeaturePrompt } from '../versioned-prompt.js'
import { analysisJsonSchema, invalidAnalysisResult, readAnalysisResult } from './result.js'

type Gateway = { chat(scope: AiGatewayScope, input: AiChatRequest): AsyncIterable<AiChunk> }
type Registry = WrongformKernel['registries']
interface ExtractInput {
  readonly schema: FormSchema
  readonly enabled: ReadonlySet<string>
  readonly name: string
  readonly sourceFileKey: string
  readonly locale: string
  readonly pages: readonly DigitizePageImage[]
  readonly signal?: AbortSignal
}

const maxPages = 20
const maxPageBytes = 8 * 1024 * 1024
const maxTargets = 64
const maxContextBytes = 32_768
const propsSchema = v.record(v.unknown())
const scalar = v.union([v.string(), v.number(), v.boolean()])
const reply = v.strictObject({ fields: v.array(v.strictObject({ key: dataKeySchema, value: scalar.nullable() })).max(maxTargets) })
const responseFormat = { type: 'json_schema' as const, schema: analysisJsonSchema.parse(reply.toJSONSchema()) }

function invalidInput() {
  return new WfError('validation.ai_request', 'Provide prepared pages and an active document extraction configuration')
}

function extractTargets(registries: Registry, { schema, enabled, name, sourceFileKey, locale }: ExtractInput) {
  const selected = schema.settings.ai?.extract?.filter(plan => plan.name === name)
  const plan = selected?.[0]
  if (selected?.length !== 1 || !plan || plan.sourceFileKey !== sourceFileKey ||
    !plan.targets.length || plan.targets.length > maxTargets ||
    new Set(plan.targets.map(target => target.key)).size !== plan.targets.length) throw invalidInput()
  const definitions = engineFields(enabledFields(registries, enabled))
  const fields = new Map([...nodesInScope(schema.nodes, schema.pages.flatMap(page => page.children))]
    .flatMap(node => node.kind === 'field' ? [[node.key, node] as const] : []))
  function readField(key: string) {
    const field = fields.get(key)
    const definition = field && definitions.get(field.type)
    if (!field || definition?.kind !== 'field' || definition.version !== field.typeVersion || !definition.propsSchema) throw invalidInput()
    const validated = definition.propsSchema.safeParse(field.props)
    const props = validated.success ? propsSchema.safeParse(validated.data).data : undefined
    if (!props) throw invalidInput()
    const type = typeof definition.exprType === 'function' ? definition.exprType(props) : definition.exprType
    return { field, definition, type, props }
  }
  const { type: origin } = readField(sourceFileKey)
  if (origin !== 'file' && (typeof origin !== 'object' || origin.kind !== 'list' || origin.item !== 'file')) throw invalidInput()
  return plan.targets.map(({ key, instruction }) => {
    const { field, definition, type, props } = readField(key)
    if (field.logic?.value !== undefined || !definition.valueSchema ||
      (type !== 'string' && type !== 'number' && type !== 'boolean' && type !== 'date' && type !== 'datetime')) throw invalidInput()
    const label = field.label ? resolveText(field.label, locale, schema.settings.defaultLocale) : key
    return { key, label, type, instruction, validation: definition.valueSchema(props) }
  })
}

export async function extractSubmissionDocument(gateway: Gateway, registries: Registry, scope: AiGatewayScope, input: ExtractInput) {
  const { locale, name, pages, signal } = input
  signal?.throwIfAborted()
  if (!pages.length || pages.length > maxPages || pages.some(page => !page.data.byteLength || page.data.byteLength > maxPageBytes)) throw invalidInput()
  const targets = extractTargets(registries, input)
  const validators = new Map(targets.map(({ key, validation }) => [key, validation]))
  const context = JSON.stringify({ locale, targets: targets.map(({ key, label, type, instruction }) => ({ key, label, type, instruction })) })
  if (Buffer.byteLength(context) > maxContextBytes) throw invalidInput()
  const feature = 'submission.extract'
  const prompt = await loadFeaturePrompt(feature, 1)
  const attemptScope = { ...scope, requireResponsePrivacy: true, prompt: { id: prompt.id, version: prompt.version } }
  const found = new Map<string, v.infer<typeof scalar>>()
  const conflicting = new Set<string>()
  for (const [index, page] of pages.entries()) {
    signal?.throwIfAborted()
    const raw = await readAnalysisResult(gateway.chat(attemptScope, {
      feature, responseFormat, stream: false, maxOutputTokens: 2_048,
      messages: [{ role: 'system', content: prompt.text }, { role: 'user', content: [
        { type: 'text', text: `Page ${index + 1} of ${pages.length}\n${context}` }, page,
      ] }], responseData: { values: {}, sensitive: [] }, ...(signal && { signal }),
    }))
    signal?.throwIfAborted()
    const parsed = reply.safeParse(raw)
    if (!parsed.success) throw invalidAnalysisResult()
    const seen = new Set<string>()
    for (const { key, value } of parsed.data.fields) {
      const validation = validators.get(key)
      if (!validation || seen.has(key)) throw invalidAnalysisResult()
      seen.add(key)
      if (value === null) continue
      const result = validation.safeParse(value)
      const checked = result.success ? scalar.safeParse(result.data) : undefined
      if (!checked?.success) throw invalidAnalysisResult()
      const previous = found.get(key)
      if (!conflicting.has(key)) {
        if (previous !== undefined && checked.data !== previous) {
          found.delete(key)
          conflicting.add(key)
        } else found.set(key, checked.data)
      }
    }
  }
  return { kind: 'extract' as const, data: { name, values: Object.fromEntries(found) } }
}

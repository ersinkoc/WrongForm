import { toRetryMessage, v } from '@oxog/vld'
import { describeForm, explainRuleSource, ruleFields, ruleStorageValue } from '@wrongform/builder-core'
import type { FormSchema } from '@wrongform/builder-core'
import { analyzeForm, expressionChildren, parseExpression } from '@wrongform/engine'
import type { AiChatRequest, AiChunk, AiRuleProposal, AiRuleRequest, WrongformKernel } from '@wrongform/kernel'
import { resolveText, WfError } from '@wrongform/kernel'
import { prepareBuilderCatalog } from './builder-context.js'
import type { AiGatewayScope } from './gateway.js'
import { loadPrompt } from './versioned-prompt.js'

type Gateway = { chat(scope: AiGatewayScope, input: AiChatRequest): AsyncIterable<AiChunk> }
type Registry = WrongformKernel['registries']
interface RuleContext {
  readonly draft: { readonly schema: FormSchema; readonly title: string }
  readonly enabled: ReadonlySet<string>
  readonly locale: string
  readonly request: AiRuleRequest
  readonly signal?: AbortSignal
}

const proposalSchema = v.strictObject({ expression: v.string().trim().min(1).max(2_000), explanation: v.string().trim().min(1).max(2_000) })
const jsonSchema = v.record(v.string(), v.json())
const maxBytes = 16_384

async function readProposal(stream: AsyncIterable<AiChunk>) {
  let response = ''
  let bytes = 0
  for await (const chunk of stream) {
    if (chunk.type === 'text') {
      bytes += Buffer.byteLength(chunk.delta)
      if (bytes > maxBytes) return { error: 'Keep the JSON response under 16 KiB.' } as const
      response += chunk.delta
    } else if (chunk.type === 'toolCall') {
      return { error: 'Return the JSON object without tool calls.' } as const
    } else if (chunk.type === 'done') {
      try {
        const result = proposalSchema.safeParse(JSON.parse(response))
        return result.success ? { expression: result.data.expression } : { error: toRetryMessage(result).slice(0, 500) }
      } catch {
        return { error: 'Return one valid JSON object with expression and explanation.' }
      }
    }
  }
  throw new WfError('ai.provider_failed', 'The AI provider did not finish its rule response')
}

export async function proposeBuilderRule(gateway: Gateway, registries: Registry, scope: AiGatewayScope,
  { draft, enabled, locale, request, signal }: RuleContext): Promise<AiRuleProposal> {
  const { nodeId, setting, rev, instruction } = request
  const { schema } = draft
  const node = schema.nodes[nodeId]
  const { registry } = prepareBuilderCatalog(registries, enabled)
  const fields = ruleFields(schema, nodeId, registry)
  if (node?.kind !== 'field' || !fields) throw new WfError('validation.failed', 'Select a field from the form root scope')
  const allowed = new Set(fields.map(field => field.node.key))
  const overview = describeForm(schema, locale, { title: draft.title, focus: { selection: [nodeId], registry } })
  const { defaultLocale } = schema.settings
  const label = (name: Readonly<Record<string, string>>) => resolveText(name, locale, defaultLocale)
  const available = fields.map(({ node: field, type, options }) => ({ key: field.key, type, label: field.label ? label(field.label) : field.key,
    ...(options && { options: options.map(option => ({ value: option.value, label: label(option.label) })) }),
  }))
  const context = `Language: ${locale}\nSelected setting: ${setting}\nForm:\n${overview}\nAllowed references: ${JSON.stringify(available)}\n`
    + `Empty checks: ${['isEmpty', 'isFilled'].filter(name => registry.functions.has(name)).join(', ') || 'none'}`
  if (Buffer.byteLength(context) > 65_536) throw new WfError('validation.ai_request', 'The form context is too large for a rule proposal')
  const prompt = await loadPrompt(new URL('./prompts/builder.rule/1.md', import.meta.url), 'builder.rule', 1)
  const attemptScope = { ...scope, prompt: { id: prompt.id, version: prompt.version } }
  const messages: AiChatRequest['messages'] = [
    { role: 'system', content: prompt.text }, { role: 'user', content: context }, { role: 'user', content: instruction },
  ]
  const responseFormat = { type: 'json_schema' as const, schema: jsonSchema.parse(proposalSchema.toJSONSchema()) }
  let feedback: string | undefined
  for (let attempt = 0; attempt < 3; attempt++) {
    signal?.throwIfAborted()
    const result = await readProposal(gateway.chat(attemptScope, {
      feature: 'builder.rule', responseFormat, stream: false, maxOutputTokens: 1_024,
      messages: feedback ? [...messages, { role: 'user', content: 'Correct the previous response. ' + feedback }] : messages,
      ...(signal && { signal }),
    }))
    if ('error' in result) { feedback = result.error; continue }
    const { expression } = result
    const parsed = parseExpression(expression)
    if (!parsed.success) { feedback = parsed.error.map(issue => issue.code).join(', '); continue }
    const proposed = { ...node, logic: { ...node.logic, [setting]: ruleStorageValue(setting, expression) } }
    const analysis = analyzeForm({ ...schema, nodes: { ...schema.nodes, [nodeId]: proposed } }, registry)
    if (!analysis.success) {
      feedback = analysis.error.slice(0, 8).map(issue => `${issue.code} ${issue.path.join('/')}`).join('\n').slice(0, 500)
      continue
    }
    const explanation = explainRuleSource(expression, schema, locale)
    const pending = [parsed.data]
    let scoped = true
    for (let item = pending.pop(); item !== undefined; item = pending.pop()) {
      if (item.kind === 'ref' && !allowed.has(item.name)) { scoped = false; break }
      pending.push(...expressionChildren(item))
    }
    if (scoped && explanation !== undefined) return { rev, expression, explanation }
    feedback = 'Use an explainable condition from the allowed references and operators.'
  }
  throw new WfError('ai.proposal_invalid', 'The AI provider could not produce a valid rule proposal')
}

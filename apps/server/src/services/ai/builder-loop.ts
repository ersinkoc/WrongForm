import { toRetryMessage } from '@oxog/vld'
import { apply, describeForm } from '@wrongform/builder-core'
import type { BuilderAiEvent as WireEvent, FormSchema, NodeId, NodePath, NodeRegistry, Op, OpError, PageId, Text, Transaction } from '@wrongform/builder-core'
import { aiProposalTool, aiProposalToolForPage, includeGeneratedLanguages, parseAiProposal } from '@wrongform/builder-core/ai'
import { newId, WfError } from '@wrongform/kernel'
import type { AiChatRequest, AiChunk, WrongformKernel } from '@wrongform/kernel'
import { checkDraftSchema } from '../builder-catalog/draft-check.js'
import { draftNodeRegistry } from '../drafts/draft-registry.js'
import { prepareBuilderCatalog } from './builder-context.js'
import { normalizeGeneratedPageHeading } from './builder-generation.js'
import { getPrompt } from './builder-prompts.js'
import type { BuilderAiFeature } from './builder-prompts.js'
import { builderToolCatalog, prepareBuilderTool, runBuilderTool } from './builder-tools.js'
import type { AiGatewayScope } from './gateway.js'

const maxAttempts = 3
const maxOutputTokens = 4_096
const maxResponseBytes = 262_144
const ids = { node: () => newId('nd'), page: () => newId('pg') }
const firstPageReference = 'pg_01' satisfies PageId

type RegistryCatalog = WrongformKernel['registries']
type ChatTurn = { readonly role: 'user' | 'assistant'; readonly content: string }

export interface BuilderAiInput {
  readonly feature: BuilderAiFeature
  readonly instruction: string
  readonly locale: string
  readonly draft: { readonly schema: FormSchema; readonly rev: number; readonly title?: string }
  readonly enabled: ReadonlySet<string>
  readonly selection?: readonly NodeId[]
  readonly history?: readonly ChatTurn[]
  readonly toolFormId?: string
  readonly signal?: AbortSignal
}

export type BuilderAiEvent = Exclude<WireEvent, { readonly type: 'error' }>

interface BuilderAiDependencies {
  readonly gateway: { chat(scope: AiGatewayScope, input: AiChatRequest): AsyncIterable<AiChunk> }
  readonly registries: RegistryCatalog
}

function operationFeedback(op: Op, index: number, { code, path, issues }: OpError, registry: NodeRegistry) {
  const location = path?.length ? ' at ' + path.join('/') : ''
  const summary = 'Operation ' + (index + 1) + ' (' + op.kind + '): ' + code + location + '.'
  if (issues?.length) {
    return summary + '\n' + issues.slice(0, 8).map(issue => issue.path.join('/') + ': ' + issue.code).join('\n')
  }
  if (path?.[0] !== 'nodes' || path[2] !== 'props') return summary
  const proposed = op.kind === 'node.insert' ? [op.node, ...op.descendants] : op.kind === 'page.insert' ? op.nodes : undefined
  const node = proposed?.find(candidate => candidate.id === path[1])
  const parsed = node && registry(node.type, node.typeVersion)?.propsSchema.safeParse(node.props)
  return parsed && !parsed.success ? summary + '\n' + toRetryMessage(parsed).slice(0, 800) : summary
}

function evaluateDraft(schema: FormSchema, ops: readonly Op[], locale: string, registry: NodeRegistry, registries: RegistryCatalog,
  enabled: ReadonlySet<string>, generatingBlank: boolean) {
  let proposed = schema
  const applied: Op[] = []
  for (const [index, candidate] of ops.entries()) {
    const op = localizeProposedText(proposed, candidate, locale)
    const result = apply(proposed, op, registry)
    if (!result.success) return operationFeedback(op, index, result.error, registry)
    proposed = result.data.schema
    applied.push(op)
  }
  const completed = generatingBlank ? includeGeneratedLanguages(proposed, applied, registry) : { preview: proposed, ops: applied }
  if (!completed) return 'Use fewer operations when adding form languages.'
  const issues = checkDraftSchema(completed.preview, registries, enabled).filter(issue => issue.severity === 'error').slice(0, 8)
  if (issues.length) return issues.map(({ code, path, message }) =>
    `${path.join('/')}: ${code}${message ? ' ' + message : ''}`.slice(0, 360)).join('\n')
  return completed
}

function initializeLocalizedText(current: Text | undefined, defaultLocale: string, locale: string, value: string): Text | undefined {
  if (locale === defaultLocale || current?.[defaultLocale] !== undefined) return undefined
  return { ...current, [defaultLocale]: value, [locale]: value }
}

function localizeProposedText(schema: FormSchema, op: Op, locale: string): Op {
  if ((op.kind !== 'node.set' && op.kind !== 'page.set') || typeof op.value !== 'string') return op
  const [field, property] = op.path
  const { defaultLocale } = schema.settings
  if (op.kind === 'page.set') {
    if (op.path.length !== 1 || (field !== 'title' && field !== 'description')) return op
    const current = schema.pages.find(page => page.id === op.pageId)?.[field]
    const value = initializeLocalizedText(current, defaultLocale, locale, op.value)
    return value ? { ...op, value } : { ...op, path: [field, locale] }
  }
  const node = schema.nodes[op.nodeId]
  let current: Text | undefined
  let path: NodePath
  if (op.path.length === 2 && field === 'print' && property === 'label') {
    current = node?.print?.label
    path = ['print', 'label', locale]
  } else if (op.path.length === 1 && (field === 'label' || field === 'description' || field === 'help' || field === 'placeholder')) {
    current = field === 'placeholder' ? (node?.kind === 'field' ? node.placeholder : undefined) : node?.[field]
    path = [field, locale]
  } else {
    return op
  }
  const value = initializeLocalizedText(current, defaultLocale, locale, op.value)
  return value ? { ...op, value } : { ...op, path }
}

function readToolInput(argument: string): { readonly value: unknown } | null {
  try {
    const value: unknown = JSON.parse(argument)
    return { value }
  } catch { return null }
}

export function createBuilderAiLoop({ gateway, registries }: BuilderAiDependencies) {
  return async function* builderAi(scope: AiGatewayScope, input: BuilderAiInput): AsyncGenerator<BuilderAiEvent> {
    const { feature, draft, enabled, locale, selection, signal } = input
    const textLocale = draft.schema.settings.locales.includes(locale) ? locale : draft.schema.settings.defaultLocale
    signal?.throwIfAborted()
    const prompt = await getPrompt(feature)
    const attemptScope = { ...scope, prompt: { id: prompt.id, version: prompt.version } }
    const { text: catalog, registry, modelFields } = prepareBuilderCatalog(registries, enabled, locale)
    const definitions = draftNodeRegistry(registries, enabled)
    const chat = feature === 'builder.chat'
    const pluginTools = chat && input.toolFormId ? await builderToolCatalog(registries.aiTools, scope.tenantId, enabled) : undefined
    let usedTool = false
    const firstPage = draft.schema.pages[0]
    const base = feature === 'builder.generate' && firstPage ? {
      pageId: firstPage.id, locale: draft.schema.settings.defaultLocale, mode: draft.schema.settings.mode,
    } : undefined
    const modelPage: FormSchema['pages'][number] | undefined = base && firstPage && draft.schema.pages.length === 1
      && !firstPage.next?.length && Object.keys(draft.schema.nodes).length === 0
      ? { ...firstPage, id: firstPageReference } : undefined
    const modelDraft = modelPage ? { ...draft.schema, pages: [modelPage] } : draft.schema
    const proposalIds = modelPage && base
      ? { ...ids, existingPage: (page: PageId) => page === firstPageReference ? base.pageId : page } : ids
    const overview = describeForm(modelDraft, locale, {
      ...(draft.title !== undefined && { title: draft.title }), ...(selection?.length && { focus: { selection, registry } }),
    })
    const proposalTool = modelPage ? aiProposalToolForPage(firstPageReference, modelFields, {
      wizard: draft.schema.settings.mode === 'wizard', printQrRequested: /\bqr\b/iu.test(input.instruction),
    }) : aiProposalTool
    const messages: AiChatRequest['messages'][number][] = [
      { role: 'system', content: prompt.text },
      { role: 'user', content: `Form writing language: ${locale}\n\nCatalog:\n${catalog}\n\nExisting form:\n${overview}` },
      ...(input.history ?? []),
      { role: 'user', content: input.instruction },
    ]

    for (let number = 1; number <= maxAttempts; number++) {
      signal?.throwIfAborted()
      yield { type: 'attempt', number }
      signal?.throwIfAborted()
      const available = !usedTool && number < maxAttempts ? pluginTools : undefined
      const stream = gateway.chat(attemptScope, {
        feature, messages: [...messages], tools: [proposalTool, ...Array.from(available?.values() ?? [], entry => entry.definition)],
        toolChoice: chat ? 'auto' : { name: aiProposalTool.name },
        maxOutputTokens, stream: true, ...(signal && { signal }),
      })
      let call: { id: string; name: string | undefined; input: string } | undefined
      let extraCall = false
      let text = false
      let size = 0
      let done = false
      for await (const chunk of stream) {
        signal?.throwIfAborted()
        if (chunk.type === 'done') {
          done = true
          break
        }
        if (chunk.type === 'usage') continue
        size += Buffer.byteLength(chunk.type === 'text' ? chunk.delta : chunk.inputDelta)
        if (size > maxResponseBytes) throw new WfError('ai.provider_failed', 'The AI provider response was too large')
        if (chunk.type === 'text') {
          if (chat && chunk.delta !== '') {
            text ||= chunk.delta.trim() !== ''
            yield { type: 'text', delta: chunk.delta }
          }
        } else if (!call) {
          call = { id: chunk.id, name: chunk.name, input: chunk.inputDelta }
        } else if (chunk.id !== call.id) {
          extraCall = true
        } else call.input += chunk.inputDelta
      }
      signal?.throwIfAborted()
      if (!done) throw new WfError('ai.provider_failed', 'The AI provider did not complete the response')
      if (chat && !call && text) {
        yield { type: 'done' }
        return
      }

      const extension = call?.name && available?.get(call.name)
      if (extension && call?.name && !extraCall && input.toolFormId) {
        const prepared = prepareBuilderTool(extension.tool, readToolInput(call.input)?.value)
        if (!prepared) {
          messages.push({ role: 'user', content: 'Correct the tool parameters to match the available input schema.' })
          continue
        }
        usedTool = true
        const result = await runBuilderTool(registries.aiTools, extension.tool, prepared.toolInput, {
          tenantId: scope.tenantId, feature, form: { id: input.toolFormId, schema: structuredClone(draft.schema) },
          ...(selection?.length && { selection: [...selection] }),
        }, signal)
        messages.push({ role: 'assistant', content: '', toolCalls: [{ id: call.id, name: call.name, input: prepared.modelInput }] },
          { role: 'tool', toolCallId: call.id, content: result })
        continue
      }

      let feedback = 'Use exactly one propose_changes call with a summary and ordered operations.'
      if (call && !extraCall && call.name === aiProposalTool.name) {
        const payload = readToolInput(call.input)
        const proposal = payload && parseAiProposal(payload.value, proposalIds)
        if (proposal?.success) {
          const ops = modelPage && base?.mode === 'single'
            ? proposal.data.ops.map(op => normalizeGeneratedPageHeading(op, base.pageId, input.instruction)) : proposal.data.ops
          const checked = evaluateDraft(draft.schema, ops, textLocale, definitions, registries, enabled, modelPage !== undefined)
          if (typeof checked !== 'string') {
            signal?.throwIfAborted()
            const transaction: Transaction = {
              txId: newId('tx'), baseRev: draft.rev, source: 'ai', label: proposal.data.summary,
              ops: checked.ops.map(op => ({ opId: newId('op'), op })),
            }
            yield { type: 'proposal', transaction, preview: checked.preview, ...(base && { base }),
              ...(feature !== 'builder.generate' && { original: draft.schema }) }
            yield { type: 'done' }
            return
          }
          feedback = checked
        } else feedback = proposal?.error.message || 'The tool arguments contained invalid JSON.'
      }
      messages.push({ role: 'user', content: `Revise the last answer. The proposal could not be verified:\n${feedback.slice(0, 3_000)}` })
    }
    throw new WfError('ai.proposal_invalid', 'The AI provider could not produce a valid form proposal')
  }
}

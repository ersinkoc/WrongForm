import { v } from '@oxog/vld'
import { builderChatThreadIdSchema, builderChatThreadPageSchema, builderChatThreadSchema, builderChatTranscriptSchema, nodeIdSchema } from '@wrongform/builder-core'
import { catalogProperties, collectTranslationSources } from '@wrongform/builder-core/ai'
import { aiFormReview, aiFormReviewRequest, aiRuleProposal, aiRuleRequest, aiTemplateProposal, aiTemplateRequest, aiTranslationGlossarySchema, aiTranslationProposal, aiTranslationRequest, can, localeSchema,
  maxAiTranslationRows, maxAiTranslationSources, nodeTypeSchema, WfError } from '@wrongform/kernel'
import type { AiTranslationProposal, SqlExecutor, TenantContentRouter, WrongformKernel } from '@wrongform/kernel'
import { formIdSchema } from '../../api/schemas/forms.js'
import { workspaceIdSchema } from '../../api/schemas/tenant-workspaces.js'
import { jsonBodyRoute, jsonResponse } from '../../http/json.js'
import type { HttpParameter, HttpRoute } from '../../http/route.js'
import { enabledFields } from '../builder-catalog/contributions.js'
import { resolveDocumentDesigner } from '../documents/document-template.js'
import { loadDraft } from '../drafts/draft-history.js'
import { requireFormPermission, requireFormWorkspace, withFormScope } from '../forms/form-access.js'
import type { FormScope } from '../forms/form-access.js'
import { loadForm } from '../forms/form-records.js'
import { pagination, paging } from '../tenancy/pagination.js'
import { noStore } from '../tenancy/platform-records.js'
import { checkRevision, etagHeader, ifMatch } from '../tenancy/record-revision.js'
import { createAiGenerationDraft } from './builder-generation.js'
import { createBuilderAiLoop } from './builder-loop.js'
import type { BuilderAiEvent, BuilderAiInput } from './builder-loop.js'
import { appendBuilderThread, builderThreadContext, builderThreadOwner, builderThreadTag, listBuilderThreads, readBuilderThread, requireThreadRoom, startBuilderThread } from './builder-threads.js'
import { withAiCancellation } from './cancellation.js'
import { reviewFormDraft } from './lint.js'
import { proposeBuilderRule } from './rule.js'
import { proposePdfTemplate } from './template.js'
import { translateBuilderTexts } from './translate.js'

const text = v.string().trim().min(1).max(6_000)
const generateBody = v.strictObject({ prompt: text, locale: localeSchema, workspaceId: workspaceIdSchema,
  mode: v.enum(['single', 'wizard']).default('single') })
const editBody = v.strictObject({ instruction: text, selection: v.array(nodeIdSchema).max(128).exactOptional() })
const chatBody = v.strictObject({ message: text, history: v.array(v.strictObject({
  role: v.enum(['user', 'assistant']), content: text,
})).max(12).exactOptional() })
const id: HttpParameter = { in: 'path', name: 'id', required: true, schema: formIdSchema }
const thread: HttpParameter = { in: 'query', name: 'thread', required: false, schema: builderChatThreadIdSchema }
const conversationPath = '/api/v1/forms/{id}/ai/chat' as const
const threads = 'builder-ai-threads'
const streamContract = { 200: { description: 'Builder AI events encoded as a server-sent event stream',
  contentType: 'text/event-stream', schema: v.string() } } as const
const streamCodes = new Set([
  'ai.provider_unavailable', 'validation.ai_configuration', 'validation.ai_request', 'validation.ai_tokens',
  'quota.ai_tokens', 'rate_limited', 'ai.busy', 'ai.timed_out', 'ai.proposal_invalid', 'ai.provider_failed',
  'ai.tool_failed', 'conflict.stale', 'auth.forbidden', 'forms.not_found', 'validation.ai_thread_limit', 'validation.ai_thread_reply',
  'validation.ai_model_local_required', 'validation.ai_pii_blocked',
])

type BuilderAiKernel = Pick<WrongformKernel, 'requests' | 'events' | 'registries' | 'enabledTenantPlugins' | 'isCurrentPlugin'>
type Gateway = Parameters<typeof createBuilderAiLoop>[0]['gateway']
type Loop = ReturnType<typeof createBuilderAiLoop>

function requireAi(scope: FormScope) {
  if (!can(scope.permissions, 'ai:use')) throw new WfError('auth.forbidden', 'AI permission is required in this organization')
}

type DraftPermission = 'forms:read' | 'forms:edit' | 'documents:manage'

async function readAiDraft(tx: SqlExecutor, scope: FormScope, formId: string, rev: number | undefined, authority = tx,
  permission: DraftPermission = 'forms:edit') {
  requireAi(scope)
  const draft = await loadDraft(tx, scope, formId)
  if (tx === authority) requireFormPermission(scope, permission, draft.workspaceId)
  else await requireFormWorkspace(authority, scope, permission, draft.workspaceId)
  if (rev !== undefined && draft.rev !== rev) throw new WfError('conflict.stale', 'The form draft has changed')
  return draft
}

type SaveChatReply = (answer: string, signal: AbortSignal) => Promise<void>

async function* recordChat(events: AsyncIterable<BuilderAiEvent>, save: SaveChatReply, signal: AbortSignal): AsyncGenerator<BuilderAiEvent> {
  let text = ''
  let summary: string | undefined
  for await (const event of events) {
    if (event.type === 'attempt') {
      text = ''
      summary = undefined
    } else if (event.type === 'text') text += event.delta
    else if (event.type === 'proposal') summary = event.transaction.label
    else if (event.type === 'done') await save(text.trim() || summary || '', signal)
    yield event
  }
}

function aiResponse(request: Request, loop: Loop, scope: { tenantId: string; requestId: string }, input: BuilderAiInput,
  { save, check }: { readonly save?: SaveChatReply; readonly check?: () => Promise<void> } = {}) {
  const close = new AbortController()
  const disconnected = AbortSignal.any([request.signal, close.signal])
  const timeout = AbortSignal.timeout(120_000)
  const signal = AbortSignal.any([disconnected, timeout])
  const events = loop(scope, { ...input, signal })
  const iterator = save ? recordChat(events, save, signal) : events
  const encoder = new TextEncoder()
  let cancelled = false
  const encode = (event: BuilderAiEvent | { type: 'error'; code: string }) =>
    encoder.encode(`event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`)
  const release = () => { void iterator.return(undefined).catch(() => {}) }
  return new Response(new ReadableStream<Uint8Array>({
    async pull(controller) {
      try {
        const next = await withAiCancellation(signal, () => iterator.next())
        if (check && !next.done && (next.value.type === 'proposal' || next.value.type === 'done')) await withAiCancellation(signal, check)
        if (cancelled) return
        if (next.done) controller.close()
        else controller.enqueue(encode(next.value))
      } catch (error) {
        release()
        if (cancelled) return
        if (!disconnected.aborted) {
          const code = timeout.aborted ? 'ai.timed_out' :
            error instanceof WfError && streamCodes.has(error.code) ? error.code : 'ai.provider_failed'
          controller.enqueue(encode({ type: 'error', code }))
        }
        controller.close()
      }
    },
    cancel() {
      cancelled = true
      close.abort()
      release()
    },
  }), { headers: { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-store', 'X-Accel-Buffering': 'no' } })
}

export function createBuilderAiRoutes(kernel: BuilderAiKernel, gateway: Gateway,
  content?: Pick<TenantContentRouter, 'read'> & Partial<Pick<TenantContentRouter, 'writeBuilderThread'>>): readonly HttpRoute[] {
  const withScope = withFormScope(kernel)
  const withPlacement = <Result>(run: (authority: SqlExecutor, scope: FormScope, placement: string) => Promise<Result>,
    expected?: string) => withScope(async (authority, scope) => {
    const [tenant] = await authority.query('SELECT db_target FROM core.tenants WHERE id = $1 FOR SHARE', [scope.tenantId])
    const placement = v.string().parse(tenant?.db_target)
    if (expected !== undefined && placement !== expected) throw new WfError('conflict.stale', 'The organization’s database assignment has changed')
    return run(authority, scope, placement)
  })
  const withDraft = <Result>(run: (tx: SqlExecutor, scope: FormScope, authority: SqlExecutor, placement: string) => Promise<Result>,
    expected?: string) => withPlacement((authority, scope, placement) => {
    if (placement === 'shared') return run(authority, scope, authority, placement)
    if (!content) throw new WfError('db.tenant_target_unavailable', 'The organization’s database is temporarily unavailable')
    return content.read(scope.tenantId, authority, tx => run(tx, scope, authority, placement))
  }, expected)
  const writeThread = <Result>(formId: string, run: (tx: SqlExecutor, scope: FormScope, authority: SqlExecutor) => Promise<Result>,
    expected?: string) =>
    withPlacement((authority, scope, placement) => {
      if (placement === 'shared') return run(authority, scope, authority)
      const writer = content?.writeBuilderThread
      if (!writer) throw new WfError('db.tenant_target_unavailable', 'The organization’s database is temporarily unavailable')
      const [, userId] = builderThreadOwner(scope, formId)
      return writer(scope.tenantId, authority, userId, tx => run(tx, scope, authority))
    }, expected)
  const requireConversationForm = async (tx: SqlExecutor, scope: FormScope, authority: SqlExecutor, formId: string) => {
    requireAi(scope)
    const { workspaceId } = await loadForm(tx, scope, formId, 'forms:read')
    if (authority !== tx) await requireFormWorkspace(authority, scope, 'forms:read', workspaceId)
  }
  const checkDraft = (formId: string, { draft, placement }: { draft: Awaited<ReturnType<typeof readAiDraft>>; placement: string },
    permission: DraftPermission = 'forms:edit') => withDraft(async (tx, scope, authority) => {
    const latest = await readAiDraft(tx, scope, formId, draft.rev, authority, permission)
    if (latest.workspaceId !== draft.workspaceId) throw new WfError('conflict.stale', 'The form workspace has changed')
  }, placement)
  const loop = createBuilderAiLoop({ gateway, registries: kernel.registries })
  return [
    jsonBodyRoute({
      path: '/api/v1/ai/builder/generate', method: 'post', operationId: 'generateAiForm', summary: 'Generate an unapplied form proposal',
      authentication: 'required', body: generateBody, maxBodyBytes: 65_536, responses: streamContract,
    }, async ({ request }, { prompt, locale, workspaceId, mode }) => {
      const prepared = await withScope(async (tx, scope) => {
        requireAi(scope)
        await requireFormWorkspace(tx, scope, 'forms:create', workspaceId)
        const schema = createAiGenerationDraft(locale, mode)
        const enabled = await kernel.enabledTenantPlugins(scope.tenantId, tx)
        return { scope, draft: { schema, rev: 0 }, enabled }
      })
      return aiResponse(request, loop, prepared.scope, { feature: 'builder.generate', instruction: prompt, locale,
        draft: prepared.draft, enabled: prepared.enabled })
    }),
    jsonBodyRoute({
      path: '/api/v1/forms/{id}/ai/edit', method: 'post', operationId: 'proposeAiFormEdit', summary: 'Propose edits to a saved form draft',
      authentication: 'required', parameters: [id], body: editBody, maxBodyBytes: 65_536, responses: streamContract,
    }, async ({ request, params }, { instruction, selection }) => {
      const formId = formIdSchema.parse(params.id)
      const context = kernel.requests.require()
      const prepared = await withDraft(async (tx, scope, authority, placement) => {
        const draft = await readAiDraft(tx, scope, formId, undefined, authority)
        if (selection?.some(node => !Object.hasOwn(draft.schema.nodes, node))) {
          throw new WfError('validation.failed', 'The selection must exist in the saved draft')
        }
        const enabled = await kernel.enabledTenantPlugins(scope.tenantId, authority)
        return { scope, draft, enabled, placement }
      })
      return aiResponse(request, loop, prepared.scope, { feature: 'builder.edit', instruction, locale: prepared.scope.locale,
        draft: prepared.draft, enabled: prepared.enabled, ...(selection && { selection }) },
      { check: () => kernel.requests.run(context, () => checkDraft(formId, prepared)) })
    }),
    jsonBodyRoute({
      path: '/api/v1/forms/{id}/ai/rule', method: 'post', operationId: 'proposeAiFieldRule', summary: 'Propose one field condition',
      authentication: 'required', parameters: [id], body: aiRuleRequest, maxBodyBytes: 16_384,
      responses: { 200: { description: 'Validated rule proposal', schema: aiRuleProposal } },
    }, async ({ request, params }, input) => {
      const formId = formIdSchema.parse(params.id)
      const prepared = await withDraft(async (tx, scope, authority, placement) => {
        const draft = await readAiDraft(tx, scope, formId, input.rev, authority)
        return { scope, draft, placement, enabled: await kernel.enabledTenantPlugins(scope.tenantId, authority) }
      })
      const timeout = AbortSignal.timeout(120_000)
      const signal = AbortSignal.any([request.signal, timeout])
      try {
        const proposal = await withAiCancellation(signal, () => proposeBuilderRule(gateway, kernel.registries, prepared.scope, {
          draft: prepared.draft, enabled: prepared.enabled, locale: prepared.scope.locale, request: input, signal,
        }))
        await checkDraft(formId, prepared)
        return jsonResponse(proposal, 200, noStore)
      } catch (error) {
        if (timeout.aborted) throw new WfError('http.request_timeout', 'The AI provider took too long to propose a rule')
        throw error
      }
    }),
    jsonBodyRoute({
      path: '/api/v1/forms/{id}/ai/lint', method: 'post', operationId: 'reviewAiForm', summary: 'Review a saved form draft',
      authentication: 'required', parameters: [id], body: aiFormReviewRequest, maxBodyBytes: 16_384,
      responses: { 200: { description: 'Unapplied form review suggestions', schema: aiFormReview } },
    }, async ({ request, params }, input) => {
      const formId = formIdSchema.parse(params.id)
      const prepared = await withDraft(async (tx, scope, authority, placement) => {
        const draft = await readAiDraft(tx, scope, formId, input.rev, authority)
        if (!draft.schema.settings.locales.includes(input.locale)) throw new WfError('validation.failed', 'Choose an enabled form language')
        return { draft, scope, placement }
      })
      const timeout = AbortSignal.timeout(120_000)
      const signal = AbortSignal.any([request.signal, timeout])
      try {
        const review = await withAiCancellation(signal, () => reviewFormDraft(gateway, prepared.scope, prepared.draft, input, signal))
        await checkDraft(formId, prepared)
        return jsonResponse(review, 200, noStore)
      } catch (error) {
        if (timeout.aborted) throw new WfError('http.request_timeout', 'The AI provider took too long to review the form')
        throw error
      }
    }),
    jsonBodyRoute({
      path: '/api/v1/forms/{id}/ai/template', method: 'post', operationId: 'proposeFormPdfTemplate', summary: 'Propose a designed PDF template',
      authentication: 'required', parameters: [id], body: aiTemplateRequest, maxBodyBytes: 16_384,
      responses: { 200: { description: 'Unapplied PDF template definition', schema: aiTemplateProposal } },
    }, async ({ request, params }, { rev, locale, instruction }) => {
      const formId = formIdSchema.parse(params.id)
      const current = (expected?: string) => withDraft(async (tx, scope, authority, placement) => {
        const draft = await readAiDraft(tx, scope, formId, rev, authority, 'documents:manage')
        if (!draft.schema.settings.locales.includes(locale)) throw new WfError('validation.failed', 'Choose an enabled form language')
        const layout = await resolveDocumentDesigner(authority, kernel, scope.tenantId)
        if (!layout) throw new WfError('plugin.unavailable', 'The PDF designer is unavailable')
        return { scope, draft, layout, placement }
      }, expected)
      const prepared = await current()
      const timeout = AbortSignal.timeout(120_000)
      const signal = AbortSignal.any([request.signal, timeout])
      try {
        const definition = await withAiCancellation(signal, () => proposePdfTemplate(gateway, prepared.scope, {
          schema: prepared.draft.schema, title: prepared.draft.title, locale, instruction, layout: prepared.layout, signal,
        }))
        const latest = await current(prepared.placement)
        if (latest.layout !== prepared.layout || latest.draft.workspaceId !== prepared.draft.workspaceId) {
          throw new WfError('conflict.stale', 'The form workspace or PDF designer has changed')
        }
        signal.throwIfAborted()
        return jsonResponse(aiTemplateProposal.parse({ rev, definition }), 200, noStore)
      } catch (error) {
        if (timeout.aborted) throw new WfError('http.request_timeout', 'The AI provider took too long to propose a template')
        throw error
      }
    }),
    jsonBodyRoute({
      path: '/api/v1/forms/{id}/ai/translate', method: 'post', operationId: 'proposeFormTranslations', summary: 'Propose form translations',
      authentication: 'required', parameters: [id], body: aiTranslationRequest, maxBodyBytes: 65_536,
      responses: { 200: { description: 'Validated unapplied form translations', schema: aiTranslationProposal } },
    }, async ({ request, params }, { rev, targetLocales, sourceIds }) => {
      const formId = formIdSchema.parse(params.id)
      const prepared = await withDraft(async (tx, scope, authority, placement) => {
        const draft = await readAiDraft(tx, scope, formId, rev, authority)
        const { defaultLocale, locales } = draft.schema.settings
        if (targetLocales.some(locale => locale === defaultLocale || !locales.includes(locale))) {
          throw new WfError('validation.failed', 'Choose enabled target languages other than the default')
        }
        const enabled = await kernel.enabledTenantPlugins(scope.tenantId, authority)
        const catalog = enabledFields(kernel.registries, enabled).flatMap(({ entry, version, propsSchema }) => {
          const id = nodeTypeSchema.safeParse(entry.fullName)
          return id.success ? [{ id: id.data, version, properties: catalogProperties(propsSchema.toJSONSchema()) }] : []
        })
        const sources = collectTranslationSources(draft.schema, catalog)
        const requested = sourceIds ? new Set(sourceIds) : undefined
        const entries = requested ? sources.filter(item => requested.has(item.id)) : sources
        if (requested && requested.size !== entries.length) throw new WfError('validation.failed', 'Choose only text from the saved draft')
        if (entries.length > maxAiTranslationSources || entries.length * targetLocales.length > maxAiTranslationRows) {
          throw new WfError('validation.ai_request', 'Choose fewer texts or target languages')
        }
        const [settings] = await authority.query("SELECT settings #> '{ai,glossary}' AS glossary FROM core.tenants WHERE id = $1", [scope.tenantId])
        const glossary = aiTranslationGlossarySchema.safeParse(settings?.glossary ?? [])
        if (!glossary.success) throw new WfError('validation.ai_configuration', 'The organization translation glossary is invalid')
        return { draft, scope, placement, entries, glossary: glossary.data, sourceLocale: defaultLocale }
      })
      const ensureCurrent = () => checkDraft(formId, prepared)
      const timeout = AbortSignal.timeout(120_000)
      const signal = AbortSignal.any([request.signal, timeout])
      const rows: AiTranslationProposal['rows'] = []
      try {
        for (const [index, targetLocale] of targetLocales.entries()) {
          if (index > 0) await ensureCurrent()
          const translated = await withAiCancellation(signal, () => translateBuilderTexts(gateway, prepared.scope, {
            entries: prepared.entries, glossary: prepared.glossary, sourceLocale: prepared.sourceLocale, targetLocale, signal,
          }))
          rows.push(...translated.map(row => ({ ...row, locale: targetLocale })))
        }
        await ensureCurrent()
        signal.throwIfAborted()
        return jsonResponse(aiTranslationProposal.parse({ rev, rows }), 200, noStore)
      } catch (error) {
        if (timeout.aborted) throw new WfError('http.request_timeout', 'The AI provider took too long to translate the form')
        throw error
      }
    }),
    {
      path: conversationPath, method: 'get', operationId: 'getBuilderAiChat', summary: 'Read the form AI conversation',
      authentication: 'required', parameters: [id, thread], responses: { 200: {
        description: 'Saved messages for the signed-in user', schema: builderChatTranscriptSchema, headers: etagHeader,
      } },
      async handler({ request, params }) {
        const formId = formIdSchema.parse(params.id)
        const selected = new URL(request.url).searchParams.get('thread') ?? undefined
        return withDraft(async (tx, scope, authority) => {
          const owner = builderThreadOwner(scope, formId)
          await requireConversationForm(tx, scope, authority, formId)
          const thread = await readBuilderThread(tx, owner, selected)
          return jsonResponse({ messages: thread?.messages ?? [] }, 200, { ...noStore, ETag: builderThreadTag(owner, thread) })
        })
      },
    }, {
      path: `${conversationPath}/threads`, method: 'get', operationId: 'listBuilderAiThreads', summary: 'List the form AI conversations',
      authentication: 'required', parameters: [id, ...paging],
      responses: { 200: { description: 'Saved conversations for the signed-in user', schema: builderChatThreadPageSchema } },
      async handler({ request, params }) {
        const formId = formIdSchema.parse(params.id)
        const { after, limit } = pagination(request, threads, builderChatThreadIdSchema)
        const result = await withDraft(async (tx, scope, authority) => {
          await requireConversationForm(tx, scope, authority, formId)
          return listBuilderThreads(tx, builderThreadOwner(scope, formId), threads, after, limit)
        })
        return jsonResponse(result, 200, noStore)
      },
    }, {
      path: `${conversationPath}/threads`, method: 'post', operationId: 'startBuilderAiThread', summary: 'Start a form AI conversation',
      authentication: 'required', parameters: [id],
      responses: { 200: { description: 'The current empty conversation', schema: builderChatThreadSchema } },
      async handler({ params }) {
        const formId = formIdSchema.parse(params.id)
        const result = await writeThread(formId, async (tx, scope, authority) => {
          await requireConversationForm(tx, scope, authority, formId)
          return startBuilderThread(tx, builderThreadOwner(scope, formId))
        })
        return jsonResponse(result, 200, noStore)
      },
    }, jsonBodyRoute({
      path: conversationPath, method: 'post', operationId: 'chatAboutAiForm', summary: 'Chat about a saved form draft',
      authentication: 'required', parameters: [id, thread, { ...ifMatch, required: false }], body: chatBody, maxBodyBytes: 524_288, responses: streamContract,
    }, async ({ request, params }, { message, history }) => {
      const persistent = request.headers.has('if-match')
      const selected = new URL(request.url).searchParams.get('thread') ?? undefined
      if (persistent && history !== undefined) throw new WfError('validation.failed', 'Send the saved conversation revision without a history override')
      if (selected && !persistent) throw new WfError('validation.failed', 'A saved conversation revision is required')
      const formId = formIdSchema.parse(params.id)
      const context = kernel.requests.require()
      const prepare = async (tx: SqlExecutor, scope: FormScope, authority: SqlExecutor, placement: string) => {
        const draft = await readAiDraft(tx, scope, formId, undefined, authority, 'forms:read')
        let contextHistory: BuilderAiInput['history'] = history
        if (persistent) {
          const owner = builderThreadOwner(scope, formId)
          const thread = await readBuilderThread(tx, owner, selected)
          checkRevision(request, builderThreadTag(owner, thread))
          requireThreadRoom(thread)
          contextHistory = builderThreadContext(thread, message)
        }
        const enabled = await kernel.enabledTenantPlugins(scope.tenantId, authority)
        return { scope, draft, enabled, contextHistory, placement, toolFormId: can(scope.permissions, 'forms:edit', { workspaceId: draft.workspaceId }) ? formId : undefined }
      }
      const prepared = await withDraft(prepare)
      const { placement, draft } = prepared
      const check = () => kernel.requests.run(context, () => checkDraft(formId, { draft, placement }, 'forms:read'))
      const save: SaveChatReply | undefined = persistent ? (answer, signal) => kernel.requests.run(context, () => writeThread(formId, async (tx, scope, authority) => {
        signal.throwIfAborted()
        const current = await readAiDraft(tx, scope, formId, draft.rev, authority, 'forms:read')
        if (current.workspaceId !== draft.workspaceId) throw new WfError('conflict.stale', 'The form workspace has changed')
        await appendBuilderThread(tx, builderThreadOwner(scope, formId), request, message, answer, signal, selected)
      }, placement)) : undefined
      return aiResponse(request, loop, prepared.scope, { feature: 'builder.chat', instruction: message, locale: prepared.scope.locale,
        draft: prepared.draft, enabled: prepared.enabled, ...(prepared.contextHistory && { history: prepared.contextHistory }),
        ...(prepared.toolFormId && { toolFormId: prepared.toolFormId }) }, { ...(save && { save }), check })
    }),
  ]
}

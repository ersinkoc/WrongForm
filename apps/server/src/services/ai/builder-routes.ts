import { v } from '@oxog/vld'
import { nodeIdSchema } from '@wrongform/builder-core'
import { can, localeSchema, WfError } from '@wrongform/kernel'
import type { WrongformKernel } from '@wrongform/kernel'
import { formIdSchema } from '../../api/schemas/forms.js'
import { workspaceIdSchema } from '../../api/schemas/tenant-workspaces.js'
import { jsonBodyRoute } from '../../http/json.js'
import type { HttpParameter, HttpRoute } from '../../http/route.js'
import { loadDraft } from '../drafts/draft-history.js'
import { requireFormPermission, requireFormWorkspace, withFormScope } from '../forms/form-access.js'
import type { FormScope } from '../forms/form-access.js'
import { createAiGenerationDraft } from './builder-generation.js'
import { createBuilderAiLoop } from './builder-loop.js'
import type { BuilderAiEvent, BuilderAiInput } from './builder-loop.js'
import { withAiCancellation } from './cancellation.js'

const text = v.string().trim().min(1).max(6_000)
const generateBody = v.strictObject({ prompt: text, locale: localeSchema, workspaceId: workspaceIdSchema,
  mode: v.enum(['single', 'wizard']).default('single') })
const editBody = v.strictObject({ instruction: text, selection: v.array(nodeIdSchema).max(128).exactOptional() })
const chatBody = v.strictObject({ message: text, history: v.array(v.strictObject({
  role: v.enum(['user', 'assistant']), content: text,
})).max(12).exactOptional() })
const id: HttpParameter = { in: 'path', name: 'id', required: true, schema: formIdSchema }
const streamContract = { 200: { description: 'Builder AI events encoded as a server-sent event stream',
  contentType: 'text/event-stream', schema: v.string() } } as const
const streamCodes = new Set([
  'ai.provider_unavailable', 'validation.ai_configuration', 'validation.ai_request', 'validation.ai_tokens',
  'quota.ai_tokens', 'ai.proposal_invalid', 'ai.provider_failed',
  'ai.tool_failed',
])

type BuilderAiKernel = Pick<WrongformKernel, 'requests' | 'events' | 'registries' | 'enabledTenantPlugins'>
type Gateway = Parameters<typeof createBuilderAiLoop>[0]['gateway']
type Loop = ReturnType<typeof createBuilderAiLoop>

function requireAi(scope: FormScope) {
  if (!can(scope.permissions, 'ai:use')) throw new WfError('auth.forbidden', 'AI permission is required in this organization')
}

function aiResponse(request: Request, loop: Loop, scope: { tenantId: string; requestId: string }, input: BuilderAiInput) {
  const close = new AbortController()
  const disconnected = AbortSignal.any([request.signal, close.signal])
  const timeout = AbortSignal.timeout(120_000)
  const signal = AbortSignal.any([disconnected, timeout])
  const iterator = loop(scope, { ...input, signal })
  const encoder = new TextEncoder()
  let cancelled = false
  const encode = (event: BuilderAiEvent | { type: 'error'; code: string }) =>
    encoder.encode(`event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`)
  const release = () => { void iterator.return(undefined).catch(() => {}) }
  return new Response(new ReadableStream<Uint8Array>({
    async pull(controller) {
      try {
        const next = await withAiCancellation(signal, () => iterator.next())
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

export function createBuilderAiRoutes(kernel: BuilderAiKernel, gateway: Gateway): readonly HttpRoute[] {
  const withScope = withFormScope(kernel)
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
      const prepared = await withScope(async (tx, scope) => {
        requireAi(scope)
        const draft = await loadDraft(tx, scope, formIdSchema.parse(params.id))
        requireFormPermission(scope, 'forms:edit', draft.workspaceId)
        if (selection?.some(node => !Object.hasOwn(draft.schema.nodes, node))) {
          throw new WfError('validation.failed', 'The selection must exist in the saved draft')
        }
        const enabled = await kernel.enabledTenantPlugins(scope.tenantId, tx)
        return { scope, draft, enabled }
      })
      return aiResponse(request, loop, prepared.scope, { feature: 'builder.edit', instruction, locale: prepared.scope.locale,
        draft: prepared.draft, enabled: prepared.enabled, ...(selection && { selection }) })
    }),
    jsonBodyRoute({
      path: '/api/v1/forms/{id}/ai/chat', method: 'post', operationId: 'chatAboutAiForm', summary: 'Chat about a saved form draft',
      authentication: 'required', parameters: [id], body: chatBody, maxBodyBytes: 524_288, responses: streamContract,
    }, async ({ request, params }, { message, history }) => {
      const prepared = await withScope(async (tx, scope) => {
        requireAi(scope)
        const formId = formIdSchema.parse(params.id)
        const draft = await loadDraft(tx, scope, formId)
        const enabled = await kernel.enabledTenantPlugins(scope.tenantId, tx)
        return { scope, draft, enabled, toolFormId: can(scope.permissions, 'forms:edit', { workspaceId: draft.workspaceId }) ? formId : undefined }
      })
      return aiResponse(request, loop, prepared.scope, { feature: 'builder.chat', instruction: message, locale: prepared.scope.locale,
        draft: prepared.draft, enabled: prepared.enabled, ...(history && { history }),
        ...(prepared.toolFormId && { toolFormId: prepared.toolFormId }) })
    }),
  ]
}

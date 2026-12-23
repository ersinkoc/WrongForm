import { approvedAiFormSchema } from '@wrongform/builder-core'
import { can, localeSchema, WfError } from '@wrongform/kernel'
import type {
  InstallationKeySource, McpFormCreationInput, McpFormPublicationInput, TenantContentRouter, WrongformKernel,
} from '@wrongform/kernel'
import { createFormSchema, formMetadataSchema } from '../../api/schemas/forms.js'
import { publishFormSchema } from '../../api/schemas/form-publication.js'
import { createAiGenerationDraft } from '../ai/builder-generation.js'
import { createBuilderAiLoop } from '../ai/builder-loop.js'
import { withAiCancellation } from '../ai/cancellation.js'
import { requireFormWorkspace, withFormReadScope } from '../forms/form-access.js'
import { createFormWriter } from '../forms/form-creation.js'
import { createFormPublisher } from '../forms/publication-routes.js'
import { readTenantCreationResult } from '../tenancy/creation-requests.js'

type Kernel = Pick<WrongformKernel, 'requests' | 'events' | 'hooks' | 'registries' | 'enabledTenantPlugins'>

export interface McpAuthoringOptions {
  readonly gateway?: Parameters<typeof createBuilderAiLoop>[0]['gateway']
  readonly maximumNewRuleDays?: number
  readonly draftReviewKey?: InstallationKeySource
}

const visibleError = /^(?:auth\.forbidden|(?:forms|workspace|submissions|documents)\.not_found|plugin\.unavailable|workflow\.(?:task\.not_found|step_unavailable)|rate_limited|(?:validation|conflict|quota|ai)\.[a-z_]+|http\.request_timeout)$/u
export async function mcpToolOutcome<Result>(run: () => Promise<Result>) {
  try { return await run() }
  catch (error) {
    if (error instanceof WfError && visibleError.test(error.code)) return { error: error.code }
    throw error
  }
}

export function createMcpFormAuthoring(kernel: Kernel, content: Pick<TenantContentRouter, 'read' | 'write'> | undefined,
  { gateway, maximumNewRuleDays }: McpAuthoringOptions) {
  const write = createFormWriter(kernel, content)
  const publish = createFormPublisher(kernel, maximumNewRuleDays, content)
  const read = withFormReadScope(kernel, content)
  const generate = gateway && createBuilderAiLoop({ gateway, registries: kernel.registries })

  async function createFromDescription({ title, workspaceId, idempotencyKey, source }: McpFormCreationInput & {
    source: Extract<McpFormCreationInput['source'], { kind: 'description' }>
  }, requestSignal: AbortSignal) {
    const locale = localeSchema.safeParse(source.locale ?? 'en')
    if (!locale.success) throw new WfError('validation.failed', 'Unsupported form language')
    const mode = source.mode ?? 'single'
    const identity = ['mcp.description', title, workspaceId, source.prompt, locale.data, mode]
    const prepared = await read(async (tx, scope, authority) => {
      await requireFormWorkspace(authority, scope, 'forms:create', workspaceId)
      if (!can(scope.permissions, 'ai:use')) throw new WfError('auth.forbidden', 'AI permission is required in this organization')
      const previous = await readTenantCreationResult(tx,
        { tenantId: scope.tenantId, actorId: scope.actor.id, operation: 'form.create' }, idempotencyKey, identity, formMetadataSchema)
      return { previous, scope, enabled: await kernel.enabledTenantPlugins(scope.tenantId, authority) }
    })
    if (prepared.previous) return prepared.previous
    if (!generate) throw new WfError('ai.provider_unavailable', 'Form generation is unavailable')

    const timeout = AbortSignal.timeout(120_000)
    const signal = AbortSignal.any([requestSignal, timeout])
    const events = generate(prepared.scope, { feature: 'builder.generate', instruction: source.prompt, locale: locale.data,
      draft: { schema: createAiGenerationDraft(locale.data, mode), rev: 0, title }, enabled: prepared.enabled, signal })
    try {
      for (;;) {
        const next = await withAiCancellation(signal, () => events.next())
        if (next.done) throw new WfError('ai.proposal_invalid', 'The AI provider did not return a valid proposal')
        const event = next.value
        if (event.type !== 'proposal' || !event.base) continue
        signal.throwIfAborted()
        const proposal = approvedAiFormSchema.safeParse({ base: event.base, transaction: event.transaction })
        if (!proposal.success) throw new WfError('ai.proposal_invalid', 'The AI provider did not return a valid proposal')
        return await write({ title, workspaceId, from: { aiProposal: proposal.data } },
          idempotencyKey, identity)
      }
    } catch (error) {
      if (timeout.aborted && !requestSignal.aborted && error === timeout.reason) throw new WfError('http.request_timeout', 'Form generation took too long')
      throw error
    } finally { void events.return(undefined).catch(() => {}) }
  }

  return {
    createForm(input: McpFormCreationInput, signal: AbortSignal) {
      return mcpToolOutcome(async () => {
        const { title, workspaceId, idempotencyKey, source } = input
        const destination = createFormSchema.safeParse({ title, workspaceId,
          ...(source.kind === 'schema' && { from: { importSchema: source.schema } }) })
        if (!destination.success) throw new WfError('validation.failed', 'Invalid form creation input')
        const form = source.kind === 'description'
          ? await createFromDescription({ ...input, title: destination.data.title, source }, signal)
          : await write(destination.data, idempotencyKey)
        return { id: form.id, title: form.title, workspaceId: form.workspaceId, draftRev: form.draftRev }
      })
    },
    publishForm({ formId, expectedDraftRev, idempotencyKey, notes }: McpFormPublicationInput) {
      return mcpToolOutcome(async () => {
        const input = publishFormSchema.safeParse({ expectedDraftRev, ...(notes !== undefined && { notes }) })
        if (!input.success) throw new WfError('validation.failed', 'Invalid form publication input')
        const result = await publish(formId, input.data, idempotencyKey)
        return { id: result.id, formId: result.formId, version: result.version, draftRev: result.draftRev, publishedAt: result.publishedAt }
      })
    },
  }
}

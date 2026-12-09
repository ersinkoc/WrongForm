import { v } from '@oxog/vld'
import { WfError } from '@wrongform/kernel'
import type { DatabasePools, WorkflowStepContext, WrongformKernel } from '@wrongform/kernel'
import { requireDocumentJobScope, requireDocumentSource, resolveDocumentProvider } from '../documents/render-jobs.js'
import { chooseDocumentTemplate, enqueueDocumentRender } from '../documents/render-request.js'
import { workflowStepDeferred } from './deferred.js'
import type { InvokeWorkflowStep } from './runtime.js'

type DocumentInput = Parameters<WorkflowStepContext<unknown>['actions']['generateDocument']>[0]
const jobStatus = v.enum(['queued', 'ready', 'failed'])
const account = v.string().regex(/^(?:usr|key)_[0-9A-HJKMNP-TV-Z]{26}$/u)
const cannotRender = new Set(['auth.forbidden', 'submissions.not_found', 'tenant.not_found', 'tenant.suspended',
  'documents.not_found', 'validation.document_template', 'plugin.unavailable'])

export function createWorkflowDocumentAction(database: DatabasePools,
  kernel: Pick<WrongformKernel, 'registries' | 'isCurrentPlugin'>, storageAvailable: boolean) {
  return async ({ tx, authority = tx, signal, work, token, step, response }: InvokeWorkflowStep, input: DocumentInput): Promise<boolean> => {
    const { tenantId, runId } = work
    const [existing] = await tx.query(`
      SELECT status FROM core.document_render_jobs WHERE tenant_id = $1 AND workflow_run_id = $2 AND workflow_token_id = $3
    `, [tenantId, runId, token.id])
    if (existing) {
      const status = jobStatus.parse(existing.status)
      if (status === 'queued') throw workflowStepDeferred
      return status === 'ready'
    }
    if (!storageAvailable) return false
    const [published] = await tx.query(`
      SELECT v.published_by AS publisher
      FROM core.workflow_runs r JOIN core.workflow_versions v
        ON v.tenant_id = r.tenant_id AND v.workflow_id = r.workflow_id AND v.version = r.workflow_version
      WHERE r.tenant_id = $1 AND r.id = $2 AND r.submission_id = $3
    `, [tenantId, runId, response.id])
    const publisher = account.safeParse(published?.publisher).data
    if (!publisher) return false
    const actor = { kind: publisher.startsWith('usr_') ? 'user' : 'apiKey', id: publisher } as const
    const origin = { tenantId, actor, locale: response.schema.settings.defaultLocale, now: new Date(token.enteredAt), requestId: work.runId }
    try {
      const permitted = await requireDocumentJobScope(database, authority, origin)
      const source = await requireDocumentSource(tx, permitted, response.id, true, authority)
      const preferred = input.templateId ?? source.defaultTemplateId
      const renderer = () => resolveDocumentProvider(authority, kernel, tenantId)
      if (!preferred && !await renderer()) return false
      const template = await chooseDocumentTemplate(tx, kernel, tenantId, source.formId, preferred, source.formLocale, authority)
      if (preferred && template.kind !== 'overlay' && !await renderer()) return false
      signal.throwIfAborted()
      await enqueueDocumentRender(tx, { ...source, submissionId: response.id,
        workflow: { runId, tokenId: token.id, stepId: step.id } }, origin, template)
    } catch (error) {
      if (error instanceof WfError && cannotRender.has(error.code)) return false
      throw error
    }
    throw workflowStepDeferred
  }
}

export type WorkflowDocumentAction = ReturnType<typeof createWorkflowDocumentAction>

import { patchSubmissionSchema } from '@wrongform/builder-core/query'
import { WfError } from '@wrongform/kernel'
import {
  validateSubmissionAssignee, validateSubmissionStatus, writeSubmissionChanges,
} from '../submissions/metadata.js'
import type { MetadataChange } from '../submissions/metadata.js'
import { readWorkflowResponse } from './environment.js'
import type { InvokeWorkflowStep } from './runtime.js'

type ResponseWriteScope = Pick<InvokeWorkflowStep, 'tx' | 'authority' | 'response' | 'signal'> & {
  readonly work: { readonly tenantId: string; readonly runId: string }
}

export async function writeWorkflowResponseMetadata({ tx, authority = tx, response, signal, work }: ResponseWriteScope,
  submissionId: string, patch: unknown) {
  signal.throwIfAborted()
  const tenantId = work.tenantId
  const errorCode = 'validation.submission_metadata'
  const parsed = patchSubmissionSchema.safeParse(patch)
  if (submissionId !== response.id) throw new WfError('submissions.not_found', 'The response was not found')
  if (!parsed.success || parsed.data.values !== undefined) throw new WfError(errorCode, 'Choose valid response metadata')
  const current = await readWorkflowResponse(tx, tenantId, submissionId, true, authority)
  if (!current) throw new WfError('submissions.not_found', 'The response was not found')

  const { status, tags, assigneeId } = parsed.data
  const changes: MetadataChange[] = []
  if (status !== undefined && status !== current.status) {
    validateSubmissionStatus(status, current.statuses, errorCode)
    changes.push({ type: 'status_changed', data: { from: current.status, to: status } })
  }
  if (assigneeId !== undefined && assigneeId !== current.assigneeId) {
    await validateSubmissionAssignee(authority, tenantId, current.workspaceId, assigneeId, errorCode)
    changes.push({ type: 'assigned', data: { assigneeId } })
  }
  if (tags) {
    const added = tags.filter(tag => !current.tags.includes(tag))
    const removed = current.tags.filter(tag => !tags.includes(tag))
    if (added.length || removed.length) changes.push({ type: 'tagged', data: { added, removed } })
  }
  if (changes.length === 0) return { id: current.id, status: current.status, assigneeId: current.assigneeId, tags: current.tags, updatedAt: current.updatedAt.toISOString() }
  signal.throwIfAborted()
  const updated = await writeSubmissionChanges(tx, { tenantId, actor: { kind: 'system', id: null } }, current.formId, current, changes)
  if (updated.status !== current.status) {
    const [tracked] = await tx.query(`
      SELECT 1 FROM core.workflow_runs run
      JOIN core.workflow_versions version ON version.tenant_id = run.tenant_id AND version.workflow_id = run.workflow_id AND version.version = run.workflow_version
      JOIN core.submissions response ON response.tenant_id = run.tenant_id AND response.id = run.submission_id
        AND response.tracking_token_hash IS NOT NULL AND response.verified_email_hash IS NOT NULL
      WHERE run.tenant_id = $1 AND run.id = $2 AND run.submission_id = $3
        AND version.definition #> '{settings,tracking,enabled}' = 'true'::jsonb
        AND version.definition #> '{settings,tracking,notifyStatus}' = 'true'::jsonb
    `, [tenantId, work.runId, response.id])
    if (tracked) await tx.emit('core.workflow.respondent_status_requested', { runId: work.runId, status: updated.status, revision: updated.revision },
      { subject: { type: 'submission', id: response.id } })
  }
  return updated
}

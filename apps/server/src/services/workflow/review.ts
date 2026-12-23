import { v } from '@oxog/vld'
import { resolveText, WfError } from '@wrongform/kernel'
import type { InstallationKeySource, OutboxTransaction, SqlExecutor, WrongformKernel } from '@wrongform/kernel'
import type { TaskSpec } from '@wrongform/workflow-engine'
import { correctionFields, createSubmissionCorrectionWriter } from '../submissions/corrections.js'
import { readSubmissionCorrectionScope } from '../submissions/edit-scope.js'
import { hasVerifiedResponseEmail } from '../submissions/verified-email.js'
import type { Assignment } from './effects.js'
import type { WorkflowResponse } from './environment.js'
import { workflowTaskDueAt } from './sla.js'

const recipient = v.strictObject({ digest: v.string().regex(/^[0-9a-f]{64}$/u) })
const note = v.string().trim().min(1).max(2000)
type PersistReview = (taskId: string) => Promise<unknown>

export function createWorkflowReviews(kernel: Pick<WrongformKernel, 'isCurrentPlugin'>, masterKey: InstallationKeySource, now: () => Date = () => new Date()) {
  const writeCorrection = createSubmissionCorrectionWriter(masterKey)
  return async (tx: OutboxTransaction, tenantId: string, response: WorkflowResponse, task: TaskSpec, stepId: string,
    enteredAt: string, authority: SqlExecutor = tx): Promise<{ assignment: Assignment, persist: PersistReview } | undefined> => {
    const [row] = await tx.query(`
      SELECT s.verified_email_hash AS digest
      FROM core.submissions s WHERE s.tenant_id = $1 AND s.id = $2 AND s.deleted_at IS NULL AND s.anonymized_at IS NULL
        AND ${hasVerifiedResponseEmail}
      FOR SHARE
    `, [tenantId, response.id])
    const verified = recipient.safeParse(row)
    if (!verified.success) return
    const scope = await readSubmissionCorrectionScope(tx, tenantId, response.formId, response.id, kernel, authority)
    const fields = correctionFields(scope)
    const keys = task.form?.editableKeys
    if (!fields.size || (keys && (!keys.length || keys.length > 200 || new Set(keys).size !== keys.length || keys.some(key => !fields.has(key))))) {
      throw new WfError('workflow.no_editable_fields', 'The original publication has no matching editable fields')
    }
    const { locale } = scope.respondent.session
    const fallback = scope.respondent.form.schema.settings.defaultLocale
    const message = note.safeParse(resolveText(task.instructions ?? {}, locale, fallback))
    if (!message.success) throw new WfError('workflow.no_editable_fields', 'The review instructions are unavailable')
    const dueAt = await workflowTaskDueAt(tx, tenantId, task, enteredAt)
    const createdAt = now()
    const assignment: Assignment = { stepId, type: 'email', id: verified.data.digest, ...(dueAt !== undefined && { dueAt }) }
    return {
      assignment,
      async persist(workflowTaskId) {
        if (dueAt && Date.parse(dueAt) <= createdAt.getTime()) return
        await writeCorrection(tx, { tenantId, submissionId: response.id, note: message.data, fieldKeys: keys ?? null,
          now: createdAt, actor: { type: 'system' }, workflowTaskId, ...(dueAt !== undefined && { dueAt }) }, authority)
      },
    }
  }
}

export type PrepareWorkflowReview = ReturnType<typeof createWorkflowReviews>

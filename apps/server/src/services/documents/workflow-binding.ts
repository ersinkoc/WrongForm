import { v } from '@oxog/vld'
import { WfError } from '@wrongform/kernel'
import type { OutboxTransaction, SqlExecutor } from '@wrongform/kernel'

export const workflowDocumentBindingSchema = v.strictObject({
  runId: v.string().regex(/^wfr_[0-9A-HJKMNP-TV-Z]{26}$/u),
  tokenId: v.string().regex(/^tok_[1-9][0-9]{0,2}$/u),
  stepId: v.string().min(1).max(128),
})
export type WorkflowDocumentBinding = v.infer<typeof workflowDocumentBindingSchema>

export async function assertWorkflowDocumentActive(tx: SqlExecutor, tenantId: string, submissionId: string, binding: WorkflowDocumentBinding, lock: boolean) {
  if (lock) {
    await tx.query('SELECT id FROM core.workflow_runs WHERE tenant_id = $1 AND id = $2 FOR SHARE', [tenantId, binding.runId])
  }
  const [active] = await tx.query(`
    SELECT r.id FROM core.workflow_runs r
    WHERE r.tenant_id = $1 AND r.id = $2 AND r.submission_id = $3 AND r.status IN ('running', 'waiting')
      AND EXISTS (
        SELECT 1 FROM jsonb_array_elements(r.state -> 'tokens') AS entry(token)
        WHERE entry.token ->> 'id' = $4 AND entry.token ->> 'stepId' = $5 AND entry.token ->> 'status' = 'active'
      )
      AND NOT EXISTS (
        SELECT 1 FROM core.workflow_run_inputs i
        WHERE i.tenant_id = r.tenant_id AND i.run_id = r.id AND i.input_key IN ('cancel', 'enter:' || $4)
      )
  `, [tenantId, binding.runId, submissionId, binding.tokenId, binding.stepId])
  if (!active) throw new WfError('conflict.workflow_document_closed', 'The workflow document step is closed')
}

export async function resumeWorkflowDocument(tx: OutboxTransaction, binding: WorkflowDocumentBinding | null) {
  if (!binding) return
  const { runId, tokenId, stepId } = binding
  await tx.emit('core.workflow.step_requested', { tokenId, stepId }, { subject: { type: 'workflow_run', id: runId } })
}

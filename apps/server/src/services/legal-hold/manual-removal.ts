import { appendAudit, WfError } from '@wrongform/kernel'
import type { SqlExecutor } from '@wrongform/kernel'
import type { FormScope } from '../forms/form-access.js'

export async function blocksManualRemoval(tx: SqlExecutor, { tenantId, actor }: FormScope, formId: string, submissionId?: string) {
  const [active] = await tx.query(`
    SELECT h.id FROM core.legal_holds h
    WHERE h.tenant_id = $1 AND h.released_at IS NULL AND (
      (h.subject_type = 'form' AND h.subject_id = $2)
      OR (h.subject_type = 'submission' AND (
        h.subject_id = $3 OR ($3::text IS NULL AND EXISTS (
          SELECT 1 FROM core.submissions s WHERE s.tenant_id = $1 AND s.form_id = $2 AND s.id = h.subject_id
        ))
      ))
    ) LIMIT 1
  `, [tenantId, formId, submissionId ?? null])
  if (!active) return false
  await appendAudit(tx, {
    tenantId, actor: { type: actor.kind, id: actor.id }, action: 'legal_hold.removal_blocked',
    subject: submissionId === undefined ? { type: 'form', id: formId } : { type: 'submission', id: submissionId },
    data: { operation: 'manual_removal' },
  })
  return true
}

export function legalHoldConflict() {
  return new WfError('conflict.legal_hold', 'An active organization hold prevents removal')
}

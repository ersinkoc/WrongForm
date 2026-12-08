import { appendAudit } from '@wrongform/kernel'
import type { SqlExecutor } from '@wrongform/kernel'

export async function hasPrivacyErasureHold(tx: SqlExecutor, tenantId: string, requestId: string) {
  const [active] = await tx.query(`
    SELECT h.id
    FROM core.gdpr_erase_targets e JOIN core.submissions s ON s.tenant_id = e.tenant_id AND s.id = e.submission_id
    JOIN core.legal_holds h ON h.tenant_id = e.tenant_id AND h.released_at IS NULL AND (
      (h.subject_type = 'form' AND h.subject_id = s.form_id)
      OR (h.subject_type = 'submission' AND h.subject_id = s.id)
    )
    WHERE e.tenant_id = $1 AND e.request_id = $2 LIMIT 1
  `, [tenantId, requestId])
  return active !== undefined
}

export function recordPrivacyErasureHold(tx: SqlExecutor, tenantId: string, requestId: string, userId: string) {
  return appendAudit(tx, {
    tenantId, actor: { type: 'user', id: userId }, action: 'legal_hold.removal_blocked',
    subject: { type: 'gdpr_request', id: requestId }, data: { operation: 'gdpr_erasure' },
  })
}

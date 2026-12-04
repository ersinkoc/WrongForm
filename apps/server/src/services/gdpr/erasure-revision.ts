import { v } from '@oxog/vld'
import { WfError } from '@wrongform/kernel'
import type { SqlExecutor } from '@wrongform/kernel'

const count = v.string().regex(/^[0-9]+$/u)

export async function privacyErasureRevision(tx: SqlExecutor, tenantId: string): Promise<string> {
  const [row] = await tx.query(`
    SELECT (
      (SELECT count(*) FROM core.gdpr_requests WHERE tenant_id = $1 AND erase_applied_at IS NOT NULL) +
      (SELECT count(*) FROM core.submission_retention_runs WHERE tenant_id = $1)
    )::text AS revision
  `, [tenantId])
  return count.parse(row?.revision)
}

export async function requireCurrentErasureRevision(tx: SqlExecutor, tenantId: string, revision: string): Promise<void> {
  if (revision !== await privacyErasureRevision(tx, tenantId)) {
    throw new WfError('conflict.gdpr_export_refresh', 'The organization’s erasures changed while the archive was being prepared')
  }
}

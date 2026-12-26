import type { SqlExecutor } from '@wrongform/kernel'

/**
 * Makes a new organization hold wait until this transaction ends. A hold takes FOR KEY SHARE on its form or response, and only
 * FOR UPDATE conflicts with that. Respondent writes lock the session first, and hold creation locks the form before the response.
 */
export async function lockHoldSubjects(tx: SqlExecutor, tenantId: string, submissionIds: readonly string[]) {
  if (!submissionIds.length) return
  const parameters = [tenantId, submissionIds]
  await tx.query(`
    SELECT rs.id FROM core.respondent_sessions rs WHERE rs.tenant_id = $1 AND rs.id IN (
      SELECT s.session_id FROM core.submissions s WHERE s.tenant_id = $1 AND s.id = ANY($2::text[])
    ) ORDER BY rs.id FOR UPDATE
  `, parameters)
  await tx.query(`
    SELECT f.id FROM core.forms f WHERE f.tenant_id = $1 AND f.id IN (
      SELECT s.form_id FROM core.submissions s WHERE s.tenant_id = $1 AND s.id = ANY($2::text[])
    ) ORDER BY f.id FOR UPDATE
  `, parameters)
  await tx.query('SELECT id FROM core.submissions WHERE tenant_id = $1 AND id = ANY($2::text[]) ORDER BY id FOR UPDATE', parameters)
}

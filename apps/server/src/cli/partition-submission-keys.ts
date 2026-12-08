import { v } from '@oxog/vld'
import { WfError } from '@wrongform/kernel'
import type { SqlExecutor } from '@wrongform/kernel'

export const partitionSubmissionCursor = v.string().regex(/^sub_[0-9A-HJKMNP-TV-Z]{26}$/u)
const submissionIds = v.array(v.strictObject({ id: partitionSubmissionCursor }))

export async function backfillSubmissionKeys(tx: SqlExecutor, limit: number, after?: string) {
  await tx.query("SET LOCAL lock_timeout = '500ms'")
  const rows = submissionIds.parse(await tx.query(`
    SELECT id FROM core.submissions WHERE id > COALESCE($1::text, '') ORDER BY id LIMIT $2 FOR NO KEY UPDATE
  `, [after ?? null, limit]))
  if (rows.length === 0) return { inspected: 0, inserted: 0, next: null }
  const ids = rows.map(row => row.id)
  const inserted = await tx.query(`
    INSERT INTO core.submission_keys (id, tenant_id, form_id, number, created_at, edit_token_hash, tracking_token_hash)
    SELECT id, tenant_id, form_id, number, created_at, edit_token_hash, tracking_token_hash
    FROM core.submissions WHERE id = ANY($1::text[]) ORDER BY id
    ON CONFLICT DO NOTHING RETURNING id
  `, [ids])
  const [matching] = await tx.query(`
    SELECT count(*)::int AS count FROM core.submissions s JOIN core.submission_keys k
      ON k.id = s.id AND k.tenant_id = s.tenant_id AND k.form_id = s.form_id AND k.number = s.number AND k.created_at = s.created_at
      AND k.edit_token_hash IS NOT DISTINCT FROM s.edit_token_hash AND k.tracking_token_hash IS NOT DISTINCT FROM s.tracking_token_hash
    WHERE s.id = ANY($1::text[])
  `, [ids])
  if (matching?.count !== ids.length) {
    throw new WfError('partition.submission_key_conflict', 'A response identity conflicts with the partition key registry')
  }
  return { inspected: ids.length, inserted: inserted.length, next: ids.length === limit ? ids.at(-1) ?? null : null }
}

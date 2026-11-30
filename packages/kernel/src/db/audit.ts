import { newId } from '../ids.js'
import type { SqlExecutor } from './pools.js'

interface AuditRecord {
  readonly tenantId: string | null
  readonly actor: { readonly type: string; readonly id: string | null }
  readonly subject: { readonly type: string; readonly id: string | null }
  readonly action: string
  readonly data: Readonly<Record<string, unknown>>
  readonly occurredAt?: string
  readonly sourceEventId?: string
}

export async function appendAudit(sql: SqlExecutor, record: AuditRecord): Promise<void> {
  const { tenantId, sourceEventId, occurredAt, actor, action, subject, data } = record
  await sql.query(`
    WITH assigned AS (
      INSERT INTO core.audit_seq (tenant_key, last_seq)
      SELECT COALESCE($2::text, ''), 1
      WHERE $3::text IS NULL OR NOT EXISTS (SELECT 1 FROM core.audit_log WHERE tenant_id IS NOT DISTINCT FROM $2 AND source_event_id = $3)
      ON CONFLICT (tenant_key) DO UPDATE SET last_seq = audit_seq.last_seq + 1
      RETURNING last_seq
    )
    INSERT INTO core.audit_log (id, tenant_id, source_event_id, seq, occurred_at, actor, action, subject_type, subject_id, data)
    SELECT $1, $2, $3, last_seq, COALESCE($4::timestamptz, clock_timestamp()), $5::jsonb, $6, $7, $8, $9::jsonb FROM assigned
    ON CONFLICT (source_event_id) DO NOTHING
  `, [newId('aud'), tenantId, sourceEventId ?? null, occurredAt ?? null, actor, action, subject.type, subject.id, data])
}

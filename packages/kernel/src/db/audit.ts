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
    SELECT core.write_audit_record($1, $2, $3, $4::timestamptz, $5::jsonb, $6, $7, $8, $9::jsonb)
  `, [newId('aud'), tenantId, sourceEventId ?? null, occurredAt ?? null, actor, action, subject.type, subject.id, data])
}

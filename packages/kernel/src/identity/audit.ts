import type { SqlExecutor } from '../db/pools.js'
import { newId } from '../ids.js'

export type LoginMethod = 'password' | 'magic-link'
export type MfaStage = 'enrollment' | 'verification'

interface AuditData {
  'auth.login.accepted': { method: LoginMethod; mfaPending: boolean }
  'auth.login.failed': { method: LoginMethod }
  'auth.mfa.enrolled': { method: 'totp' }
  'auth.mfa.verified': { method: 'totp' | 'recovery-code' }
  'auth.mfa.failed': { stage: MfaStage }
  'auth.session.revoked': { reason: 'logout' | 'system' }
  'auth.sessions.revoked': { reason: 'mfa-enrollment'; count: number }
  'auth.session.tenant_selected': { tenantId: string }
}

type IdentityAudit = {
  [Action in keyof AuditData]: { readonly action: Action; readonly data: AuditData[Action] }
}[keyof AuditData] & {
  readonly actorUserId?: string
  readonly subject: { readonly type: 'session' | 'user'; readonly id: string | null }
}

export async function writeIdentityAudit(sql: SqlExecutor, { actorUserId, subject, action, data }: IdentityAudit): Promise<void> {
  const actor = actorUserId === undefined ? { type: 'system', id: null } : { type: 'user', id: actorUserId }
  await sql.query(`
    WITH assigned AS (
      INSERT INTO core.audit_seq (tenant_key, last_seq) VALUES ('', 1)
      ON CONFLICT (tenant_key) DO UPDATE SET last_seq = audit_seq.last_seq + 1
      RETURNING last_seq
    )
    INSERT INTO core.audit_log (id, tenant_id, seq, occurred_at, actor, action, subject_type, subject_id, data)
    SELECT $1, NULL, last_seq, clock_timestamp(), $2::jsonb, $3, $4, $5, $6::jsonb FROM assigned
  `, [newId('aud'), actor, action, subject.type, subject.id, data])
}

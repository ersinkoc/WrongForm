import { appendAudit } from '../db/audit.js'
import type { SqlExecutor } from '../db/pools.js'

export type LoginMethod = 'password' | 'magic-link' | 'passkey' | 'oidc' | 'saml'
export type MfaStage = 'enrollment' | 'verification' | 'removal'

interface AuditData {
  'auth.platform_admin.created': Record<string, never>
  'auth.login.accepted': { method: LoginMethod; mfaPending: boolean }
  'auth.login.failed': { method: LoginMethod }
  'auth.password.created': Record<string, never>
  'auth.password.changed': Record<string, never>
  'auth.password.recovered': { method: 'email' | 'passkey' }
  'auth.mfa.enrollment_started': { method: 'totp' }
  'auth.mfa.enrolled': { method: 'totp' }
  'auth.mfa.verified': { method: 'totp' | 'recovery-code' | 'passkey' }
  'auth.mfa.removed': { method: 'totp'; revokedSessions: number }
  'auth.mfa.failed': { stage: MfaStage } | { stage: 'verification'; method: 'passkey' }
  'auth.factors.reset': { verification: 'in-person' | 'video-call' | 'known-phone'; authenticator: boolean; passkeys: number; revokedSessions: number }
  'auth.passkey.registered': Record<string, never>
  'auth.passkey.revoked': Record<string, never>
  'auth.session.revoked': { reason: 'logout' | 'system' | 'account' }
  'auth.session.reauthenticated': { method: 'oidc' | 'saml' }
  'auth.sessions.revoked': { reason: 'mfa-enrollment' | 'password-change' | 'password-recovery' | 'account' | 'platform-admin'; count: number }
  'auth.session.tenant_selected': { tenantId: string }
}

type IdentityAudit = {
  [Action in keyof AuditData]: { readonly action: Action; readonly data: AuditData[Action] }
}[keyof AuditData] & {
  readonly actorUserId?: string
  readonly subject: { readonly type: 'session' | 'user' | 'passkey'; readonly id: string | null }
}

export async function writeIdentityAudit(sql: SqlExecutor, { actorUserId, subject, action, data }: IdentityAudit): Promise<void> {
  const actor = actorUserId === undefined ? { type: 'system', id: null } : { type: 'user', id: actorUserId }
  await appendAudit(sql, { tenantId: null, actor, subject, action, data })
}

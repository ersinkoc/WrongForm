import { v } from '@oxog/vld'
import { appendAudit } from '../db/audit.js'
import type { SqlExecutor } from '../db/pools.js'
import { tenantIdSchema } from '../db/tenant.js'
import { WfError } from '../errors.js'
import { newId } from '../ids.js'
import { createOpaqueToken, digestOpaqueToken, opaqueTokenSchema } from './session-tokens.js'

const marker = 'wf_scim_'
export const scimCredentialId = v.string().regex(/^sct_[0-9A-HJKMNP-TV-Z]{26}$/u)
const actor = v.string().regex(/^usr_[0-9A-HJKMNP-TV-Z]{26}$/u)
const address = v.strictObject({ tenantId: tenantIdSchema, actorId: actor })
const input = address.extend({ name: v.string().trim().min(1).max(120), expiresAt: v.date().nullable() })

export function scimCredentialTenant(token: string): string | null {
  const [secret, tenant, extra] = token.split('.')
  if (!secret?.startsWith(marker) || extra !== undefined || !opaqueTokenSchema.safeParse(secret.slice(marker.length)).success) return null
  return tenantIdSchema.safeParse(tenant).data ?? null
}

export async function issueScimCredential(tx: SqlExecutor, options: v.infer<typeof input>) {
  const { tenantId, actorId, name, expiresAt } = input.parse(options)
  const token = `${marker}${createOpaqueToken()}.${tenantId}`
  const prefix = token.slice(0, marker.length + 6)
  const id = newId('sct')
  const [created] = await tx.query(`
    INSERT INTO core.scim_credentials (id, tenant_id, name, prefix, token_hash, created_by, expires_at)
    SELECT $1,id,$3,$4,$5,$6,$7::timestamptz FROM core.tenants
    WHERE id = $2 AND status = 'active' AND ($7::timestamptz IS NULL OR $7::timestamptz > statement_timestamp())
    FOR SHARE
    RETURNING created_at AS "createdAt"
  `, [id, tenantId, name, prefix, digestOpaqueToken(token), actorId, expiresAt])
  if (!created) throw new WfError('validation.scim_credential', 'Choose an active organization and a future expiration date')
  await appendAudit(tx, { tenantId, actor: { type: 'user', id: actorId }, action: 'scim.credential_created',
    subject: { type: 'scim_credential', id }, data: {} })
  return { id, name, prefix, createdAt: v.date().parse(created.createdAt), expiresAt, token }
}

export async function revokeScimCredential(tx: SqlExecutor, scope: v.infer<typeof address>, id: string): Promise<boolean> {
  const { tenantId, actorId } = address.parse(scope)
  const [revoked] = await tx.query(`UPDATE core.scim_credentials SET revoked_at = clock_timestamp()
    WHERE tenant_id = $1 AND id = $2 AND revoked_at IS NULL RETURNING id`, [tenantId, scimCredentialId.parse(id)])
  if (!revoked) return false
  await appendAudit(tx, { tenantId, actor: { type: 'user', id: actorId }, action: 'scim.credential_revoked',
    subject: { type: 'scim_credential', id }, data: {} })
  return true
}

export async function claimScimCredential(tx: SqlExecutor, token: string, operation: 'read' | 'write' = 'read') {
  const tenantId = scimCredentialTenant(token)
  if (!tenantId) return null
  const hash = digestOpaqueToken(token)
  const [tenant] = await tx.query(`
    SELECT t.id FROM core.tenants t WHERE t.id = $1 AND t.status = 'active' AND EXISTS (
      SELECT 1 FROM core.scim_credentials c WHERE c.tenant_id = t.id AND c.token_hash = $2 AND c.revoked_at IS NULL
        AND (c.expires_at IS NULL OR c.expires_at > clock_timestamp())
    ) ${operation === 'write' ? 'FOR NO KEY UPDATE OF t' : 'FOR SHARE OF t'}
  `, [tenantId, hash])
  if (!tenant) return null
  const [claimed] = await tx.query(`
    UPDATE core.scim_credentials c SET last_used_at = clock_timestamp()
    WHERE c.tenant_id = $1 AND c.token_hash = $2 AND c.revoked_at IS NULL
      AND (c.expires_at IS NULL OR c.expires_at > clock_timestamp()) RETURNING c.id
  `, [tenantId, hash])
  return claimed ? { tenantId, id: scimCredentialId.parse(claimed.id) } : null
}

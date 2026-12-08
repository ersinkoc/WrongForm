import { createHash } from 'node:crypto'
import { v } from '@oxog/vld'
import { createOpaqueToken, digestOpaqueToken, opaqueTokenSchema } from '@wrongform/kernel'
import type { SecretKeyRing, SqlExecutor } from '@wrongform/kernel'

export type PortalKeys = Pick<SecretKeyRing, 'encrypt' | 'decrypt'>
export interface PortalBinding {
  readonly tenantId: string
  readonly providerId: string
  readonly providerRevision: string
}

const version = v.string().regex(/^[1-9][0-9]{0,9}$/u)
const payload = v.string().min(1).regex(/^[A-Za-z0-9_-]+$/u)
const maximumCookie = 3_800
const approvalCookie = v.tuple([opaqueTokenSchema, opaqueTokenSchema, version, payload])
const portalIdentity = v.strictObject({
  issuer: v.string().min(1).max(1_024), subject: v.string().min(1).max(255),
  attributes: v.record(v.string(), v.union([v.string().max(4_096), v.array(v.string().max(4_096)).max(200)])),
})
export type SamlPortalIdentity = v.infer<typeof portalIdentity>

const address = (binding: PortalBinding, approval: string) => ({
  tenantId: binding.tenantId, owner: 'auth-saml', name: `portal:${binding.providerId}:${binding.providerRevision}:${approval}`,
})

export function sealPortalProof(keys: PortalKeys, binding: PortalBinding, identity: SamlPortalIdentity) {
  const approval = createOpaqueToken()
  const browser = createOpaqueToken()
  const { ciphertext, keyVersion } = keys.encrypt(address(binding, approval), JSON.stringify(portalIdentity.parse(identity)))
  const cookie = [approval, browser, String(keyVersion), Buffer.from(ciphertext).toString('base64url')].join('.')
  return cookie.length <= maximumCookie ? { approval, browser, cookie } : null
}

export function readPortalProof(keys: PortalKeys, binding: PortalBinding, cookie: string) {
  if (cookie.length > maximumCookie) return null
  const parsed = approvalCookie.safeParse(cookie.split('.'))
  if (!parsed.success) return null
  const [approval, browser, keyVersion, cipher] = parsed.data
  try {
    const encoded = keys.decrypt(address(binding, approval), Buffer.from(cipher, 'base64url'), Number(keyVersion))
    const identity = portalIdentity.parse(JSON.parse(encoded))
    return { approval, browser, identity }
  } catch { return null }
}

type PortalProof = { readonly approval: string; readonly browser: string }
function approvalParameters({ tenantId, providerId, providerRevision }: PortalBinding, { approval, browser }: PortalProof) {
  return [tenantId, providerId, providerRevision, digestOpaqueToken(approval), digestOpaqueToken(browser)]
}

export async function registerPortalApproval(tx: SqlExecutor, binding: PortalBinding, proof: PortalProof, assertionId: string, validUntil: Date) {
  const assertionHash = createHash('sha256').update(assertionId).digest('hex')
  const [created] = await tx.query(`
    INSERT INTO core.saml_portal_approvals
      (tenant_id, provider_id, provider_revision, approval_hash, browser_hash, assertion_hash, expires_at)
    SELECT p.tenant_id, p.id, p.revision, $4, $5, $6, LEAST($7, statement_timestamp() + INTERVAL '5 minutes')
    FROM core.saml_providers p JOIN core.tenants t ON t.id = p.tenant_id AND t.status = 'active'
    WHERE p.tenant_id = $1 AND p.id = $2 AND p.revision = $3::bigint
      AND p.enabled AND p.portal_login_enabled AND $7::timestamptz > statement_timestamp()
    ON CONFLICT DO NOTHING RETURNING expires_at
  `, [...approvalParameters(binding, proof), assertionHash, validUntil])
  return created !== undefined
}

const approvalPredicate = `tenant_id = $1 AND provider_id = $2 AND provider_revision = $3::bigint
  AND approval_hash = $4 AND browser_hash = $5 AND consumed_at IS NULL AND expires_at > statement_timestamp()`

export async function activePortalApproval(tx: SqlExecutor, binding: PortalBinding, proof: PortalProof) {
  const [row] = await tx.query(`SELECT assertion_hash FROM core.saml_portal_approvals WHERE ${approvalPredicate}`, approvalParameters(binding, proof))
  return row !== undefined
}

export async function consumePortalApproval(tx: SqlExecutor, binding: PortalBinding, proof: PortalProof) {
  const [row] = await tx.query(`
    UPDATE core.saml_portal_approvals SET consumed_at = statement_timestamp()
    WHERE ${approvalPredicate} RETURNING assertion_hash
  `, approvalParameters(binding, proof))
  return row !== undefined
}

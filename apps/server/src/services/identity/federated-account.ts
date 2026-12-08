import { v } from '@oxog/vld'
import { newId, passwordCredentialsSchema, WfError } from '@wrongform/kernel'
import type { SqlExecutor } from '@wrongform/kernel'
import { normalizeDomainHostname } from '../domains/hostname.js'

const userRow = v.strictObject({ id: v.string(), status: v.string(), isPlatformAdmin: v.boolean() })
const nameClaim = v.string().trim().min(1).max(120).regex(/^[^\p{Cc}]+$/u)
const userColumns = 'u.id, u.status, u.is_platform_admin AS "isPlatformAdmin"'

export function invalidFederatedIdentity(): never {
  throw new WfError('auth.invalid_credentials', 'The organization sign-in could not be verified')
}

function activeAccount(value: unknown) {
  const user = userRow.parse(value)
  if (user.status !== 'active' || user.isPlatformAdmin) invalidFederatedIdentity()
  return user.id
}

export async function lockFederatedTenant(tx: SqlExecutor, tenantId: string): Promise<void> {
  const [tenant] = await tx.query(`SELECT id FROM core.tenants WHERE id = $1 AND status = 'active' FOR NO KEY UPDATE`, [tenantId])
  if (!tenant) invalidFederatedIdentity()
}

export async function ownsVerifiedEmailDomain(tx: SqlExecutor, tenantId: string, email: string): Promise<boolean> {
  const hostname = normalizeDomainHostname(email.slice(email.lastIndexOf('@') + 1))
  if (!hostname) return false
  const [domain] = await tx.query(`
    SELECT id FROM core.tenant_domains WHERE tenant_id = $1 AND hostname = $2
      AND archived_at IS NULL AND verified_at IS NOT NULL FOR SHARE
  `, [tenantId, hostname])
  return domain !== undefined
}

/** Runs inside the same identity transaction as membership admission and session issuance. */
export async function linkFederatedAccount(tx: SqlExecutor, { tenantId, method, subject, email: suppliedEmail, name: suppliedName }: {
  readonly tenantId: string
  readonly method: 'oidc' | 'saml'
  readonly subject: string
  readonly email: unknown
  readonly name: unknown
}) {
  const [linkedUser] = await tx.query(`
    SELECT ${userColumns} FROM core.auth_identities a JOIN core.users u ON u.id = a.user_id
    WHERE a.provider = $1 AND a.subject = $2 FOR UPDATE OF u
  `, [method, subject])
  if (linkedUser) return { id: activeAccount(linkedUser), created: false, linked: false }

  const verified = passwordCredentialsSchema.shape.email.safeParse(suppliedEmail)
  if (!verified.success) invalidFederatedIdentity()
  const email = verified.data
  const name = nameClaim.safeParse(suppliedName)
  if (method === 'saml' && !await ownsVerifiedEmailDomain(tx, tenantId, email)) invalidFederatedIdentity()
  const [newUser] = await tx.query(`
    INSERT INTO core.users (id, email, name) VALUES ($1, $2, $3)
    ON CONFLICT (email) DO NOTHING RETURNING id
  `, [newId('usr'), email, name.success ? name.data : email.slice(0, 120)])
  let userId: string
  if (typeof newUser?.id === 'string') {
    userId = newUser.id
  } else {
    if (method === 'oidc' && !await ownsVerifiedEmailDomain(tx, tenantId, email)) invalidFederatedIdentity()
    const [user] = await tx.query(`SELECT ${userColumns} FROM core.users u WHERE u.email = $1 FOR UPDATE`, [email])
    if (!user) invalidFederatedIdentity()
    userId = activeAccount(user)
  }
  await tx.query(`INSERT INTO core.auth_identities (id, user_id, provider, subject) VALUES ($1, $2, $3, $4)`, [newId('aid'), userId, method, subject])
  return { id: userId, created: newUser !== undefined, linked: true }
}

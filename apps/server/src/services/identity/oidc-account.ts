import { createHash } from 'node:crypto'
import { v } from '@oxog/vld'
import { newId, passwordCredentialsSchema, WfError } from '@wrongform/kernel'
import type { SqlExecutor } from '@wrongform/kernel'
import { normalizeDomainHostname } from '../domains/hostname.js'

interface ProviderAttempt {
  readonly tenantId: string
  readonly providerId: string
  readonly providerRevision: string
}

interface VerifiedIdentity {
  readonly issuer: string
  readonly subject: string
  readonly claims: Readonly<Record<string, unknown>>
}

const providerRow = v.strictObject({ issuer: v.string(), clientId: v.string() })
const userRow = v.strictObject({ id: v.string(), status: v.string(), isPlatformAdmin: v.boolean() })
const nameClaim = v.string().trim().min(1).max(120).regex(/^[^\p{Cc}]+$/u)
const userColumns = 'u.id, u.status, u.is_platform_admin AS "isPlatformAdmin"'

function invalidIdentity(): never {
  throw new WfError('auth.invalid_credentials', 'The organization sign-in could not be verified')
}

function activeAccount(value: unknown) {
  const user = userRow.parse(value)
  if (user.status !== 'active' || user.isPlatformAdmin) invalidIdentity()
  return user.id
}

/** Runs inside the same identity transaction as membership admission and session issuance. */
export async function associateOidcAccount(tx: SqlExecutor, attempt: ProviderAttempt, identity: VerifiedIdentity) {
  const { tenantId, providerId, providerRevision } = attempt
  // Use the same lock order as tenant membership management and provider updates.
  const [tenant] = await tx.query(`SELECT id FROM core.tenants WHERE id = $1 AND status = 'active' FOR NO KEY UPDATE`, [tenantId])
  if (!tenant) invalidIdentity()
  const [provider] = await tx.query(`
    SELECT issuer, client_id AS "clientId" FROM core.oidc_providers
    WHERE tenant_id = $1 AND id = $2 AND revision::text = $3 AND enabled FOR SHARE
  `, [tenantId, providerId, providerRevision])
  if (!provider) invalidIdentity()
  const { issuer, clientId } = providerRow.parse(provider)
  if (URL.parse(identity.issuer)?.href !== issuer || identity.subject.length === 0 || identity.subject.length > 255) invalidIdentity()
  const subject = createHash('sha256').update(JSON.stringify([tenantId, providerId, issuer, clientId, identity.subject])).digest('hex')
  const [linkedUser] = await tx.query(`
    SELECT ${userColumns} FROM core.auth_identities a JOIN core.users u ON u.id = a.user_id
    WHERE a.provider = 'oidc' AND a.subject = $1 FOR UPDATE OF u
  `, [subject])
  if (linkedUser) return { id: activeAccount(linkedUser), created: false, linked: false }

  const verified = identity.claims.email_verified === true && passwordCredentialsSchema.shape.email.safeParse(identity.claims.email)
  if (!verified || !verified.success) invalidIdentity()
  const email = verified.data
  const name = nameClaim.safeParse(identity.claims.name)
  const [newUser] = await tx.query(`
    INSERT INTO core.users (id, email, name) VALUES ($1, $2, $3)
    ON CONFLICT (email) DO NOTHING RETURNING id
  `, [newId('usr'), email, name.success ? name.data : email.slice(0, 120)])
  let userId: string
  if (typeof newUser?.id === 'string') {
    userId = newUser.id
  } else {
    const hostname = normalizeDomainHostname(email.slice(email.lastIndexOf('@') + 1))
    if (!hostname) invalidIdentity()
    const [domain] = await tx.query(`
      SELECT id FROM core.tenant_domains WHERE tenant_id = $1 AND hostname = $2
        AND archived_at IS NULL AND verified_at IS NOT NULL FOR SHARE
    `, [tenantId, hostname])
    if (!domain) invalidIdentity()
    const [user] = await tx.query(`SELECT ${userColumns} FROM core.users u WHERE u.email = $1 FOR UPDATE`, [email])
    if (!user) invalidIdentity()
    userId = activeAccount(user)
  }
  await tx.query(`INSERT INTO core.auth_identities (id, user_id, provider, subject) VALUES ($1, $2, 'oidc', $3)`, [newId('aid'), userId, subject])
  return { id: userId, created: newUser !== undefined, linked: true }
}

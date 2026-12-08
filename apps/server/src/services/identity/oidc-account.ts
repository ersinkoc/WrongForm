import { createHash } from 'node:crypto'
import { v } from '@oxog/vld'
import type { SqlExecutor } from '@wrongform/kernel'
import { invalidFederatedIdentity, linkFederatedAccount, lockFederatedTenant } from './federated-account.js'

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

export async function associateOidcAccount(tx: SqlExecutor, { tenantId, providerId, providerRevision }: ProviderAttempt, identity: VerifiedIdentity,
  enforceNetwork?: (tx: SqlExecutor) => Promise<void>) {
  await lockFederatedTenant(tx, tenantId)
  await enforceNetwork?.(tx)
  const [provider] = await tx.query(`
    SELECT issuer, client_id AS "clientId" FROM core.oidc_providers
    WHERE tenant_id = $1 AND id = $2 AND revision::text = $3 AND enabled FOR SHARE
  `, [tenantId, providerId, providerRevision])
  if (!provider) invalidFederatedIdentity()
  const { issuer, clientId } = providerRow.parse(provider)
  if (URL.parse(identity.issuer)?.href !== issuer || identity.subject.length === 0 || identity.subject.length > 255) invalidFederatedIdentity()
  const subject = createHash('sha256').update(JSON.stringify([tenantId, providerId, issuer, clientId, identity.subject])).digest('hex')
  return linkFederatedAccount(tx, { tenantId, method: 'oidc', subject,
    email: identity.claims.email_verified === true ? identity.claims.email : undefined, name: identity.claims.name })
}

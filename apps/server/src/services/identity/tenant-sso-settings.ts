import { v } from '@oxog/vld'
import { isFederatedLogin, readTenantSecurityPolicy, WfError, writeTenantSsoRequirement } from '@wrongform/kernel'
import type { IdentitySessions, SqlExecutor, WrongformKernel } from '@wrongform/kernel'
import { jsonBodyRoute, jsonResponse } from '../../http/json.js'
import type { HttpRoute } from '../../http/route.js'
import { readSessionCredentials } from '../../http/security.js'
import { checkRevision, etagHeader, ifMatch, recordTag } from '../tenancy/record-revision.js'
import { tenantManagement } from '../tenancy/tenant-management.js'
import { ownsVerifiedEmailDomain } from './federated-account.js'
import { supportsFederatedSignIn } from './federated-origin.js'
import { activeOidcProvider } from './oidc-login.js'
import { activeSamlProvider } from './saml-login.js'
import { clientMatchesNetwork } from './tenant-network.js'
import { tenantMfaSupportsSso } from './tenant-mfa-policy.js'

const path = '/api/v1/tenant/sso-policy'
const input = v.strictObject({ required: v.boolean() })
const readiness = v.strictObject({ hasVerifiedDomain: v.boolean(), hasProvider: v.boolean() })
const response = { description: 'Organization SSO requirement', schema: input.extend(readiness.shape), headers: etagHeader }

export function createTenantSsoSettingsRoutes({ kernel, sessions, publicUrl, platformTtlHours }: {
  readonly kernel: Pick<WrongformKernel, 'requests' | 'events' | 'plugins' | 'registries'>
  readonly sessions: Pick<IdentitySessions, 'verify' | 'profile'>
  readonly publicUrl: string
  readonly platformTtlHours: number
}): readonly HttpRoute[] {
  const { read, mutate } = tenantManagement(kernel, 'tenant:manage', 'session')
  const usableOrigin = supportsFederatedSignIn(new URL(publicUrl))
  async function current(tx: SqlExecutor, tenantId: string, clientIp: string | null) {
    const settings = await readTenantSecurityPolicy(tx, tenantId, platformTtlHours)
    if (!settings) throw new WfError('tenant.not_found', 'The organization was not found')
    if (!clientMatchesNetwork(settings.policy.ipAllowlist ?? [], clientIp)) {
      throw new WfError('auth.tenant_network_denied', 'Use an approved network to access this organization')
    }
    const [available] = await tx.query(`
      SELECT EXISTS (SELECT 1 FROM core.tenant_domains WHERE tenant_id = $1 AND archived_at IS NULL AND verified_at IS NOT NULL)
        AS "hasVerifiedDomain",
        (($2::boolean AND EXISTS (
          SELECT 1 FROM core.oidc_providers p JOIN core.secrets secret
            ON secret.tenant_id = p.tenant_id AND secret.owner = 'auth-oidc' AND secret.name = p.id
          WHERE p.tenant_id = $1 AND p.enabled
        )) OR ($3::boolean AND EXISTS (SELECT 1 FROM core.saml_providers WHERE tenant_id = $1 AND enabled))) AS "hasProvider"
    `, [tenantId, usableOrigin && Boolean(activeOidcProvider(kernel)), usableOrigin && Boolean(activeSamlProvider(kernel))])
    return { ...readiness.parse(available), required: settings.policy.enforceSso, supportsSso: tenantMfaSupportsSso(settings.policy), revision: settings.revision }
  }
  function tag(tenantId: string, value: Awaited<ReturnType<typeof current>>) {
    return recordTag(['tenant-sso-policy', tenantId, value.revision, value.hasVerifiedDomain, value.hasProvider])
  }
  function render(tenantId: string, value: Awaited<ReturnType<typeof current>>) {
    return jsonResponse({ required: value.required, hasVerifiedDomain: value.hasVerifiedDomain, hasProvider: value.hasProvider }, 200,
      { 'Cache-Control': 'no-store', ETag: tag(tenantId, value) })
  }
  return [{
    path, method: 'get', operationId: 'readTenantSsoPolicy', summary: 'Read organization SSO requirement',
    authentication: 'required', responses: { 200: response },
    async handler({ clientIp }) {
      return read(async (tx, { tenantId }) => render(tenantId, await current(tx, tenantId, clientIp)))
    },
  }, jsonBodyRoute({
    path, method: 'put', operationId: 'updateTenantSsoPolicy', summary: 'Update organization SSO requirement',
    authentication: 'required', parameters: [ifMatch], body: input, maxBodyBytes: 512, responses: { 200: response },
  }, async ({ request, clientIp }, { required }) => {
    const { token } = readSessionCredentials(request)
    const session = token && await sessions.verify(token)
    if (!session || session.mfaPending) throw new WfError('auth.unauthenticated', 'Authentication is required')
    const email = required && !isFederatedLogin(session.primaryMethod) ? (await sessions.profile(session.userId))?.user.email : undefined
    return mutate(async (tx, { tenantId, actor }) => {
      if (session.tenantId !== tenantId || session.userId !== actor.id) throw new WfError('auth.forbidden', 'An active organization session is required')
      const settings = await current(tx, tenantId, clientIp)
      checkRevision(request, tag(tenantId, settings))
      if (required === settings.required) return render(tenantId, settings)
      if (required) {
        if (!settings.supportsSso) throw new WfError('validation.tenant_mfa_sso_method', 'Allow an authenticator app before combining organization SSO and required MFA')
        if (!settings.hasVerifiedDomain) throw new WfError('validation.tenant_sso_domain_required', 'Verify an organization domain before requiring SSO')
        if (!settings.hasProvider) throw new WfError('validation.tenant_sso_provider_required', 'Configure an active work account provider before requiring SSO')
        if (!isFederatedLogin(session.primaryMethod) && (!email || await ownsVerifiedEmailDomain(tx, tenantId, email))) {
          throw new WfError('validation.tenant_sso_activation_signin_required', 'Sign in with your work account before requiring SSO')
        }
      }
      const updated = await writeTenantSsoRequirement(tx, { tenantId, actorId: actor.id }, settings.revision, required, platformTtlHours)
      return render(tenantId, { ...settings, revision: updated.revision, required: updated.policy.enforceSso })
    })
  })]
}

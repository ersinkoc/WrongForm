import { createHash } from 'node:crypto'
import { v } from '@oxog/vld'
import { createSamlLoginStates, federatedRoleMappingSchema, newSamlBrowserState, oidcAdminDestination, samlProviderIdSchema, samlStateTenant, tenantIdSchema, WfError } from '@wrongform/kernel'
import type { DatabasePools, IdentitySessions, WrongformKernel } from '@wrongform/kernel'
import { slugSchema } from '../../api/schemas/platform-tenancy.js'
import { jsonBodyRoute, jsonResponse, readLimitedText } from '../../http/json.js'
import type { HttpRequest, HttpRoute } from '../../http/route.js'
import { readUniqueCookie } from '../../http/security.js'
import { invalidFederatedIdentity, linkFederatedAccount, lockFederatedTenant } from './federated-account.js'
import { applyFederatedMembership } from './federated-membership.js'
import { samlPublicPath, samlServiceProvider } from './saml-addresses.js'
import { sessionCookies } from './session-http.js'
import type { TenantNetworkPolicy } from './tenant-network.js'
import { supportsFederatedSignIn } from './federated-origin.js'

const base = samlPublicPath
const idParameter = { in: 'path', name: 'id', required: true, schema: samlProviderIdSchema } as const
const tenantParameter = { in: 'query', name: 'tenant', required: true, schema: slugSchema } as const
const listedProvider = v.strictObject({ id: samlProviderIdSchema, name: v.string() })
const listedProviders = v.strictObject({ providers: v.array(listedProvider) })
const startBody = v.strictObject({ tenant: slugSchema, returnTo: oidcAdminDestination })
const startResult = v.strictObject({ authorizationUrl: v.string() })
const storedProvider = v.strictObject({
  providerRevision: v.string(), idpEntityId: v.string(), entryPoint: v.string(), certificates: v.array(v.string()),
  emailAttribute: v.string(), nameAttribute: v.string().nullable(), claimMapping: federatedRoleMappingSchema, tenantSlug: slugSchema,
})
const noStore = { 'Cache-Control': 'no-store' }
const cookieName = 'wf_saml'
const acsFormLimit = 1024 * 1024

interface SamlLoginOptions {
  readonly tenantNetwork?: TenantNetworkPolicy
  readonly publicUrl: string
  readonly database: Pick<DatabasePools, 'withPlatform' | 'withTenant'>
  readonly kernel: Pick<WrongformKernel, 'plugins' | 'registries' | 'events' | 'requests'>
  readonly sessions: Pick<IdentitySessions, 'issueAfterSaml' | 'recordLoginFailure'>
}

function invalidState(): never {
  throw new WfError('auth.invalid_saml_state', 'The organization sign-in request could not be verified')
}

export function activeSamlProvider(kernel: Pick<WrongformKernel, 'plugins' | 'registries'>) {
  const provider = kernel.registries.authProviders.get('auth-saml/saml')
  return provider?.saml && kernel.plugins.status(provider.pluginId)?.state === 'ready' ? provider.saml : null
}

type SamlProvider = NonNullable<ReturnType<typeof activeSamlProvider>>
type SamlIdentity = NonNullable<Awaited<ReturnType<SamlProvider['verify']>>>

function ipLimit(namespace: 'saml-providers-ip' | 'saml-metadata-ip' | 'saml-start-ip' | 'saml-acs-ip') {
  return ({ clientIp }: HttpRequest) => ({ namespace, subject: clientIp ?? 'unavailable', limit: 50, windowMs: 15 * 60_000 })
}

function cookie(id: string, value: string, lifetime: number) {
  return `${cookieName}=${value}; Path=${base}/${id}/acs; Max-Age=${lifetime}; Secure; HttpOnly; SameSite=None`
}

function signInRedirect(id: string, location: string, credentials: readonly string[] = []) {
  const headers = new Headers({ ...noStore, Location: location })
  headers.append('Set-Cookie', cookie(id, '', 0))
  for (const credential of credentials) headers.append('Set-Cookie', credential)
  return new Response(null, { status: 303, headers })
}

async function callbackForm(request: Request) {
  const type = request.headers.get('content-type')?.split(';', 1)[0]?.trim().toLowerCase()
  if (type !== 'application/x-www-form-urlencoded') throw new WfError('http.unsupported_media_type', 'Expected a SAML form response')
  const body = new URLSearchParams(await readLimitedText(request, acsFormLimit))
  const [relayState, duplicateRelay] = body.getAll('RelayState')
  const [response, duplicateResponse] = body.getAll('SAMLResponse')
  if (!relayState || !response || duplicateRelay !== undefined || duplicateResponse !== undefined || body.has('SAMLRequest')) invalidState()
  return { relayState, response }
}

export function createSamlLoginRoutes({ publicUrl, database, kernel, sessions, tenantNetwork }: SamlLoginOptions): readonly HttpRoute[] {
  const canonical = new URL(publicUrl)
  const usable = supportsFederatedSignIn(canonical)
  const states = createSamlLoginStates(database)
  const outbox = kernel.events.outbox

  function onManagementHost(event: HttpRequest) {
    return usable && !event.customDomain && new URL(event.request.url).host === canonical.host
  }

  function requireProvider(event: HttpRequest) {
    if (!onManagementHost(event)) throw new WfError('http.not_found', 'Organization sign-in is unavailable on this address')
    const provider = activeSamlProvider(kernel)
    if (!provider) throw new WfError('plugin.unavailable', 'Organization sign-in is currently unavailable')
    return provider
  }

  async function findTenant(slug: string) {
    const [row] = await database.withPlatform('identity', tx => tx.query(
      `SELECT id FROM core.tenants WHERE slug = $1 AND status = 'active'`, [slug],
    ))
    return tenantIdSchema.safeParse(row?.id)
  }

  function loadConfiguration(tenantId: string, id: string) {
    return database.withTenant(tenantId, async tx => {
      const [row] = await tx.query(`
        SELECT p.idp_entity_id AS "idpEntityId", p.entry_point AS "entryPoint", p.certificates,
          p.email_attribute AS "emailAttribute", p.name_attribute AS "nameAttribute", p.claim_mapping AS "claimMapping",
          p.revision::text AS "providerRevision", t.slug AS "tenantSlug"
        FROM core.saml_providers p JOIN core.tenants t ON t.id = p.tenant_id AND t.status = 'active'
        WHERE p.tenant_id = $1 AND p.id = $2 AND p.enabled
      `, [tenantId, id])
      if (!row) invalidState()
      const { providerRevision, claimMapping, tenantSlug, emailAttribute, nameAttribute, idpEntityId, entryPoint, certificates } = storedProvider.parse(row)
      return { binding: { tenantId, providerId: id, providerRevision }, claimMapping, tenantSlug, emailAttribute, nameAttribute,
        client: { ...samlServiceProvider(canonical, tenantId, id), identityProviderId: idpEntityId, entryPoint, certificates } }
    })
  }

  async function issueSession(configuration: Awaited<ReturnType<typeof loadConfiguration>>, identity: SamlIdentity, event: HttpRequest) {
    if (!outbox) return null
    const { binding, client, claimMapping, emailAttribute, nameAttribute } = configuration
    const { tenantId, providerId, providerRevision } = binding
    const context = kernel.requests.require()
    return database.withPlatform('identity', async tx => {
      await lockFederatedTenant(tx, tenantId)
      await tenantNetwork?.enforceWithin(tx, tenantId, event.clientIp)
      const [current] = await tx.query(`SELECT id FROM core.saml_providers
        WHERE tenant_id = $1 AND id = $2 AND revision = $3::bigint AND idp_entity_id = $4 AND enabled FOR SHARE`,
      [tenantId, providerId, providerRevision, identity.issuer])
      if (!current || identity.issuer !== client.identityProviderId) invalidFederatedIdentity()
      const subject = createHash('sha256').update(JSON.stringify([tenantId, providerId, client.entityId, identity.issuer, identity.subject])).digest('hex')
      const user = await linkFederatedAccount(tx, { tenantId, method: 'saml', subject, email: identity.attributes[emailAttribute],
        name: nameAttribute === null ? undefined : identity.attributes[nameAttribute] })
      const tenantTx = outbox.bind(tx, { tenantId, actor: { kind: 'user', id: user.id }, requestId: context.requestId, now: context.now })
      const assignment = identity.attributes[claimMapping.attribute]
      const claims = claimMapping.source === 'group' && typeof assignment === 'string'
        ? { ...identity.attributes, [claimMapping.attribute]: [assignment] } : identity.attributes
      await applyFederatedMembership(tenantTx, tenantId, user.id, claimMapping, claims)
      return sessions.issueAfterSaml(tx, user.id, binding, { ip: event.clientIp, userAgent: event.request.headers.get('user-agent') })
    }).catch((error: unknown) => {
      if (error instanceof WfError && ['auth.invalid_credentials', 'auth.forbidden', 'auth.tenant_network_denied', 'auth.unauthenticated', 'quota.members',
        'conflict.last_owner', 'tenant.suspended', 'tenant.not_found'].includes(error.code)) return null
      throw error
    })
  }

  return [{
    method: 'get', path: `${base}/providers`, operationId: 'listSignInSamlProviders', summary: 'List an organization’s SAML sign-in providers',
    rateLimit: ipLimit('saml-providers-ip'), parameters: [tenantParameter], responses: { 200: { description: 'Enabled SAML providers', schema: listedProviders } },
    async handler(event) {
      const slug = slugSchema.parse(new URL(event.request.url).searchParams.get('tenant'))
      const tenant = activeSamlProvider(kernel) && onManagementHost(event) ? await findTenant(slug) : null
      const rows = tenant?.success ? await database.withTenant(tenant.data, tx => tx.query(`
        SELECT id, name FROM core.saml_providers WHERE tenant_id = $1 AND enabled ORDER BY name,id LIMIT 30
      `, [tenant.data])) : []
      return jsonResponse({ providers: rows.map(row => listedProvider.parse(row)) }, 200, noStore)
    },
  }, {
    method: 'get', path: `${base}/{id}/metadata`, operationId: 'getSamlServiceProviderMetadata', summary: 'Read SAML service provider metadata',
    rateLimit: ipLimit('saml-metadata-ip'), parameters: [idParameter, tenantParameter],
    responses: { 200: { description: 'Service provider metadata', contentType: 'application/samlmetadata+xml' }, 404: { description: 'Provider unavailable' } },
    async handler(event) {
      const provider = requireProvider(event)
      const id = samlProviderIdSchema.parse(event.params.id)
      const tenant = await findTenant(slugSchema.parse(new URL(event.request.url).searchParams.get('tenant')))
      const available = tenant.success && await database.withTenant(tenant.data, async tx => (await tx.query(`
        SELECT id FROM core.saml_providers WHERE tenant_id = $1 AND id = $2
      `, [tenant.data, id])).length === 1)
      if (!tenant.success || !available) throw new WfError('saml_provider.not_found', 'The SAML provider was not found')
      return new Response(provider.metadata(samlServiceProvider(canonical, tenant.data, id)), { headers: { ...noStore, 'Content-Type': 'application/samlmetadata+xml' } })
    },
  }, jsonBodyRoute({
    method: 'post', path: `${base}/{id}/start`, operationId: 'startSamlSignIn', summary: 'Start organization SAML sign-in',
    rateLimit: ipLimit('saml-start-ip'), parameters: [idParameter], body: startBody, maxBodyBytes: 4_096,
    responses: { 200: { description: 'SAML identity provider URL', schema: startResult } },
  }, async (event, input) => {
    const provider = requireProvider(event)
    if (event.request.headers.get('origin') !== canonical.origin) throw new WfError('auth.forbidden', 'Sign in from the installation address')
    const id = samlProviderIdSchema.parse(event.params.id)
    const tenant = await findTenant(input.tenant)
    if (!tenant.success) invalidState()
    const { binding, client } = await loadConfiguration(tenant.data, id)
    await tenantNetwork?.enforce(tenant.data, event.clientIp)
    const browser = newSamlBrowserState(tenant.data)
    const result = await provider.start(client, browser.relayState).catch(() => {
      throw new WfError('plugin.unavailable', 'The identity provider is currently unavailable')
    })
    const target = URL.parse(result.url)
    const configured = new URL(client.entryPoint)
    if (!target || target.origin !== configured.origin || target.pathname !== configured.pathname || target.username || target.password || target.hash ||
        !await states.bind({ ...binding, requestId: result.requestId, returnTo: input.returnTo }, browser)) invalidState()
    return jsonResponse({ authorizationUrl: target.href }, 200, { ...noStore, 'Set-Cookie': cookie(id, browser.browserProof, 300) })
  }), {
    method: 'post', path: `${base}/{id}/acs`, operationId: 'finishSamlSignIn', summary: 'Verify an organization’s SAML response',
    parameters: [idParameter], rateLimit: ipLimit('saml-acs-ip'),
    responses: { 303: { description: 'Redirect to management or second factor verification' }, 401: { description: 'Invalid sign-in proof' } },
    async handler(event) {
      const provider = requireProvider(event)
      const id = samlProviderIdSchema.parse(event.params.id)
      const { relayState, response } = await callbackForm(event.request)
      const tenantId = samlStateTenant(relayState)
      const browserProof = readUniqueCookie(event.request, cookieName)
      if (!tenantId || !browserProof) invalidState()
      const configuration = await loadConfiguration(tenantId, id)
      const proof = await states.consume(configuration.binding, { relayState, browserProof })
      if (!proof) invalidState()
      const identity = await provider.verify(configuration.client, { ...proof, response })
      const session = identity && activeSamlProvider(kernel) === provider ? await issueSession(configuration, identity, event) : null
      const redirect = { tenant: configuration.tenantSlug, returnTo: proof.returnTo }
      if (!session) {
        await sessions.recordLoginFailure('saml')
        return signInRedirect(id, `/admin/login?${new URLSearchParams({ ...redirect, samlError: '1' })}`)
      }
      const location = session.mfaPending
        ? `/admin/login?${new URLSearchParams({ ...redirect, challengeId: session.id })}` : proof.returnTo
      return signInRedirect(id, location, sessionCookies(session))
    },
  }]
}

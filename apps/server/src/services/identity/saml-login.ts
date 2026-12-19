import { createHash } from 'node:crypto'
import { v } from '@oxog/vld'
import { createSamlLoginStates, federatedRoleMappingSchema, newSamlBrowserState, oidcAdminDestination, opaqueTokenSchema, passwordCredentialsSchema, samlProviderIdSchema, samlStateTenant, tenantIdSchema, WfError } from '@wrongform/kernel'
import type { DatabasePools, IdentitySessions, SqlExecutor, WrongformKernel } from '@wrongform/kernel'
import { slugSchema } from '../../api/schemas/platform-tenancy.js'
import { invalidFormResponse, readFormPayload } from '../../http/form-proof.js'
import { jsonBodyRoute, jsonResponse } from '../../http/json.js'
import { requireDocumentNavigation } from '../../http/navigation-context.js'
import type { HttpRequest, HttpRoute } from '../../http/route.js'
import { invalidFederatedIdentity, linkFederatedAccount, lockFederatedTenant, ownsVerifiedEmailDomain } from './federated-account.js'
import { applyFederatedMembership } from './federated-membership.js'
import { samlPortalPath, samlPublicPath, samlServiceProvider } from './saml-addresses.js'
import { activePortalApproval, consumePortalApproval, readPortalProof, registerPortalApproval, sealPortalProof } from './saml-portal-proof.js'
import type { PortalKeys } from './saml-portal-proof.js'
import { renderSamlPortalConfirmation } from './saml-portal-view.js'
import { issuedSessionCookies, sessionProof } from './session-http.js'
import type { TenantSessionPolicy } from './tenant-sso-policy.js'
import type { TenantNetworkPolicy } from './tenant-network.js'
import { supportsFederatedSignIn } from './federated-origin.js'
import { createFederatedProofCookie } from './federated-proof-cookie.js'
import { finishFederatedReauthentication, reauthenticationDestination, reauthenticationFailure } from './federated-reauthentication.js'

const base = samlPublicPath
const documentNavigationRefusal = { description: 'The browser request context is not a top-level document navigation' }
const idParameter = { in: 'path', name: 'id', required: true, schema: samlProviderIdSchema } as const
const tenantParameter = { in: 'query', name: 'tenant', required: true, schema: slugSchema } as const
const listedProvider = v.strictObject({ id: samlProviderIdSchema, name: v.string() })
const listedProviders = v.strictObject({ providers: v.array(listedProvider) })
const startBody = v.strictObject({ tenant: slugSchema, returnTo: oidcAdminDestination })
const startResult = v.strictObject({ authorizationUrl: v.string() })
const storedProvider = v.strictObject({
  providerRevision: v.string(), idpEntityId: v.string(), entryPoint: v.string(), certificates: v.array(v.string()),
  emailAttribute: v.string(), nameAttribute: v.string().nullable(), claimMapping: federatedRoleMappingSchema, tenantSlug: slugSchema, tenantName: v.string(),
})
const noStore = { 'Cache-Control': 'no-store' }
const proofCookie = createFederatedProofCookie('wf_saml', id => `${base}/${id}/acs`, 'None')
const portalCookie = createFederatedProofCookie('wf_saml_portal', id => samlPortalPath(id) + '/confirm', 'Lax')
const acsFormLimit = 1024 * 1024

interface SamlLoginOptions {
  readonly tenantNetwork?: TenantNetworkPolicy
  readonly tenantSso?: TenantSessionPolicy
  readonly secretKeys?: PortalKeys
  readonly publicUrl: string
  readonly database: Pick<DatabasePools, 'withPlatform' | 'withTenant'>
  readonly kernel: Pick<WrongformKernel, 'plugins' | 'registries' | 'events' | 'requests'>
  readonly sessions: Pick<IdentitySessions, 'issueAfterSaml' | 'recordLoginFailure' | 'beginFederatedReauthentication' | 'completeFederatedReauthentication'>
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

function signInRedirect(id: string, location: string, credentials: readonly string[] = []) {
  const headers = new Headers({ ...noStore, Location: location })
  proofCookie.write(headers, id, '', 0)
  for (const credential of credentials) headers.append('Set-Cookie', credential)
  return new Response(null, { status: 303, headers })
}

function portalRedirect(id: string, location: string, value: string, lifetime: number, credentials: readonly string[] = []) {
  const headers = new Headers({ ...noStore, Location: location })
  portalCookie.write(headers, id, value, lifetime)
  for (const credential of credentials) headers.append('Set-Cookie', credential)
  return new Response(null, { status: 303, headers })
}

async function samlForm(request: Request, maximum = acsFormLimit) {
  const type = request.headers.get('content-type')?.split(';', 1)[0]?.trim().toLowerCase()
  if (type !== 'application/x-www-form-urlencoded') throw new WfError('http.unsupported_media_type', 'Expected a SAML form response')
  return readFormPayload(request, maximum)
}

async function callbackForm(request: Request) {
  const body = await samlForm(request)
  const [relayState, duplicateRelay] = body.getAll('RelayState')
  const [response, duplicateResponse] = body.getAll('SAMLResponse')
  if (!relayState || !response || duplicateRelay !== undefined || duplicateResponse !== undefined || body.has('SAMLRequest')) invalidState()
  return { relayState, response }
}

export function createSamlLoginRoutes({ publicUrl, database, kernel, sessions, tenantNetwork, tenantSso, secretKeys }: SamlLoginOptions): readonly HttpRoute[] {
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

  function loadConfiguration(tenantId: string, id: string, portal = false) {
    return database.withTenant(tenantId, async tx => {
      const [row] = await tx.query(`
        SELECT p.idp_entity_id AS "idpEntityId", p.entry_point AS "entryPoint", p.certificates,
          p.email_attribute AS "emailAttribute", p.name_attribute AS "nameAttribute", p.claim_mapping AS "claimMapping",
          p.revision::text AS "providerRevision", t.slug AS "tenantSlug", t.name AS "tenantName"
        FROM core.saml_providers p JOIN core.tenants t ON t.id = p.tenant_id AND t.status = 'active'
        WHERE p.tenant_id = $1 AND p.id = $2 AND p.enabled AND (NOT $3::boolean OR p.portal_login_enabled)
      `, [tenantId, id, portal])
      if (!row) invalidState()
      const { providerRevision, claimMapping, tenantSlug, tenantName, emailAttribute, nameAttribute, idpEntityId, entryPoint, certificates } = storedProvider.parse(row)
      return { binding: { tenantId, providerId: id, providerRevision }, claimMapping, tenantSlug, tenantName, emailAttribute, nameAttribute,
        client: { ...samlServiceProvider(canonical, tenantId, id), identityProviderId: idpEntityId, entryPoint, certificates } }
    })
  }

  type Configuration = Awaited<ReturnType<typeof loadConfiguration>>

  async function start(event: HttpRequest, provider: SamlProvider, { binding, client }: Configuration, returnTo: string,
    reauthentication?: Awaited<ReturnType<IdentitySessions['beginFederatedReauthentication']>>['proof']) {
    await tenantNetwork?.enforce(binding.tenantId, event.clientIp)
    const browser = newSamlBrowserState(binding.tenantId)
    const result = await provider.start(client, browser.relayState, reauthentication && { reauthenticate: true }).catch(() => {
      throw new WfError('plugin.unavailable', 'The identity provider is currently unavailable')
    })
    const target = URL.parse(result.url)
    const configured = new URL(client.entryPoint)
    if (!target || target.origin !== configured.origin || target.pathname !== configured.pathname || target.username || target.password || target.hash ||
        !await states.bind({ ...binding, requestId: result.requestId, returnTo, ...(reauthentication && { reauthentication }) }, browser)) invalidState()
    const headers = new Headers(noStore)
    proofCookie.write(headers, binding.providerId, browser.browserProof, 300)
    return jsonResponse({ authorizationUrl: target.href }, 200, headers)
  }

  function subjectDigest({ binding, client }: Configuration, identity: SamlIdentity) {
    return createHash('sha256').update(JSON.stringify([binding.tenantId, binding.providerId, client.entityId, identity.issuer, identity.subject])).digest('hex')
  }

  async function portalEmail(tx: SqlExecutor, configuration: Configuration, identity: SamlIdentity) {
    const { binding, emailAttribute } = configuration
    const address = passwordCredentialsSchema.shape.email.safeParse(identity.attributes[emailAttribute])
    if (!address.success || !await ownsVerifiedEmailDomain(tx, binding.tenantId, address.data)) return null
    const [linked] = await tx.query(`
      SELECT u.email::text AS email, u.status, u.is_platform_admin AS "platformAdmin"
      FROM core.auth_identities a JOIN core.users u ON u.id = a.user_id
      WHERE a.provider = 'saml' AND a.subject = $1 FOR UPDATE OF u
    `, [subjectDigest(configuration, identity)])
    if (linked && (linked.email !== address.data || linked.status !== 'active' || linked.platformAdmin !== false)) return null
    return address.data
  }

  async function issueSession(configuration: Configuration, identity: SamlIdentity, event: HttpRequest,
    portal?: Parameters<typeof consumePortalApproval>[2]) {
    if (!outbox) return null
    const { binding, client, claimMapping, emailAttribute, nameAttribute } = configuration
    const { tenantId, providerId, providerRevision } = binding
    const context = kernel.requests.require()
    return database.withPlatform('identity', async tx => {
      await lockFederatedTenant(tx, tenantId)
      await tenantNetwork?.enforceWithin(tx, tenantId, event.clientIp)
      const [current] = await tx.query(`SELECT id FROM core.saml_providers
        WHERE tenant_id = $1 AND id = $2 AND revision = $3::bigint AND idp_entity_id = $4 AND enabled
          AND (NOT $5::boolean OR portal_login_enabled) FOR SHARE`,
      [tenantId, providerId, providerRevision, identity.issuer, portal !== undefined])
      if (!current || identity.issuer !== client.identityProviderId) invalidFederatedIdentity()
      if (portal && (!await consumePortalApproval(tx, binding, portal) || !await portalEmail(tx, configuration, identity))) invalidState()
      const subject = subjectDigest(configuration, identity)
      const user = await linkFederatedAccount(tx, { tenantId, method: 'saml', subject, email: identity.attributes[emailAttribute],
        name: nameAttribute === null ? undefined : identity.attributes[nameAttribute] })
      const tenantTx = outbox.bind(tx, { tenantId, actor: { kind: 'user', id: user.id }, requestId: context.requestId, now: context.now })
      const assignment = identity.attributes[claimMapping.attribute]
      const claims = claimMapping.source === 'group' && typeof assignment === 'string'
        ? { ...identity.attributes, [claimMapping.attribute]: [assignment] } : identity.attributes
      await applyFederatedMembership(tenantTx, tenantId, user.id, claimMapping, claims)
      const session = await sessions.issueAfterSaml(tx, user.id, binding, { ip: event.clientIp, userAgent: event.request.headers.get('user-agent') })
      if (portal && !session.mfaPending) await tenantSso?.enforceWithin(tx, tenantId, session)
      return session
    }).catch((error: unknown) => {
      if (error instanceof WfError && ['auth.invalid_credentials', 'auth.forbidden', 'auth.tenant_network_denied', 'auth.unauthenticated', 'quota.members',
        'conflict.last_owner', 'tenant.suspended', 'tenant.not_found', 'auth.invalid_saml_state', 'auth.tenant_mfa_required'].includes(error.code)) return null
      throw error
    })
  }

  async function loadPortal(id: string, event: HttpRequest) {
    if (!secretKeys || !onManagementHost(event)) throw new WfError('http.not_found', 'Organization portal sign-in is unavailable')
    if (!activeSamlProvider(kernel)?.verifyPortal) throw new WfError('plugin.unavailable', 'Organization portal sign-in is currently unavailable')
    const [row] = await database.withPlatform('identity', tx => tx.query(`
      SELECT p.tenant_id AS "tenantId" FROM core.saml_providers p
      JOIN core.tenants t ON t.id = p.tenant_id AND t.status = 'active'
      WHERE p.id = $1 AND p.enabled AND p.portal_login_enabled
    `, [id]))
    const tenantId = tenantIdSchema.safeParse(row?.tenantId)
    if (!tenantId.success) invalidState()
    await tenantNetwork?.enforce(tenantId.data, event.clientIp)
    return { keys: secretKeys, configuration: await loadConfiguration(tenantId.data, id, true) }
  }

  function approvalLink(id: string) { return samlPortalPath(id) + '/confirm' }

  async function readApproval(event: HttpRequest) {
    const id = samlProviderIdSchema.parse(event.params.id)
    const cookieValue = portalCookie.read(event.request)
    if (!cookieValue) return null
    const { keys, configuration } = await loadPortal(id, event)
    const proof = readPortalProof(keys, configuration.binding, cookieValue)
    if (!proof) return null
    const { binding } = configuration
    if (!await database.withTenant(binding.tenantId, tx => activePortalApproval(tx, binding, proof))) return null
    return { id, configuration, proof }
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
      return new Response(provider.metadata(samlServiceProvider(canonical, tenant.data, id)), {
        headers: { ...noStore, 'Content-Type': 'application/samlmetadata+xml; charset=utf-8' },
      })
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
    return start(event, provider, await loadConfiguration(tenant.data, id), input.returnTo)
  }), {
    method: 'post', path: `${base}/reauthenticate`, operationId: 'reauthenticateSamlSession', summary: 'Verify the current SAML session again',
    rateLimit: ipLimit('saml-start-ip'), responses: { 200: { description: 'SAML identity provider URL', schema: startResult } },
    async handler(event) {
      const provider = requireProvider(event)
      if (event.request.headers.get('origin') !== canonical.origin) throw new WfError('auth.forbidden', 'Sign in from the installation address')
      const { scope, proof } = await sessions.beginFederatedReauthentication(sessionProof(event.request), 'saml')
      const configuration = await loadConfiguration(scope.tenantId, scope.providerId)
      if (scope.providerRevision !== configuration.binding.providerRevision) invalidState()
      return start(event, provider, configuration, reauthenticationDestination, proof)
    },
  }, {
    method: 'post', path: `${base}/{id}/acs`, operationId: 'finishSamlSignIn', summary: 'Verify an organization’s SAML response',
    parameters: [idParameter], rateLimit: ipLimit('saml-acs-ip'),
    responses: { 303: { description: 'Redirect to management or second factor verification' }, 400: invalidFormResponse,
      401: { description: 'Invalid sign-in proof' }, 403: documentNavigationRefusal },
    async handler(event) {
      requireDocumentNavigation(event.request.headers, 'Open the organization sign-in return as a page')
      const provider = requireProvider(event)
      const id = samlProviderIdSchema.parse(event.params.id)
      const { relayState, response } = await callbackForm(event.request)
      const tenantId = samlStateTenant(relayState)
      const browserProof = proofCookie.read(event.request)
      if (!tenantId || !browserProof) invalidState()
      const configuration = await loadConfiguration(tenantId, id)
      const proof = await states.consume(configuration.binding, { relayState, browserProof })
      if (!proof) invalidState()
      const identity = await provider.verify(configuration.client, { requestId: proof.requestId, startedAt: proof.startedAt, response,
        ...(proof.reauthentication && { reauthenticate: true }) })
      if (proof.reauthentication) {
        const { reauthentication } = proof
        const authenticatedAt = identity?.authenticatedAt
        const credentials = identity && authenticatedAt && identity.issuer === configuration.client.identityProviderId && activeSamlProvider(kernel) === provider
          ? await finishFederatedReauthentication(() => sessions.completeFederatedReauthentication('saml', configuration.binding,
            reauthentication, subjectDigest(configuration, identity), authenticatedAt,
            tenantNetwork && (tx => tenantNetwork.enforceWithin(tx, tenantId, event.clientIp)))) : null
        if (!credentials) await sessions.recordLoginFailure('saml')
        return credentials ? signInRedirect(id, reauthenticationDestination, issuedSessionCookies(credentials)) : signInRedirect(id, reauthenticationFailure)
      }
      const session = identity && activeSamlProvider(kernel) === provider ? await issueSession(configuration, identity, event) : null
      const redirect = { tenant: configuration.tenantSlug, returnTo: proof.returnTo }
      if (!session) {
        await sessions.recordLoginFailure('saml')
        return signInRedirect(id, `/admin/login?${new URLSearchParams({ ...redirect, samlError: '1' })}`)
      }
      const location = session.mfaPending
        ? `/admin/login?${new URLSearchParams({ ...redirect, challengeId: session.id })}` : proof.returnTo
      return signInRedirect(id, location, issuedSessionCookies(session))
    },
  }, {
    method: 'post', path: `${base}/{id}/portal`, operationId: 'receiveSamlPortalResponse', summary: 'Receive a portal-initiated SAML response',
    parameters: [idParameter], rateLimit: ipLimit('saml-acs-ip'),
    responses: { 303: { description: 'Open the account confirmation' }, 400: invalidFormResponse,
      401: { description: 'SAML portal response unavailable' }, 403: documentNavigationRefusal },
    async handler(event) {
      requireDocumentNavigation(event.request.headers, 'Open the organization sign-in return as a page')
      const provider = requireProvider(event)
      const id = samlProviderIdSchema.parse(event.params.id)
      const { keys, configuration } = await loadPortal(id, event)
      const body = await samlForm(event.request)
      const [response, duplicate] = body.getAll('SAMLResponse')
      if (!response || duplicate !== undefined || body.has('SAMLRequest') || !provider.verifyPortal) invalidState()
      const { binding, client, claimMapping, emailAttribute, nameAttribute } = configuration
      const verified = await provider.verifyPortal({ ...client, callbackUrl: new URL(samlPortalPath(id), canonical).href }, response)
      if (!verified || activeSamlProvider(kernel) !== provider) invalidState()
      const { issuer, subject, assertionId, validUntil } = verified
      const attributes = Object.fromEntries([...new Set([emailAttribute, nameAttribute, claimMapping.attribute])].flatMap(name => {
        if (name === null || !Object.hasOwn(verified.attributes, name)) return []
        const value = verified.attributes[name]
        return value === undefined ? [] : [[name, value]]
      }))
      const identity = { issuer, subject, attributes }
      const email = await database.withPlatform('identity', tx => portalEmail(tx, configuration, identity))
      if (!email) invalidState()
      const draft = sealPortalProof(keys, binding, identity)
      if (!draft || !await database.withTenant(binding.tenantId, tx => registerPortalApproval(tx, binding, draft, assertionId, validUntil))) invalidState()
      const seconds = Math.max(1, Math.min(300, Math.ceil((validUntil.getTime() - Date.now()) / 1_000)))
      return portalRedirect(id, approvalLink(id), draft.cookie, seconds)
    },
  }, {
    method: 'get', path: `${base}/{id}/portal/confirm`, operationId: 'openSamlPortalConfirmation', summary: 'Review the account and organization',
    parameters: [idParameter], rateLimit: ipLimit('saml-start-ip'),
    responses: { 200: { description: 'Account confirmation page' }, 410: { description: 'Confirmation unavailable' } },
    async handler(event) {
      const ready = await readApproval(event)
      if (!ready) return renderSamlPortalConfirmation(event)
      const { configuration, proof, id } = ready
      const email = await database.withPlatform('identity', tx => portalEmail(tx, configuration, proof.identity))
      return renderSamlPortalConfirmation(event, email ? {
        email, organization: configuration.tenantName, approval: proof.approval, action: approvalLink(id),
      } : undefined)
    },
  }, {
    method: 'post', path: `${base}/{id}/portal/confirm`, operationId: 'confirmSamlPortalSignIn', summary: 'Confirm portal sign-in in this browser',
    parameters: [idParameter], rateLimit: ipLimit('saml-start-ip'),
    responses: { 303: { description: 'Continue to organization or second factor' }, 400: invalidFormResponse,
      403: { description: 'The browser request context or confirmation proof is invalid' }, 410: { description: 'Confirmation unavailable' } },
    async handler(event) {
      const origin = event.request.headers.get('origin')
      const browserForm = origin === 'null' && event.request.headers.get('sec-fetch-site') === 'same-origin'
      if (origin !== canonical.origin && !browserForm) throw new WfError('auth.csrf_invalid', 'The sign-in confirmation origin is invalid')
      requireDocumentNavigation(event.request.headers, 'Open the sign-in confirmation as a page')
      const ready = await readApproval(event)
      if (!ready) return renderSamlPortalConfirmation(event)
      const [approval, duplicate] = (await samlForm(event.request, 1_024)).getAll('approval')
      if (duplicate !== undefined || !opaqueTokenSchema.safeParse(approval).success || approval !== ready.proof.approval) {
        throw new WfError('auth.csrf_invalid', 'The sign-in confirmation could not be verified')
      }
      requireProvider(event)
      const { id, configuration, proof } = ready
      const session = await issueSession(configuration, proof.identity, event, proof)
      const portalHome = '/admin/'
      const details = { tenant: configuration.tenantSlug, returnTo: portalHome }
      if (!session) {
        await sessions.recordLoginFailure('saml')
        return portalRedirect(id, '/admin/login?' + new URLSearchParams({ ...details, samlError: '1' }), '', 0)
      }
      const location = session.mfaPending ? '/admin/login?' + new URLSearchParams({ ...details, challengeId: session.id }) : portalHome
      return portalRedirect(id, location, '', 0, issuedSessionCookies(session))
    },
  }]
}

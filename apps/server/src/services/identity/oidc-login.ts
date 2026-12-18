import { v } from '@oxog/vld'
import { createOidcLoginStates, createSafeFetch, federatedRoleMappingSchema, oidcAdminDestination, oidcStateTenant, tenantIdSchema, WfError } from '@wrongform/kernel'
import type { DatabasePools, IdentitySessions, SecretKeyRing, SecretStore, WrongformKernel } from '@wrongform/kernel'
import { slugSchema } from '../../api/schemas/platform-tenancy.js'
import { jsonBodyRoute, jsonResponse } from '../../http/json.js'
import type { HttpRequest, HttpRoute } from '../../http/route.js'
import { associateOidcAccount, oidcAccountSubject } from './oidc-account.js'
import { applyFederatedMembership } from './federated-membership.js'
import { issuedSessionCookies, sessionProof } from './session-http.js'
import type { TenantNetworkPolicy } from './tenant-network.js'
import { supportsFederatedSignIn } from './federated-origin.js'
import { createFederatedProofCookie } from './federated-proof-cookie.js'
import { finishFederatedReauthentication, reauthenticationDestination, reauthenticationFailure } from './federated-reauthentication.js'

const base = '/api/v1/auth/oidc'
const providerId = v.string().regex(/^oid_[0-9A-HJKMNP-TV-Z]{26}$/u)
const idParameter = { in: 'path', name: 'id', required: true, schema: providerId } as const
const tenantParameter = { in: 'query', name: 'tenant', required: true, schema: slugSchema } as const
const listedProvider = v.strictObject({ id: providerId, name: v.string() })
const listedProviders = v.strictObject({ providers: v.array(listedProvider) })
const startBody = v.strictObject({ tenant: slugSchema, returnTo: oidcAdminDestination })
const startResult = v.strictObject({ authorizationUrl: v.string() })
const configRow = v.strictObject({
  issuer: v.string(), clientId: v.string(), scopes: v.array(v.string()), trustedOrigins: v.array(v.string()),
  providerRevision: v.string(), claimMapping: federatedRoleMappingSchema, tenantSlug: slugSchema,
})
const noStore = { 'Cache-Control': 'no-store' }
const proofCookie = createFederatedProofCookie('wf_oidc', id => `${base}/${id}/callback`, 'Lax')
const providerName = 'auth-oidc/oidc'

interface OidcLoginOptions {
  readonly tenantNetwork?: TenantNetworkPolicy
  readonly publicUrl: string
  readonly database: Pick<DatabasePools, 'withPlatform' | 'withTenant'>
  readonly kernel: Pick<WrongformKernel, 'plugins' | 'registries' | 'events' | 'requests'>
  readonly secrets: Pick<SecretStore, 'getWithin'>
  readonly secretKeys: Pick<SecretKeyRing, 'encrypt' | 'decrypt'>
  readonly sessions: Pick<IdentitySessions, 'issueAfterOidc' | 'recordLoginFailure' | 'beginFederatedReauthentication' | 'completeFederatedReauthentication'>
  readonly publicFetch?: typeof createSafeFetch
}

function invalidState(): never {
  throw new WfError('auth.invalid_oidc_state', 'The organization sign-in request could not be verified')
}

function requireCallbackNavigation(headers: Headers): void {
  const mode = headers.get('sec-fetch-mode')
  const destination = headers.get('sec-fetch-dest')
  if (mode === null && destination === null && !headers.has('sec-fetch-site') && !headers.has('sec-fetch-user')) return
  if (mode !== 'navigate' || destination !== 'document') {
    throw new WfError('auth.forbidden', 'Open the organization sign-in return as a page')
  }
}

export function activeOidcProvider(kernel: Pick<WrongformKernel, 'plugins' | 'registries'>) {
  const provider = kernel.registries.authProviders.get(providerName)
  return provider?.oidc && kernel.plugins.status(provider.pluginId)?.state === 'ready' ? provider.oidc : null
}

function ipLimit(namespace: 'oidc-providers-ip' | 'oidc-start-ip' | 'oidc-callback-ip') {
  return ({ clientIp }: HttpRequest) => ({ namespace, subject: clientIp ?? 'unavailable', limit: 50, windowMs: 15 * 60_000 })
}

function providerOrigins(issuer: string, trustedOrigins: readonly string[]) {
  return new Set([new URL(issuer).origin, ...trustedOrigins])
}

function allowDestination(target: URL, allowed: ReadonlySet<string>) {
  return target.protocol === 'https:' && !target.username && !target.password && !target.hash && allowed.has(target.origin)
}

function connection(allowed: ReadonlySet<string>, publicFetch: typeof createSafeFetch) {
  const fetch = publicFetch([...allowed].map(origin => new URL(origin).hostname.replace(/^\[|\]$/gu, '')), { maximumBytes: 512 * 1024 })
  return (target: URL, init: RequestInit) => {
    if (!allowDestination(target, allowed)) throw new WfError('network.host_denied', 'The identity provider’s endpoint is unavailable')
    return fetch(target.href, { ...init, redirect: 'error', timeoutMs: 8_000 })
  }
}

function signInRedirect(id: string, location: string, credentials: readonly string[] = []) {
  const headers = new Headers({ ...noStore, Location: location })
  proofCookie.write(headers, id, '', 0)
  for (const cookie of credentials) headers.append('Set-Cookie', cookie)
  return new Response(null, { status: 303, headers })
}

export function createOidcLoginRoutes({ publicUrl, database, kernel, secretKeys, secrets, sessions, tenantNetwork, publicFetch = createSafeFetch }: OidcLoginOptions): readonly HttpRoute[] {
  const canonical = new URL(publicUrl)
  const usable = supportsFederatedSignIn(canonical)
  const states = createOidcLoginStates(database, secretKeys)
  const outbox = kernel.events.outbox

  function onManagementHost(event: HttpRequest) {
    return usable && !event.customDomain && new URL(event.request.url).host === canonical.host
  }

  function requireProvider(event: HttpRequest) {
    if (!onManagementHost(event)) throw new WfError('http.not_found', 'Organization sign-in is unavailable on this address')
    const provider = activeOidcProvider(kernel)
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
        SELECT p.issuer, p.client_id AS "clientId", p.scopes, p.trusted_origins AS "trustedOrigins",
          p.claim_mapping AS "claimMapping", p.revision::text AS "providerRevision", t.slug AS "tenantSlug"
        FROM core.oidc_providers p JOIN core.tenants t ON t.id = p.tenant_id
        WHERE p.tenant_id = $1 AND p.id = $2 AND p.enabled AND t.status = 'active' FOR SHARE OF p
      `, [tenantId, id])
      if (!row) invalidState()
      const clientSecret = await secrets.getWithin(tx, { tenantId, owner: 'auth-oidc', name: id })
      if (!clientSecret) invalidState()
      const { providerRevision, claimMapping, tenantSlug, ...settings } = configRow.parse(row)
      return { binding: { tenantId, providerId: id, providerRevision }, claimMapping, tenantSlug,
        allowed: providerOrigins(settings.issuer, settings.trustedOrigins),
        client: { ...settings, clientSecret, redirectUri: new URL(`${base}/${id}/callback`, canonical).href } }
    })
  }

  async function start(event: HttpRequest, provider: NonNullable<ReturnType<typeof activeOidcProvider>>,
    { binding, client, allowed }: Awaited<ReturnType<typeof loadConfiguration>>, returnTo: string,
    reauthentication?: Awaited<ReturnType<IdentitySessions['beginFederatedReauthentication']>>['proof']) {
    await tenantNetwork?.enforce(binding.tenantId, event.clientIp)
    const proof = await states.issue({ ...binding, returnTo, ...(reauthentication && { reauthentication }) })
    let target: URL
    try { target = new URL(await provider.authorizationUrl(client, { state: proof.state, nonce: proof.nonce,
      codeChallenge: proof.codeChallenge, ...(reauthentication && { reauthenticate: true }) }, connection(allowed, publicFetch))) }
    catch { throw new WfError('plugin.unavailable', 'The identity provider is currently unavailable') }
    if (!allowDestination(target, allowed)) invalidState()
    const headers = new Headers(noStore)
    proofCookie.write(headers, binding.providerId, proof.browserProof, 300)
    return jsonResponse({ authorizationUrl: target.href }, 200, headers)
  }

  return [{
    method: 'get', path: `${base}/providers`, operationId: 'listSignInOidcProviders', summary: 'List an organization’s sign-in providers',
    rateLimit: ipLimit('oidc-providers-ip'), parameters: [tenantParameter], responses: { 200: { description: 'Enabled providers', schema: listedProviders } },
    async handler(event) {
      const slug = slugSchema.parse(new URL(event.request.url).searchParams.get('tenant'))
      const tenant = activeOidcProvider(kernel) && onManagementHost(event) ? await findTenant(slug) : null
      const rows = tenant?.success ? await database.withTenant(tenant.data, tx => tx.query(`
        SELECT p.id, p.name FROM core.oidc_providers p JOIN core.tenants t ON t.id = p.tenant_id
        WHERE p.tenant_id = $1 AND p.enabled AND t.status = 'active' ORDER BY p.name, p.id LIMIT 30
      `, [tenant.data])) : []
      return jsonResponse({ providers: rows.map(row => listedProvider.parse(row)) }, 200, noStore)
    },
  }, jsonBodyRoute({
    method: 'post', path: `${base}/{id}/start`, operationId: 'startOidcSignIn', summary: 'Start organization sign-in',
    rateLimit: ipLimit('oidc-start-ip'), parameters: [idParameter], body: startBody, maxBodyBytes: 4_096,
    responses: { 200: { description: 'Identity provider authorization URL', schema: startResult } },
  }, async (event, input) => {
    const provider = requireProvider(event)
    if (event.request.headers.get('origin') !== canonical.origin) throw new WfError('auth.forbidden', 'Sign in from the installation address')
    const id = providerId.parse(event.params.id)
    const tenant = await findTenant(input.tenant)
    if (!tenant.success) invalidState()
    return start(event, provider, await loadConfiguration(tenant.data, id), input.returnTo)
  }), {
    method: 'post', path: `${base}/reauthenticate`, operationId: 'reauthenticateOidcSession', summary: 'Verify the current OIDC session again',
    rateLimit: ipLimit('oidc-start-ip'), responses: { 200: { description: 'Identity provider authorization URL', schema: startResult } },
    async handler(event) {
      const provider = requireProvider(event)
      if (event.request.headers.get('origin') !== canonical.origin) throw new WfError('auth.forbidden', 'Sign in from the installation address')
      const { scope, proof } = await sessions.beginFederatedReauthentication(sessionProof(event.request), 'oidc')
      const configuration = await loadConfiguration(scope.tenantId, scope.providerId)
      if (scope.providerRevision !== configuration.binding.providerRevision) invalidState()
      return start(event, provider, configuration, reauthenticationDestination, proof)
    },
  }, {
    method: 'get', path: `${base}/{id}/callback`, operationId: 'finishOidcSignIn', summary: 'Finish organization sign-in',
    rateLimit: ipLimit('oidc-callback-ip'), parameters: [idParameter, { in: 'query', name: 'state', required: true, schema: v.string(), repetition: 'handler' },
      { in: 'query', name: 'code', required: false, schema: v.string() }],
    responses: { 303: { description: 'Redirect to management or second factor verification' }, 401: { description: 'Invalid sign-in proof' },
      403: { description: 'The browser request context is not a top-level document navigation' } },
    async handler(event) {
      if (event.request.method === 'HEAD') return new Response(null, { status: 405, headers: { ...noStore, Allow: 'GET' } })
      const provider = requireProvider(event)
      requireCallbackNavigation(event.request.headers)
      const id = providerId.parse(event.params.id)
      const callback = new URL(event.request.url)
      const [state] = callback.searchParams.getAll('state')
      const tenantId = state && oidcStateTenant(state)
      const browserProof = proofCookie.read(event.request)
      if (!tenantId || !state || !browserProof || callback.searchParams.getAll('state').length !== 1) invalidState()
      const { binding, client, allowed, claimMapping, tenantSlug } = await loadConfiguration(tenantId, id)
      const proof = await states.consume(binding, state, browserProof)
      const returnUrl = new URL(client.redirectUri)
      returnUrl.search = callback.search
      const identity = await provider.verifyCallback(client, { state, nonce: proof.nonce, codeVerifier: proof.codeVerifier, callbackUrl: returnUrl.href,
        ...(proof.reauthentication && { reauthenticationStartedAt: proof.reauthentication.startedAt }) }, connection(allowed, publicFetch))
      if (proof.reauthentication) {
        const { reauthentication } = proof
        const authenticatedAt = identity?.authenticatedAt
        const credentials = identity && authenticatedAt && activeOidcProvider(kernel) === provider
          ? await finishFederatedReauthentication(() => sessions.completeFederatedReauthentication('oidc', binding,
            reauthentication.proof, oidcAccountSubject(binding, client, identity), authenticatedAt,
            tenantNetwork && (tx => tenantNetwork.enforceWithin(tx, tenantId, event.clientIp)))) : null
        if (!credentials) await sessions.recordLoginFailure('oidc')
        return credentials ? signInRedirect(id, reauthenticationDestination, issuedSessionCookies(credentials)) : signInRedirect(id, reauthenticationFailure)
      }
      const context = kernel.requests.require()
      const session = identity && outbox && activeOidcProvider(kernel) === provider
        ? await database.withPlatform('identity', async tx => {
          const user = await associateOidcAccount(tx, binding, identity, tenantNetwork && (active => tenantNetwork.enforceWithin(active, tenantId, event.clientIp)))
          const tenantTx = outbox.bind(tx, { tenantId, actor: { kind: 'user', id: user.id }, requestId: context.requestId, now: context.now })
          await applyFederatedMembership(tenantTx, tenantId, user.id, claimMapping, identity.claims)
          return sessions.issueAfterOidc(tx, user.id, binding, { ip: event.clientIp, userAgent: event.request.headers.get('user-agent') })
        }).catch((error: unknown) => {
          if (error instanceof WfError && ['auth.invalid_credentials', 'auth.forbidden', 'auth.tenant_network_denied', 'auth.unauthenticated', 'quota.members',
            'conflict.last_owner', 'tenant.suspended', 'tenant.not_found'].includes(error.code)) return null
          throw error
        }) : null
      if (!session) {
        await sessions.recordLoginFailure('oidc')
        return signInRedirect(id, `/admin/login?${new URLSearchParams({ tenant: tenantSlug, returnTo: proof.returnTo, oidcError: '1' })}`)
      }
      const location = session.mfaPending
        ? `/admin/login?${new URLSearchParams({ tenant: tenantSlug, returnTo: proof.returnTo, challengeId: session.id })}` : proof.returnTo
      return signInRedirect(id, location, issuedSessionCookies(session))
    },
  }]
}

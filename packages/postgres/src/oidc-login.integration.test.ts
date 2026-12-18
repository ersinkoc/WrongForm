import { createHash, generateKeyPairSync, sign } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { v } from '@oxog/vld'
import { createIdentitySessions, defaultTenantSecurityPolicy, createRateLimiter, createWrongformKernel, newId, runCoreMigrations, SecretKeyRing, SecretStore } from '@wrongform/kernel'
import { createHttpApp, createTenantNetworkPolicy, createOidcLoginRoutes, createSessionAuthenticator, createSessionManagementRoutes, createTenantSsoPolicy } from '@wrongform/server'
import { expect, test } from 'vitest'
import { seedRealtimeForm } from './draft-realtime-test-fixture.js'
import { installAuthPlugins, oidcInstallation, readIdentityCookies } from './identity-test-fixture.js'
import { withTestDatabase } from './test-database.js'

const publicUrl = 'https://forms.example.test'
const issuer = 'https://identity.example.test'
const secondaryIssuer = 'https://directory.example.test'
const clientId = 'wrongform'
const clientSecret = 'fixturesecret'
const accessToken = 'fixture-oidc-access-token'
const refreshToken = 'fixture-oidc-refresh-token'
type ClaimOverrides = { aud?: string | readonly string[]; azp?: string; nonce?: string; email?: string }

function signedProvider(providerIssuer = issuer) {
  const metadata = {
    issuer: providerIssuer, authorization_endpoint: providerIssuer + '/authorize', token_endpoint: providerIssuer + '/token', jwks_uri: providerIssuer + '/jwks',
    response_types_supported: ['code'], id_token_signing_alg_values_supported: ['RS256'], code_challenge_methods_supported: ['S256'],
  }
  const keys = generateKeyPairSync('rsa', { modulusLength: 2048 })
  const alternate = generateKeyPairSync('rsa', { modulusLength: 2048 }).publicKey
  let published = keys.publicKey
  const codes = new Map<string, { nonce: string; challenge: string; groups: string[]; claims: ClaimOverrides }>()
  function code(authorization: URL, groups: string[], claims: ClaimOverrides) {
    const value = newId('req')
    const nonce = authorization.searchParams.get('nonce') ?? expect.unreachable('Expected nonce')
    const challenge = authorization.searchParams.get('code_challenge') ?? expect.unreachable('Expected PKCE challenge')
    codes.set(value, { nonce, challenge, groups, claims })
    return value
  }
  async function fetch(url: string, init?: RequestInit) {
    expect(init?.redirect).toBe('error')
    if (url === providerIssuer + '/.well-known/openid-configuration') return Response.json(metadata)
    if (url === providerIssuer + '/jwks') return Response.json({ keys: [{ ...published.export({ format: 'jwk' }), kid: 'fixture', alg: 'RS256' }] })
    if (url === providerIssuer + '/token') {
      expect(new Headers(init?.headers).get('authorization')).toBe('Basic ' + Buffer.from(`${clientId}:${clientSecret}`).toString('base64'))
      const body = new URLSearchParams(init?.body?.toString())
      const ticket = codes.get(body.get('code') ?? '') ?? expect.unreachable('Expected an issued code')
      const verifier = body.get('code_verifier') ?? expect.unreachable('Expected PKCE verifier')
      expect(createHash('sha256').update(verifier).digest('base64url')).toBe(ticket.challenge)
      const now = Math.floor(Date.now() / 1000)
      const claims = { iss: providerIssuer, sub: 'provider-user', aud: clientId, iat: now, exp: now + 60,
        nonce: ticket.nonce, email: 'oidc-new@example.org', email_verified: true, name: 'SSO member', groups: ticket.groups,
        amr: ['pwd', 'otp', 'mfa'], acr: 'urn:fixture:assurance:mfa', auth_time: now, ...ticket.claims }
      const jwt = [{ alg: 'RS256', kid: 'fixture' }, claims].map(value => Buffer.from(JSON.stringify(value)).toString('base64url')).join('.')
      return Response.json({ access_token: accessToken, refresh_token: refreshToken,
        id_token: jwt + '.' + sign('sha256', Buffer.from(jwt), keys.privateKey).toString('base64url'), token_type: 'Bearer' })
    }
    return expect.unreachable('Unexpected identity provider request')
  }
  return {
    code, fetch,
    publishMatchingKey(matches: boolean) { published = matches ? keys.publicKey : alternate },
    publishIssuer(reportedIssuer: string) { metadata.issuer = reportedIssuer },
  }
}

const authorizationLink = v.strictObject({ authorizationUrl: v.string() })

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')('signs into separate organizations through the installed OIDC plugin and updates claims on the next login', async () => {
  await withTestDatabase(async ({ pool }) => {
    await runCoreMigrations(pool)
    const masterKey = Buffer.alloc(32, 158)
    const { database, tenantId, roleId } = await seedRealtimeForm(pool, masterKey)
    const viewerId = newId('rol')
    const providerId = newId('oid')
    const directory = await mkdtemp(join(tmpdir(), 'wf-oidc-login-'))
    try {
      await installAuthPlugins(directory, [oidcInstallation])
      const kernel = await createWrongformKernel({ directory, database, plugins: [oidcInstallation],
        corePackages: new Map([[oidcInstallation.id, oidcInstallation.package]]), hookLogger: { warn() {}, error() {} } })
      try {
        expect(kernel.plugins.status('auth-oidc')?.state).toBe('ready')
        const { resolvePermissions } = kernel.authorization ?? expect.unreachable('Expected tenant authorization')
        const sessions = createIdentitySessions(database, { masterKey })
        const secretKeys = new SecretKeyRing(1, [{ version: 1, key: masterKey }])
        const secrets = new SecretStore(database, secretKeys)
        const fixture = signedProvider()
        const secondaryFixture = signedProvider(secondaryIssuer)
        const tenantNetwork = createTenantNetworkPolicy(database, 12)
        const tenantSso = createTenantSsoPolicy(database)
        const app = createHttpApp({
          version: '1.0.0', readiness: { postgres: () => true, migrations: () => true, criticalPlugins: () => true },
          security: { requests: kernel.requests }, rateLimiter: createRateLimiter(database, { secret: masterKey }), routes: [
            ...createOidcLoginRoutes({ publicUrl, database, kernel, sessions, secrets, secretKeys, tenantNetwork, publicFetch(hosts) {
              if (hosts.length === 1 && hosts[0] === 'identity.example.test') return fixture.fetch
              if (hosts.length === 1 && hosts[0] === 'directory.example.test') return secondaryFixture.fetch
              return expect.unreachable('Expected the configured provider host')
            } }), ...createSessionManagementRoutes({ sessions, resolvePermissions, tenantSso }),
          ],
        })
        const base = publicUrl + '/api/v1/auth/oidc'
        const discovery = () => app.fetch(new Request(base + '/providers?tenant=realtime-test'))
        await expect((await discovery()).json()).resolves.toEqual({ providers: [] })
        await pool.query(`INSERT INTO core.roles (id, tenant_id, key, name, permissions) VALUES ($1,$2,'viewer','Viewer',ARRAY['forms:read'])`, [viewerId, tenantId])
        const mapping = { source: 'group', attribute: 'groups', rules: [{ equals: 'edit', roleKey: 'editor' }], defaultRoleKey: 'viewer', syncOnLogin: true }
        await pool.query(`INSERT INTO core.oidc_providers (id, tenant_id, name, issuer, client_id, scopes, trusted_origins, claim_mapping, enabled)
          VALUES ($1,$2,'Fixture SSO',$3,$4,ARRAY['email'],'{}',$5,true)`, [providerId, tenantId, issuer + '/', clientId, mapping])
        await secrets.put({ tenantId, owner: 'auth-oidc', name: providerId }, clientSecret)
        await expect((await discovery()).json()).resolves.toEqual({ providers: [{ id: providerId, name: 'Fixture SSO' }] })
        await pool.query(`
          INSERT INTO core.tenant_domains (id,tenant_id,hostname,verification_token_hash,verified_at)
          VALUES ($1,$2,'example.org',$3,statement_timestamp())
        `, [newId('dom'), tenantId, 'a'.repeat(64)])
        await pool.query('UPDATE core.tenants SET security_policy = $2::jsonb WHERE id = $1',
          [tenantId, { ...defaultTenantSecurityPolicy(12), enforceSso: true, ipAllowlist: ['192.0.2.0/24'] }])
        function start(origin = publicUrl, returnTo = '/admin/forms', peer = '192.0.2.19', id = providerId, tenant = 'realtime-test') {
          return app.fetch(new Request(`${base}/${id}/start`, {
            method: 'POST', headers: { origin, 'content-type': 'application/json' }, body: JSON.stringify({ tenant, returnTo }),
          }), peer)
        }
        expect((await start('https://other.example.test')).status).toBe(403)
        expect((await start(publicUrl, 'https://other.example.test')).status).toBe(422)
        const outside = await start(publicUrl, '/admin/forms', '198.51.100.4')
        expect(outside.status).toBe(403)
        expect(await outside.json()).toMatchObject({ code: 'auth.tenant_network_denied' })
        fixture.publishIssuer(issuer + '/another-directory')
        const mismatchedDiscovery = await start()
        fixture.publishIssuer(issuer)
        expect(mismatchedDiscovery.status).toBe(503)
        expect(mismatchedDiscovery.headers.getSetCookie()).toEqual([])

        const secondaryId = newId('oid')
        const secondaryTenant = newId('tnt')
        const secondaryRole = newId('rol')
        const secondarySlug = 'other-oidc'
        const secondaryEmail = 'oidc-other@example.net'
        await pool.query("INSERT INTO core.tenants (id,slug,name,plan_id,status) VALUES ($1,$2,'Other OIDC','realtime-test','active')", [secondaryTenant, secondarySlug])
        await pool.query("INSERT INTO core.roles (id,tenant_id,key,name,permissions) VALUES ($1,$2,'viewer','Viewer',ARRAY['forms:read'])",
          [secondaryRole, secondaryTenant])
        await pool.query(`INSERT INTO core.tenant_domains (id,tenant_id,hostname,verification_token_hash,verified_at)
          VALUES ($1,$2,'example.net',$3,statement_timestamp())`, [newId('dom'), secondaryTenant, 'b'.repeat(64)])
        await pool.query(`INSERT INTO core.oidc_providers (id, tenant_id, name, issuer, client_id, scopes, trusted_origins, claim_mapping, enabled)
          VALUES ($1,$2,'Secondary SSO',$3,$4,ARRAY['email'],'{}',$5,true)`,
        [secondaryId, secondaryTenant, secondaryIssuer + '/', clientId, { ...mapping, rules: [] }])
        await secrets.put({ tenantId: secondaryTenant, owner: 'auth-oidc', name: secondaryId }, clientSecret)
        expect(await (await discovery()).json()).toEqual({ providers: [{ id: providerId, name: 'Fixture SSO' }] })
        expect(await (await app.fetch(new Request(base + '/providers?tenant=' + secondarySlug))).json())
          .toEqual({ providers: [{ id: secondaryId, name: 'Secondary SSO' }] })
        expect((await start(publicUrl, '/admin/forms', '192.0.2.19', secondaryId)).status).toBe(401)
        expect((await start(publicUrl, '/admin/forms', '192.0.2.19', providerId, secondarySlug)).status).toBe(401)
        const secondaryStart = await start(publicUrl, '/admin/tasks', '192.0.2.19', secondaryId, secondarySlug)
        expect(secondaryStart.status).toBe(200)
        const otherProof = secondaryStart.headers.getSetCookie()[0]?.split(';', 1)[0] ?? expect.unreachable('Expected the other provider proof')

        const navigationHeaders = { 'Sec-Fetch-Mode': 'navigate', 'Sec-Fetch-Dest': 'document', 'Sec-Fetch-Site': 'cross-site' }
        const callbackPath = `${base}/${providerId}/callback?state=fixture`
        const head = await app.fetch(new Request(callbackPath, { method: 'HEAD' }))
        expect(head.status).toBe(405)
        expect(head.headers.get('allow')).toBe('GET')
        expect(head.headers.getSetCookie()).toEqual([])
        expect(await head.text()).toBe('')
        const otherContexts: readonly Record<string, string>[] = [
          { ...navigationHeaders, 'Sec-Fetch-Dest': 'iframe' },
          { ...navigationHeaders, 'Sec-Fetch-Mode': 'cors' },
          { 'Sec-Fetch-Site': 'same-site' },
        ]
        for (const headers of otherContexts) {
          const denied = await app.fetch(new Request(callbackPath, { headers }))
          expect(denied.status).toBe(403)
          expect(denied.headers.getSetCookie()).toEqual([])
          expect(await denied.json()).toMatchObject({ code: 'auth.forbidden' })
        }
        expect((await app.fetch(new Request(callbackPath, { headers: navigationHeaders }))).status).toBe(401)

        async function authorization(groups: string[], started?: Response, claims: ClaimOverrides = {}, id = providerId) {
          const response = started ?? await start()
          const target = new URL(authorizationLink.parse(await response.json()).authorizationUrl)
          const selected = id === providerId ? fixture : secondaryFixture
          expect(response.status).toBe(200)
          expect(target.origin).toBe(id === providerId ? issuer : secondaryIssuer)
          expect(target.searchParams.get('code_challenge_method')).toBe('S256')
          const [browser = '', expiredLegacy] = response.headers.getSetCookie()
          const proofAttributes = `Path=/api/v1/auth/oidc/${id}/callback; Max-Age=300; Secure; HttpOnly; SameSite=Lax`
          expect(browser).toMatch(/^__Secure-wf_oidc=[A-Za-z0-9_-]+;/u)
          expect(browser).toContain(proofAttributes)
          expect(expiredLegacy).toBe(`wf_oidc=; ${proofAttributes.replace('Max-Age=300', 'Max-Age=0')}`)
          const callback = new URL(target.searchParams.get('redirect_uri') ?? expect.unreachable('Expected callback URL'))
          expect(callback.href).toBe(`${base}/${id}/callback`)
          callback.search = new URLSearchParams({ state: target.searchParams.get('state') ?? '', code: selected.code(target, groups, claims) }).toString()
          const proof = browser.split(';', 1)[0] ?? ''
          return (cookieValue = (cookie: string) => cookie, peer = '192.0.2.19', metadata?: typeof navigationHeaders) =>
            app.fetch(new Request(callback, { headers: { ...metadata, cookie: cookieValue(proof) } }), peer)
        }
        const blockedCallback = await (await authorization(['edit']))(undefined, '198.51.100.4')
        expect(blockedCallback.status).toBe(303)
        expect(blockedCallback.headers.get('location')).toContain('oidcError=1')
        expect(await pool.query("SELECT id FROM core.auth_identities WHERE provider = 'oidc'")).toEqual([])
        fixture.publishMatchingKey(false)
        const unmatched = await (await authorization(['edit']))()
        fixture.publishMatchingKey(true)
        expect(unmatched.status).toBe(303)
        expect(unmatched.headers.get('location')).toContain('oidcError=1')
        expect(await pool.query("SELECT id FROM core.auth_identities WHERE provider = 'oidc'")).toEqual([])
        for (const claims of [{ aud: 'another-client' }, { nonce: 'another-login-nonce' }]) {
          const invalid = await (await authorization(['edit'], undefined, claims))()
          expect(invalid.status).toBe(303)
          expect(invalid.headers.get('location')).toContain('oidcError=1')
          const attrs = `Path=/api/v1/auth/oidc/${providerId}/callback; Max-Age=0; Secure; HttpOnly; SameSite=Lax`
          expect(invalid.headers.getSetCookie()).toEqual([`__Secure-wf_oidc=; ${attrs}`, `wf_oidc=; ${attrs}`])
          expect(await pool.query("SELECT id FROM core.auth_identities WHERE provider = 'oidc'")).toEqual([])
        }
        const finish = await authorization(['edit'])
        expect((await finish(() => '')).status).toBe(401)
        const legacyCookie = (cookie: string) => cookie.replace(/^__Secure-/u, '')
        expect((await finish(cookie => `__Secure-wf_oidc=; ${legacyCookie(cookie)}`)).status).toBe(401)
        expect((await finish(() => otherProof)).status).toBe(401)
        const first = await finish(undefined, undefined, navigationHeaders)
        expect(first.status, await first.clone().text()).toBe(303)
        expect(first.headers.get('location')).toBe('/admin/forms')
        const firstSession = readIdentityCookies(first)
        expect((await finish()).status).toBe(401)
        const profile = await app.fetch(new Request(publicUrl + '/api/v1/me', { headers: { cookie: firstSession.cookie } }))
        expect(profile.status).toBe(200)
        const browserOutput = JSON.stringify([[...first.headers], [...profile.headers], await first.text(), await profile.clone().text()])
        expect(browserOutput).not.toContain(accessToken)
        expect(browserOutput).not.toContain(refreshToken)
        expect(await profile.json()).toMatchObject({ activeTenantId: tenantId, memberships: [{ tenantId, roleId }] })
        const otherFinish = await authorization([], secondaryStart, { email: secondaryEmail, aud: [clientId], azp: clientId }, secondaryId)
        const signedInOther = await otherFinish()
        expect(signedInOther.status).toBe(303)
        expect(signedInOther.headers.get('location')).toBe('/admin/tasks')
        expect((await otherFinish()).status).toBe(401)
        const otherSession = readIdentityCookies(signedInOther)
        const otherProfile = await app.fetch(new Request(publicUrl + '/api/v1/me', { headers: { cookie: otherSession.cookie } }))
        expect(await otherProfile.json()).toMatchObject({
          activeTenantId: secondaryTenant, user: { email: secondaryEmail }, memberships: [{ tenantId: secondaryTenant, roleId: secondaryRole }],
        })
        for (const [proof, target] of [[firstSession, secondaryTenant], [otherSession, tenantId]] as const) {
          const switched = await app.fetch(new Request(publicUrl + '/api/v1/session/switch-tenant', {
            method: 'POST', headers: { origin: publicUrl, cookie: proof.cookie, 'X-WF-CSRF': proof.csrf, 'Content-Type': 'application/json' },
            body: JSON.stringify({ tenantId: target }),
          }))
          expect(switched.status).toBe(403)
        }
        const renewedStart = await app.fetch(new Request(base + '/reauthenticate', { method: 'POST', headers: {
          origin: publicUrl, cookie: firstSession.cookie, 'X-WF-CSRF': firstSession.csrf,
        } }), '192.0.2.19')
        const renewed = await (await authorization([], renewedStart))()
        expect(renewed.status, await renewed.clone().text()).toBe(303)
        expect(renewed.headers.get('location')).toBe('/admin/account/security')
        const renewedSession = readIdentityCookies(renewed)
        expect(renewedSession.cookie === firstSession.cookie).toBe(false)
        expect((await app.fetch(new Request(publicUrl + '/api/v1/me', { headers: { cookie: firstSession.cookie } }))).status).toBe(401)
        const renewedProfile = await app.fetch(new Request(publicUrl + '/api/v1/me', { headers: { cookie: renewedSession.cookie } }))
        expect(await renewedProfile.json()).toMatchObject({ activeTenantId: tenantId, memberships: [{ tenantId, roleId }] })
        const next = await (await authorization([]))(legacyCookie)
        expect(next.headers.get('location')).toBe('/admin/forms')
        const secondSession = readIdentityCookies(next)
        const updated = await app.fetch(new Request(publicUrl + '/api/v1/me', { headers: { cookie: secondSession.cookie } }))
        expect(await updated.json()).toMatchObject({ activeTenantId: tenantId, memberships: [{ tenantId, roleId: viewerId }] })
        await pool.query(`UPDATE core.tenants SET security_policy = jsonb_set(security_policy, '{mfa}', '"required"')
          WHERE id = $1`, [tenantId])
        const federated = await (await authorization(['edit']))()
        expect(federated.headers.get('location')).toBe('/admin/forms')
        const request = new Request(publicUrl + '/api/v1/me', { headers: { cookie: readIdentityCookies(federated).cookie } })
        const restricted = await app.fetch(request)
        expect(await restricted.json()).toMatchObject({ activeTenantId: null, permissions: { tenant: [], workspaces: {} } })
        const authenticate = createSessionAuthenticator({ sessions, resolvePermissions, tenantSso })
        await expect(authenticate({ request })).rejects.toMatchObject({ code: 'auth.tenant_mfa_required' })
        const stale = await authorization(['edit'])
        await pool.query('UPDATE core.oidc_providers SET revision = revision + 1 WHERE tenant_id = $1 AND id = $2', [tenantId, providerId])
        expect((await stale()).status).toBe(401)
        const expired = await app.fetch(new Request(publicUrl + '/api/v1/me', { headers: { cookie: secondSession.cookie } }))
        expect(expired.status).toBe(401)
        const stillActive = await app.fetch(new Request(publicUrl + '/api/v1/me', { headers: { cookie: otherSession.cookie } }))
        expect(await stillActive.json()).toMatchObject({ activeTenantId: secondaryTenant })
      } finally { await kernel.stop() }
    } finally { await rm(directory, { recursive: true, force: true }) }
  })
}, 20_000)

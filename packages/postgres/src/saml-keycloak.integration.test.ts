import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { v } from '@oxog/vld'
import { chromium, expect as browserExpect } from '@playwright/test'
import type { Request as BrowserRequest } from '@playwright/test'
import { createIdentitySessions, createIdentityTotp, createRateLimiter, createWrongformKernel, defaultTenantSecurityPolicy,
  newId, runCoreMigrations, SecretKeyRing } from '@wrongform/kernel'
import { createHttpApp, createSamlLoginRoutes, createSessionAuthenticator, createSessionManagementRoutes, createTenantNetworkPolicy,
  createTenantSessionPolicy, createTotpRoutes, startServer } from '@wrongform/server'
import { expect, test } from 'vitest'
import { seedRealtimeForm } from './draft-realtime-test-fixture.js'
import { authenticatorCode, enrollLocalTestTotp, installAuthPlugins, samlInstallation, testAuthenticatorClock,
  totpInstallation, verifyKeycloakSessionReauthentication, verifyKeycloakSessionTotp } from './identity-test-fixture.js'
import { withTestDatabase } from './test-database.js'

const publicUrl = 'http://localhost:7480'
const keycloak = 'https://localhost:7443'
const issuer = keycloak + '/realms/wrongform'
const authorization = v.object({ authorizationUrl: v.string() })
const managementToken = v.object({ access_token: v.string() })
const realmKeys = v.object({ active: v.object({ RS256: v.string() }), keys: v.array(v.object({ kid: v.string(), certificate: v.string().optional() })) })

async function expectDocumentPost(request: BrowserRequest) {
  expect(request.isNavigationRequest()).toBe(true)
  expect(await request.headerValue('sec-fetch-mode')).toBe('navigate')
  expect(await request.headerValue('sec-fetch-dest')).toBe('document')
}

async function configureServiceProvider(clientId: string, callback: string, portal?: { readonly name: string; readonly callback: string }) {
  const login = await fetch(keycloak + '/realms/master/protocol/openid-connect/token', {
    method: 'POST', body: new URLSearchParams({ client_id: 'admin-cli', grant_type: 'password',
      username: 'fixture-manager', password: 'synthetic-keycloak-manager-password' }),
  })
  expect(login.status).toBe(200)
  const { access_token: token } = managementToken.parse(await login.json())
  const headers = { Authorization: `Bearer ${token}` }
  const base = keycloak + '/admin/realms/wrongform'
  const created = await fetch(base + '/clients', {
    method: 'POST', headers: { ...headers, 'Content-Type': 'application/json' },
    body: JSON.stringify({ clientId, enabled: true, protocol: 'saml', redirectUris: [callback, ...(portal ? [portal.callback] : [])],
      attributes: {
        'saml.assertion.signature': 'true', 'saml.server.signature': 'true', 'saml.client.signature': 'false',
        'saml.force.post.binding': 'true', 'saml.signature.algorithm': 'RSA_SHA256', saml_assertion_consumer_url_post: portal?.callback ?? callback,
        ...(portal && { saml_idp_initiated_sso_url_name: portal.name }),
      },
      protocolMappers: [{ name: 'Work email', protocol: 'saml', protocolMapper: 'saml-user-property-mapper',
        config: { 'user.attribute': 'email', 'attribute.name': 'mail', 'attribute.nameformat': 'Basic' } }],
    }),
  })
  expect(created.status, await created.text()).toBe(201)
  const keys = realmKeys.parse(await (await fetch(base + '/keys', { headers })).json())
  const certificate = keys.keys.find(entry => entry.kid === keys.active.RS256)?.certificate ?? expect.unreachable('Expected the active signing certificate')
  return '-----BEGIN CERTIFICATE-----\n' + certificate.match(/.{1,64}/gu)?.join('\n') + '\n-----END CERTIFICATE-----'
}

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1' && process.env.WRONGFORM_KEYCLOAK_TESTS === '1')(
  'accepts Keycloak SAML sign-in for two verified organizations through their real ACS routes', async () => {
    await withTestDatabase(async ({ pool }) => {
      await runCoreMigrations(pool)
      const masterKey = Buffer.alloc(32, 151)
      const { database, tenantId, roleId } = await seedRealtimeForm(pool, masterKey)
      const providerId = newId('sam')
      const secondaryProvider = newId('sam')
      const secondaryTenant = newId('tnt')
      const secondaryRole = newId('rol')
      const secondaryRoute = `/api/v1/auth/saml/${secondaryProvider}`
      const secondaryCallback = publicUrl + secondaryRoute + '/acs'
      const route = `/api/v1/auth/saml/${providerId}`
      const callback = publicUrl + route + '/acs'
      const clientId = `urn:wrongform:saml:${tenantId}:${providerId}`
      const portalName = 'wf-portal-' + providerId.toLowerCase()
      const portalPath = route + '/portal'
      const certificate = await configureServiceProvider(clientId, callback, { name: portalName, callback: publicUrl + portalPath })
      await configureServiceProvider(`urn:wrongform:saml:${secondaryTenant}:${secondaryProvider}`, secondaryCallback)
      const directory = await mkdtemp(join(tmpdir(), 'wf-keycloak-saml-'))
      try {
        const plugins = [samlInstallation, totpInstallation]
        await installAuthPlugins(directory, plugins)
        const secretKeys = new SecretKeyRing(1, [{ version: 1, key: masterKey }])
        const clock = testAuthenticatorClock(database)
        const kernel = await createWrongformKernel({ directory, database, plugins,
          totp: createIdentityTotp(clock.database, { masterKey, secretKeys }),
          corePackages: new Map(plugins.map(plugin => [plugin.id, plugin.package])), hookLogger: { warn() {}, error() {} } })
        const sessions = createIdentitySessions(database, { masterKey })
        const tenantNetwork = createTenantNetworkPolicy(database, 12)
        const tenantSso = createTenantSessionPolicy(database)
        const { resolvePermissions } = kernel.authorization ?? expect.unreachable('Expected tenant authorization')
        const app = createHttpApp({
          version: '1.0.0', readiness: { postgres: () => true, migrations: () => true, criticalPlugins: () => true },
          rateLimiter: createRateLimiter(database, { secret: masterKey }),
          security: { requests: kernel.requests, publicUrl, authenticate: createSessionAuthenticator({ sessions, resolvePermissions, tenantSso }) },
          routes: [
            ...createSamlLoginRoutes({ publicUrl, database, kernel, sessions, tenantNetwork, tenantSso, secretKeys }),
            ...createSessionManagementRoutes({ sessions, resolvePermissions, tenantSso }), ...createTotpRoutes(kernel), {
              method: 'get', path: '/admin/forms', operationId: 'samlManagementFixture', summary: 'Check the management session', authentication: 'required',
              responses: { 200: { description: 'Accepted' } }, handler: () => Response.json({ tenantId: kernel.requests.require().tenantId }),
            },
          ],
        })
        const server = await startServer({ mode: 'api', http: { app, hostname: '127.0.0.1', port: 7480 }, kernel, async closeInfrastructure() {} })
        try {
          const mapping = { source: 'claim', attribute: 'mail', rules: [{ equals: 'keycloak-user@example.test', roleKey: 'editor' }], syncOnLogin: true }
          await pool.query(`INSERT INTO core.saml_providers (id, tenant_id, name, idp_entity_id, entry_point, certificates, email_attribute, claim_mapping, enabled)
            VALUES ($1,$2,'Keycloak',$3,$4,$5::text[],'mail',$6,true)`, [providerId, tenantId, issuer, issuer + '/protocol/saml', [certificate], mapping])
          const metadata = await fetch(`${publicUrl}${route}/metadata?tenant=realtime-test`)
          expect(metadata.status, await metadata.clone().text()).toBe(200)
          expect(await metadata.text()).toContain(`Location="${callback}"`)
          await pool.query("INSERT INTO core.tenants (id,slug,name,plan_id,status) VALUES ($1,'other-saml','Other SAML','realtime-test','active')", [secondaryTenant])
          await pool.query("INSERT INTO core.roles (id,tenant_id,key,name,permissions) VALUES ($1,$2,'viewer','Viewer',ARRAY['forms:read'])",
            [secondaryRole, secondaryTenant])
          await pool.query(`INSERT INTO core.tenant_domains (id,tenant_id,hostname,verification_token_hash,verified_at)
            VALUES ($1,$2,'example.net',$3,statement_timestamp())`, [newId('dom'), secondaryTenant, 'b'.repeat(64)])
          await pool.query(`INSERT INTO core.saml_providers (id,tenant_id,name,idp_entity_id,entry_point,certificates,email_attribute,claim_mapping,enabled)
            VALUES ($1,$2,'Other Keycloak',$3,$4,$5::text[],'mail',$6,true)`,
          [secondaryProvider, secondaryTenant, issuer, issuer + '/protocol/saml', [certificate],
            { ...mapping, rules: [{ equals: 'keycloak-user@example.net', roleKey: 'viewer' }] }])
          const secondaryMetadata = await fetch(publicUrl + secondaryRoute + '/metadata?tenant=other-saml')
          expect(secondaryMetadata.status).toBe(200)
          expect(await secondaryMetadata.text()).toContain(`Location="${secondaryCallback}"`)
          expect((await fetch(publicUrl + route + '/metadata?tenant=other-saml')).status).toBe(404)
          const setPolicy = (range: string) => pool.query('UPDATE core.tenants SET security_policy = $2::jsonb WHERE id = $1',
            [tenantId, { ...defaultTenantSecurityPolicy(12), ipAllowlist: [range] }])
          await setPolicy('127.0.0.1/32')
          const outside = await app.fetch(new Request(publicUrl + route + '/start', {
            method: 'POST', headers: { origin: publicUrl, 'content-type': 'application/json' },
            body: JSON.stringify({ tenant: 'realtime-test', returnTo: '/admin/forms' }),
          }), '198.51.100.4')
          expect(outside.status).toBe(403)
          expect(await outside.json()).toMatchObject({ code: 'auth.tenant_network_denied' })
          const browser = await chromium.launch()
          try {
            for (const { verified, allowed } of [{ verified: false, allowed: true }, { verified: true, allowed: false }, { verified: true, allowed: true }]) {
              await setPolicy('127.0.0.1/32')
              if (verified && !allowed) await pool.query(`INSERT INTO core.tenant_domains (id, tenant_id, hostname, verification_token_hash, verified_at)
                VALUES ($1, $2, 'example.test', $3, statement_timestamp())`, [newId('dom'), tenantId, 'a'.repeat(64)])
              const context = await browser.newContext({ ignoreHTTPSErrors: true })
              try {
                const page = await context.newPage()
                await page.goto(publicUrl + '/readyz')
                const providers = await page.request.get(publicUrl + '/api/v1/auth/saml/providers?tenant=realtime-test')
                expect(providers.status()).toBe(200)
                expect(await providers.json()).toEqual({ providers: [{ id: providerId, name: 'Keycloak' }] })
                expect((await page.request.get(publicUrl + '/api/v1/me')).status()).toBe(401)
                const raw: unknown = await page.evaluate(async path => {
                  const response = await fetch(path + '/start', {
                    method: 'POST', headers: { 'content-type': 'application/json' },
                    body: JSON.stringify({ tenant: 'realtime-test', returnTo: '/admin/forms' }),
                  })
                  if (response.status !== 200) throw new Error(`Unexpected SAML start status ${response.status}`)
                  return response.json()
                }, route)
                await page.goto(authorization.parse(raw).authorizationUrl)
                expect((await page.request.get(publicUrl + '/api/v1/me')).status()).toBe(401)
                await page.locator('#username').fill('oidc-fixture')
                await page.locator('#password').fill('synthetic-keycloak-fixture-password')
                const acs = page.waitForResponse(response => response.url() === callback && response.request().method() === 'POST')
                if (!allowed) await setPolicy('192.0.2.0/24')
                await page.locator('#kc-login').click()
                const received = await acs
                expect(received.status()).toBe(303)
                await expectDocumentPost(received.request())
                const success = verified && allowed
                await page.waitForURL(success ? publicUrl + '/admin/forms' : /\/admin\/login\?.*samlError=1/u)
                const response = await page.request.get(publicUrl + '/api/v1/me')
                expect(response.status()).toBe(success ? 200 : 401)
                if (!success) expect(await pool.query("SELECT id FROM core.auth_identities WHERE provider = 'saml'")).toEqual([])
                if (success) {
                  expect(await response.json()).toMatchObject({ activeTenantId: tenantId, memberships: [{ tenantId, roleId }] })
                  await verifyKeycloakSessionReauthentication(page, publicUrl, 'saml')
                }
              } finally { await context.close() }
            }
            await pool.query('UPDATE core.saml_providers SET portal_login_enabled = true WHERE tenant_id = $1 AND id = $2', [tenantId, providerId])
            const portalContext = await browser.newContext({ ignoreHTTPSErrors: true })
            try {
              const page = await portalContext.newPage()
              await page.goto(issuer + '/protocol/saml/clients/' + portalName)
              await page.locator('#username').fill('oidc-fixture')
              await page.locator('#password').fill('synthetic-keycloak-fixture-password')
              const receive = page.waitForResponse(response => response.url() === publicUrl + portalPath && response.request().method() === 'POST')
              await page.locator('#kc-login').click()
              const received = await receive
              expect(received.status(), received.status() === 303 ? '' : await received.text()).toBe(303)
              await expectDocumentPost(received.request())
              await page.waitForURL(publicUrl + portalPath + '/confirm')
              await browserExpect(page.getByRole('heading', { name: 'Confirm organization sign-in' })).toBeVisible()
              await browserExpect(page.getByText('keycloak-user@example.test')).toBeVisible()
              expect((await page.request.get(publicUrl + '/api/v1/me')).status()).toBe(401)
              const approval = page.waitForResponse(response => response.url() === publicUrl + portalPath + '/confirm' && response.request().method() === 'POST')
              await page.getByRole('button', { name: 'Sign in' }).click()
              const confirmed = await approval
              expect(confirmed.status()).toBe(303)
              await expectDocumentPost(confirmed.request())
              const me = await page.request.get(publicUrl + '/api/v1/me')
              expect(me.status()).toBe(200)
              const profile: unknown = await me.json()
              expect(profile).toMatchObject({ activeTenantId: tenantId, memberships: [{ tenantId, roleId }] })
              const otherContext = await browser.newContext({ ignoreHTTPSErrors: true })
              try {
                const other = await otherContext.newPage()
                await other.goto(publicUrl + '/readyz')
                const providers = await other.request.get(publicUrl + '/api/v1/auth/saml/providers?tenant=other-saml')
                expect(await providers.json()).toEqual({ providers: [{ id: secondaryProvider, name: 'Other Keycloak' }] })
                const start = (path: string) => other.request.post(publicUrl + path + '/start', {
                  headers: { Origin: publicUrl }, data: { tenant: 'other-saml', returnTo: '/admin/forms' },
                })
                expect((await start(route)).status()).toBe(401)
                const started = await start(secondaryRoute)
                expect(started.status()).toBe(200)
                await other.goto(authorization.parse(await started.json()).authorizationUrl)
                await other.locator('#username').fill('second-fixture')
                await other.locator('#password').fill('synthetic-second-keycloak-fixture-password')
                const secondAcs = other.waitForResponse(item => item.url() === secondaryCallback && item.request().method() === 'POST')
                await other.locator('#kc-login').click()
                expect((await secondAcs).status()).toBe(303)
                await other.waitForURL(publicUrl + '/admin/forms')
                const readProfile = () => other.request.get(publicUrl + '/api/v1/me')
                expect(await (await readProfile()).json()).toMatchObject({
                  activeTenantId: secondaryTenant, user: { email: 'keycloak-user@example.net' },
                  memberships: [{ tenantId: secondaryTenant, roleId: secondaryRole }],
                })
                for (const [context, target] of [[portalContext, secondaryTenant], [otherContext, tenantId]] as const) {
                  const csrf = (await context.cookies(publicUrl)).find(cookie => cookie.name === '__Host-wf_csrf')?.value
                    ?? expect.unreachable('Expected the signed-in SAML request proof')
                  const denied = await context.request.post(publicUrl + '/api/v1/session/switch-tenant', {
                    headers: { Origin: publicUrl, 'X-WF-CSRF': csrf }, data: { tenantId: target },
                  })
                  expect(denied.status()).toBe(403)
                }
                expect(await (await readProfile()).json()).toMatchObject({ activeTenantId: secondaryTenant })
                expect(await (await page.request.get(publicUrl + '/api/v1/me')).json()).toMatchObject({ activeTenantId: tenantId })
              } finally { await otherContext.close() }

              const { user } = v.object({ user: v.object({ id: v.string() }) }).parse(profile)
              const local = await sessions.issue(user.id, { method: 'password', mfaSatisfied: false })
              const secret = await enrollLocalTestTotp(publicUrl, local, clock.counter())
              await pool.query('UPDATE core.tenants SET security_policy = $2::jsonb WHERE id = $1', [tenantId, {
                ...defaultTenantSecurityPolicy(12), ipAllowlist: ['127.0.0.1/32'], mfa: 'required', allowedMfaMethods: ['totp'],
              }])
              for (const portal of [false, true]) {
                const pendingContext = await browser.newContext({ ignoreHTTPSErrors: true })
                try {
                  const pending = await pendingContext.newPage()
                  if (portal) await pending.goto(issuer + '/protocol/saml/clients/' + portalName)
                  else {
                    const started = await pending.request.post(publicUrl + route + '/start', {
                      headers: { Origin: publicUrl }, data: { tenant: 'realtime-test', returnTo: '/admin/forms' },
                    })
                    expect(started.status()).toBe(200)
                    await pending.goto(authorization.parse(await started.json()).authorizationUrl)
                  }
                  await pending.locator('#username').fill('oidc-fixture')
                  await pending.locator('#password').fill('synthetic-keycloak-fixture-password')
                  await pending.locator('#kc-login').click()
                  if (portal) {
                    await pending.waitForURL(publicUrl + portalPath + '/confirm')
                    expect((await pending.request.get(publicUrl + '/api/v1/me')).status()).toBe(401)
                    await pending.getByRole('button', { name: 'Sign in' }).click()
                  }
                  clock.advanceStep()
                  const active = await verifyKeycloakSessionTotp(pending, publicUrl, 'realtime-test', authenticatorCode(secret, clock.counter()))
                  expect(active).toBe(tenantId)
                  const profile = await pending.request.get(publicUrl + '/api/v1/me')
                  expect(profile.status()).toBe(200)
                  expect(await profile.json()).toMatchObject({ activeTenantId: tenantId, memberships: [{ tenantId, roleId }] })
                } finally { await pendingContext.close() }
              }
            } finally { await portalContext.close() }
          } finally { await browser.close() }
          const identity = await pool.query("SELECT data, subject FROM core.auth_identities WHERE provider = 'saml'")
          expect(identity).toHaveLength(2)
          for (const row of identity) expect(row).toEqual({ data: {}, subject: expect.stringMatching(/^[a-f0-9]{64}$/u) })
          expect(new Set(identity.map(row => row.subject)).size).toBe(2)
        } finally { await server.stop() }
      } finally { await rm(directory, { recursive: true, force: true }) }
    })
  }, 65_000,
)

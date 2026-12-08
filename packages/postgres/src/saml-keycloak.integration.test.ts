import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { v } from '@oxog/vld'
import { chromium } from '@playwright/test'
import { createIdentitySessions, createRateLimiter, createWrongformKernel, newId, runCoreMigrations } from '@wrongform/kernel'
import { createHttpApp, createSamlLoginRoutes, createSessionAuthenticator, createSessionManagementRoutes, startServer } from '@wrongform/server'
import { expect, test } from 'vitest'
import { seedRealtimeForm } from './draft-realtime-test-fixture.js'
import { installAuthPlugins, samlInstallation } from './identity-test-fixture.js'
import { withTestDatabase } from './test-database.js'

const publicUrl = 'http://localhost:7480'
const keycloak = 'https://localhost:7443'
const issuer = keycloak + '/realms/wrongform'
const authorization = v.object({ authorizationUrl: v.string() })
const managementToken = v.object({ access_token: v.string() })
const realmKeys = v.object({ active: v.object({ RS256: v.string() }), keys: v.array(v.object({ kid: v.string(), certificate: v.string().optional() })) })

async function configureServiceProvider(clientId: string, callback: string) {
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
    body: JSON.stringify({ clientId, enabled: true, protocol: 'saml', redirectUris: [callback],
      attributes: {
        'saml.assertion.signature': 'true', 'saml.server.signature': 'true', 'saml.client.signature': 'false',
        'saml.force.post.binding': 'true', 'saml.signature.algorithm': 'RSA_SHA256', saml_assertion_consumer_url_post: callback,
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
  'accepts a Keycloak signed SAML sign-in for a verified organization and calls the real ACS', async () => {
    await withTestDatabase(async ({ pool }) => {
      await runCoreMigrations(pool)
      const masterKey = Buffer.alloc(32, 151)
      const { database, tenantId, roleId } = await seedRealtimeForm(pool, masterKey)
      const providerId = newId('sam')
      const route = `/api/v1/auth/saml/${providerId}`
      const callback = publicUrl + route + '/acs'
      const clientId = `urn:wrongform:saml:${tenantId}:${providerId}`
      const certificate = await configureServiceProvider(clientId, callback)
      const directory = await mkdtemp(join(tmpdir(), 'wf-keycloak-saml-'))
      try {
        await installAuthPlugins(directory, [samlInstallation])
        const kernel = await createWrongformKernel({ directory, database, plugins: [samlInstallation],
          corePackages: new Map([[samlInstallation.id, samlInstallation.package]]), hookLogger: { warn() {}, error() {} } })
        const sessions = createIdentitySessions(database, { masterKey })
        const { resolvePermissions } = kernel.authorization ?? expect.unreachable('Expected tenant authorization')
        const app = createHttpApp({
          version: '1.0.0', readiness: { postgres: () => true, migrations: () => true, criticalPlugins: () => true },
          rateLimiter: createRateLimiter(database, { secret: masterKey }),
          security: { requests: kernel.requests, publicUrl, authenticate: createSessionAuthenticator({ sessions, resolvePermissions }) },
          routes: [
            ...createSamlLoginRoutes({ publicUrl, database, kernel, sessions }), ...createSessionManagementRoutes({ sessions, resolvePermissions }), {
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
          const browser = await chromium.launch()
          try {
            for (const verified of [false, true]) {
              if (verified) await pool.query(`INSERT INTO core.tenant_domains (id, tenant_id, hostname, verification_token_hash, verified_at)
                VALUES ($1, $2, 'example.test', $3, statement_timestamp())`, [newId('dom'), tenantId, 'a'.repeat(64)])
              const context = await browser.newContext({ ignoreHTTPSErrors: true })
              try {
                const page = await context.newPage()
                await page.goto(publicUrl + '/readyz')
                const raw: unknown = await page.evaluate(async path => {
                  const response = await fetch(path + '/start', {
                    method: 'POST', headers: { 'content-type': 'application/json' },
                    body: JSON.stringify({ tenant: 'realtime-test', returnTo: '/admin/forms' }),
                  })
                  return response.json()
                }, route)
                await page.goto(authorization.parse(raw).authorizationUrl)
                await page.locator('#username').fill('oidc-fixture')
                await page.locator('#password').fill('synthetic-keycloak-fixture-password')
                const acs = page.waitForResponse(response => response.url() === callback && response.request().method() === 'POST')
                await page.locator('#kc-login').click()
                expect((await acs).status()).toBe(303)
                await page.waitForURL(verified ? publicUrl + '/admin/forms' : /\/admin\/login\?.*samlError=1/u)
                const response = await page.request.get(publicUrl + '/api/v1/me')
                expect(response.status()).toBe(verified ? 200 : 401)
                if (verified) expect(await response.json()).toMatchObject({ activeTenantId: tenantId, memberships: [{ tenantId, roleId }] })
              } finally { await context.close() }
            }
          } finally { await browser.close() }
          const identity = await pool.query("SELECT data, subject FROM core.auth_identities WHERE provider = 'saml'")
          expect(identity).toEqual([{ data: {}, subject: expect.stringMatching(/^[a-f0-9]{64}$/u) }])
        } finally { await server.stop() }
      } finally { await rm(directory, { recursive: true, force: true }) }
    })
  }, 50_000,
)

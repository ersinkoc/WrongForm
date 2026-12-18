import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { v } from '@oxog/vld'
import { chromium } from '@playwright/test'
import { createIdentitySessions, createIdentityTotp, createRateLimiter, createWrongformKernel, defaultTenantSecurityPolicy,
  newId, runCoreMigrations, SecretKeyRing, SecretStore } from '@wrongform/kernel'
import { createHttpApp, createOidcLoginRoutes, createSessionAuthenticator, createSessionManagementRoutes, createTenantSessionPolicy,
  createTotpRoutes, startServer } from '@wrongform/server'
import { expect, test } from 'vitest'
import { seedRealtimeForm } from './draft-realtime-test-fixture.js'
import { authenticatorCode, enrollLocalTestTotp, installAuthPlugins, oidcInstallation, testAuthenticatorClock,
  totpInstallation, verifyKeycloakSessionReauthentication, verifyKeycloakSessionTotp } from './identity-test-fixture.js'
import { withTestDatabase } from './test-database.js'

const publicUrl = 'http://localhost:7479'
const keycloak = 'https://localhost:7443'
const issuer = keycloak + '/realms/wrongform'
const providerId = 'oid_' + '0'.repeat(26)
const userName = 'oidc-fixture'
const adminRecords = v.array(v.object({ id: v.string() })).length(1)
const authorization = v.object({ authorizationUrl: v.string() })
const managementToken = v.object({ access_token: v.string() })

async function changeGroup(method: 'PUT' | 'DELETE') {
  const login = await fetch(keycloak + '/realms/master/protocol/openid-connect/token', {
    method: 'POST', body: new URLSearchParams({ client_id: 'admin-cli', grant_type: 'password',
      username: 'fixture-manager', password: 'synthetic-keycloak-manager-password' }),
  })
  expect(login.status).toBe(200)
  const { access_token: token } = managementToken.parse(await login.json())
  const headers = { Authorization: `Bearer ${token}` }
  const base = keycloak + '/admin/realms/wrongform'
  const [user] = adminRecords.parse(await (await fetch(`${base}/users?username=${userName}&exact=true`, { headers })).json())
  const [group] = adminRecords.parse(await (await fetch(`${base}/groups?search=edit&exact=true`, { headers })).json())
  const membership = await fetch(`${base}/users/${user?.id}/groups/${group?.id}`, { headers, method })
  expect(membership.status).toBe(204)
}

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1' && process.env.WRONGFORM_KEYCLOAK_TESTS === '1')(
  'signs in through the Keycloak browser page and applies the next login’s group membership', async () => {
    await withTestDatabase(async ({ pool }) => {
      await runCoreMigrations(pool)
      const masterKey = Buffer.alloc(32, 159)
      const { database, tenantId, roleId } = await seedRealtimeForm(pool, masterKey)
      const viewerId = newId('rol')
      const directory = await mkdtemp(join(tmpdir(), 'wf-keycloak-login-'))
      try {
        const plugins = [oidcInstallation, totpInstallation]
        await installAuthPlugins(directory, plugins)
        const secretKeys = new SecretKeyRing(1, [{ version: 1, key: masterKey }])
        const clock = testAuthenticatorClock(database)
        const kernel = await createWrongformKernel({ directory, database, plugins,
          totp: createIdentityTotp(clock.database, { masterKey, secretKeys }),
          corePackages: new Map(plugins.map(plugin => [plugin.id, plugin.package])), hookLogger: { warn() {}, error() {} } })
        const sessions = createIdentitySessions(database, { masterKey })
        const tenantSso = createTenantSessionPolicy(database)
        const { resolvePermissions } = kernel.authorization ?? expect.unreachable('Expected tenant authorization')
        const secrets = new SecretStore(database, secretKeys)
        const app = createHttpApp({
          version: '1.0.0', readiness: { postgres: () => true, migrations: () => true, criticalPlugins: () => true },
          rateLimiter: createRateLimiter(database, { secret: masterKey }),
          security: { requests: kernel.requests, publicUrl, authenticate: createSessionAuthenticator({ sessions, resolvePermissions, tenantSso }) },
          routes: [
            ...createOidcLoginRoutes({ publicUrl, database, kernel, sessions, secrets, secretKeys, publicFetch(hosts) {
              expect(hosts).toEqual(['localhost'])
              return (url, init) => {
                expect(new URL(url).origin).toBe(keycloak)
                const { timeoutMs, ...options } = init ?? {}
                return fetch(url, { ...options, signal: options.signal ?? AbortSignal.timeout(timeoutMs ?? 8_000) })
              }
            } }), ...createSessionManagementRoutes({ sessions, resolvePermissions, tenantSso }), ...createTotpRoutes(kernel), {
              method: 'get', path: '/admin/forms', operationId: 'oidcManagementFixture', summary: 'Check the management session', authentication: 'required',
              responses: { 200: { description: 'Accepted' } }, handler: () => Response.json({ tenantId: kernel.requests.require().tenantId }),
            },
          ],
        })
        const server = await startServer({ mode: 'api', http: { app, hostname: '127.0.0.1', port: 7479 }, kernel, async closeInfrastructure() {} })
        try {
          await pool.query(`INSERT INTO core.roles (id, tenant_id, key, name, permissions) VALUES ($1,$2,'viewer','Viewer',ARRAY['forms:read'])`, [viewerId, tenantId])
          const mapping = { source: 'group', attribute: 'groups', rules: [{ equals: 'edit', roleKey: 'editor' }], defaultRoleKey: 'viewer', syncOnLogin: true }
          await pool.query(`INSERT INTO core.oidc_providers (id, tenant_id, name, issuer, client_id, scopes, trusted_origins, claim_mapping, enabled)
            VALUES ($1,$2,'Keycloak',$3,'wrongform-fixture',ARRAY['email','profile'],'{}',$4,true)`, [providerId, tenantId, issuer, mapping])
          await secrets.put({ tenantId, owner: 'auth-oidc', name: providerId }, 'synthetic-keycloak-client-secret')
          await changeGroup('PUT')
          const browser = await chromium.launch()
          try {
            let secret: string | undefined
            for (const [index, assignedRole] of [roleId, viewerId, viewerId].entries()) {
              if (index === 1) await changeGroup('DELETE')
              const context = await browser.newContext({ ignoreHTTPSErrors: true })
              try {
                const page = await context.newPage()
                await page.goto(publicUrl + '/readyz')
                const providers = await page.request.get(publicUrl + '/api/v1/auth/oidc/providers?tenant=realtime-test')
                expect(providers.status()).toBe(200)
                expect(await providers.json()).toEqual({ providers: [{ id: providerId, name: 'Keycloak' }] })
                expect((await page.request.get(publicUrl + '/api/v1/me')).status()).toBe(401)
                const raw: unknown = await page.evaluate(async id => {
                  const response = await fetch(`/api/v1/auth/oidc/${id}/start`, {
                    method: 'POST', headers: { 'content-type': 'application/json' },
                    body: JSON.stringify({ tenant: 'realtime-test', returnTo: '/admin/forms' }),
                  })
                  return response.json()
                }, providerId)
                await page.goto(authorization.parse(raw).authorizationUrl)
                expect((await page.request.get(publicUrl + '/api/v1/me')).status()).toBe(401)
                await page.locator('#username').fill(userName)
                await page.locator('#password').fill('synthetic-keycloak-fixture-password')
                const callback = page.waitForResponse(response => new URL(response.url()).pathname === `/api/v1/auth/oidc/${providerId}/callback`)
                await page.locator('#kc-login').click()
                const completed = await callback
                expect(completed.status()).toBe(303)
                const request = completed.request()
                const headers = await request.allHeaders()
                expect(request.isNavigationRequest()).toBe(true)
                expect(headers['sec-fetch-mode']).toBe('navigate')
                expect(headers['sec-fetch-dest']).toBe('document')
                if (secret) {
                  clock.advanceStep()
                  const active = await verifyKeycloakSessionTotp(page, publicUrl, 'realtime-test', authenticatorCode(secret, clock.counter()))
                  expect(active).toBe(tenantId)
                } else await page.waitForURL(publicUrl + '/admin/forms')
                const response = await page.request.get(publicUrl + '/api/v1/me')
                expect(response.status()).toBe(200)
                const profile: unknown = await response.json()
                expect(profile).toMatchObject({ activeTenantId: tenantId, memberships: [{ tenantId, roleId: assignedRole }] })
                if (index === 0) await verifyKeycloakSessionReauthentication(page, publicUrl, 'oidc')
                if (index === 1) {
                  const { user } = v.object({ user: v.object({ id: v.string() }) }).parse(profile)
                  const local = await sessions.issue(user.id, { method: 'password', mfaSatisfied: false })
                  secret = await enrollLocalTestTotp(publicUrl, local, clock.counter())
                  await pool.query('UPDATE core.tenants SET security_policy = $2::jsonb WHERE id = $1',
                    [tenantId, { ...defaultTenantSecurityPolicy(12), mfa: 'required', allowedMfaMethods: ['totp'] }])
                }
              } finally { await context.close() }
            }
          } finally { await browser.close() }
        } finally { await server.stop() }
      } finally { await rm(directory, { recursive: true, force: true }) }
    })
  }, 45_000,
)

import { chromium, expect as browserExpect } from '@playwright/test'
import { createIdentitySessions, createRateLimiter, createWrongformKernel, defaultTenantSecurityPolicy, newId, runCoreMigrations, SecretKeyRing } from '@wrongform/kernel'
import { createHttpApp, createSamlLoginRoutes, createSessionManagementRoutes, createTenantSessionPolicy, startServer } from '@wrongform/server'
import { expect, test, vi } from 'vitest'
import { seedRealtimeForm } from './draft-realtime-test-fixture.js'
import { withTestDatabase } from './test-database.js'

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')('confirms independent SAML portal accounts only in their originating Chromium sessions', { timeout: 30_000 }, async () => {
  await withTestDatabase(async ({ pool }) => {
    await runCoreMigrations(pool)
    const masterKey = Buffer.alloc(32, 217)
    const { database, tenantId } = await seedRealtimeForm(pool, masterKey)
    const providerId = newId('sam')
    const signIn = `/api/v1/auth/saml/${providerId}`
    const portal = signIn + '/portal'
    const confirm = portal + '/confirm'
    const issuer = 'urn:fixture:portal'
    const email = 'portal-member@example.test'
    const secondProvider = newId('sam')
    const secondTenant = newId('tnt')
    const secondRole = newId('rol')
    const secondPortal = `/api/v1/auth/saml/${secondProvider}/portal`
    const secondConfirm = secondPortal + '/confirm'
    const secondIssuer = 'urn:fixture:second-portal'
    const secondEmail = 'second-portal-member@example.net'
    const metadataXml = '<EntityDescriptor xmlns="urn:oasis:names:tc:SAML:2.0:metadata" entityID="urn:fixture:portal"><Organization><OrganizationName xml:lang="tr">Çağrı</OrganizationName></Organization></EntityDescriptor>'
    let assertionId = '_signed-fixture'
    const rule = { source: 'group', attribute: 'groups', rules: [], defaultRoleKey: 'editor', syncOnLogin: true }
    await pool.query(`
      INSERT INTO core.tenant_domains (id, tenant_id, hostname, verification_token_hash, verified_at)
      VALUES ($1,$2,'example.test',$3,statement_timestamp())
    `, [newId('dom'), tenantId, 'a'.repeat(64)])
    await pool.query("INSERT INTO core.tenants (id,slug,name,plan_id,status) VALUES ($1,'other-portal','Other portal','realtime-test','active')", [secondTenant])
    await pool.query("INSERT INTO core.roles (id,tenant_id,key,name,permissions) VALUES ($1,$2,'editor','Editor',ARRAY['forms:read','forms:edit'])",
      [secondRole, secondTenant])
    await pool.query(`INSERT INTO core.tenant_domains (id,tenant_id,hostname,verification_token_hash,verified_at)
      VALUES ($1,$2,'example.net',$3,statement_timestamp())`, [newId('dom'), secondTenant, 'b'.repeat(64)])
    await pool.query(`
      INSERT INTO core.saml_providers (id, tenant_id, name, idp_entity_id, entry_point, certificates, email_attribute, claim_mapping, enabled, portal_login_enabled)
      VALUES ($1,$2,'Portal',$3,'https://identity.example.test/saml',ARRAY['fixture certificate'],'mail',$4::jsonb,true,false),
        ($5,$7,'Second portal',$6,'https://second.example.test/saml',ARRAY['second fixture certificate'],'mail',$4::jsonb,true,true)
    `, [providerId, tenantId, issuer, rule, secondProvider, secondIssuer, secondTenant])

    const core = await createWrongformKernel({ directory: process.cwd(), database, plugins: [], hookLogger: { warn() {}, error() {} } })
    let app: ReturnType<typeof createHttpApp> | undefined
    const server = await startServer({ kernel: core, mode: 'api', http: { app: {
      fetch(request, peer) {
        if (!app) return Promise.resolve(new Response(null, { status: 503 }))
        return app.fetch(request, peer)
      },
    }, hostname: '127.0.0.1', port: 0 }, async closeInfrastructure() {} })
    const origin = 'http://localhost:' + (server.address?.port ?? expect.unreachable('Expected a local SAML test listener'))
    const browser = await chromium.launch()
    try {
      core.registries.authProviders.registerForReload('auth-saml', { name: 'saml', kind: 'primary', saml: {
        metadata: () => metadataXml, async start() { return expect.unreachable('Expected portal sign-in') }, async verify() { return null },
        async verifyPortal(input, response) {
          if (response !== 'verified-portal-fixture') return null
          const second = input.identityProviderId === secondIssuer
          const configuredIssuer = second ? secondIssuer : issuer
          expect(input.callbackUrl).toBe(origin + (second ? secondPortal : portal))
          expect(input.identityProviderId).toBe(configuredIssuer)
          return { issuer: configuredIssuer, subject: 'portal-worker', assertionId: second ? '_second-provider-fixture' : assertionId,
            validUntil: new Date(Date.now() + 120_000), attributes: { mail: second ? secondEmail : email, groups: ['staff'] } }
        },
      } })
      const status = core.plugins.status.bind(core.plugins)
      vi.spyOn(core.plugins, 'status').mockImplementation(id => id === 'auth-saml' ? { state: 'ready' } : status(id))
      const sessions = createIdentitySessions(database, { masterKey })
      const tenantSso = createTenantSessionPolicy(database)
      const authorization = core.authorization ?? expect.unreachable('Expected identity authorization')
      app = createHttpApp({ version: '1.0.0', readiness: { postgres: () => true, migrations: () => true, criticalPlugins: () => true },
        security: { requests: core.requests }, rateLimiter: createRateLimiter(database, { secret: masterKey }),
        routes: [...createSamlLoginRoutes({ publicUrl: origin, database, kernel: core, sessions, tenantSso,
          secretKeys: new SecretKeyRing(1, [{ version: 1, key: masterKey }]) }),
        ...createSessionManagementRoutes({ sessions, tenantSso, resolvePermissions: authorization.resolvePermissions })],
      })
      const metadata = await fetch(`${origin}/api/v1/auth/saml/${providerId}/metadata?tenant=realtime-test`)
      expect(metadata.status).toBe(200)
      expect(metadata.headers.get('content-type')).toBe('application/samlmetadata+xml; charset=utf-8')
      expect(new TextDecoder('utf-8', { fatal: true }).decode(await metadata.arrayBuffer())).toBe(metadataXml)
      const context = await browser.newContext()
      const other = await browser.newContext()
      const page = await context.newPage()
      const stranger = await other.newPage()
      const start = () => context.request.post(origin + portal, {
        form: { SAMLResponse: 'verified-portal-fixture', RelayState: 'https://outside.example.test' }, maxRedirects: 0,
      })
      const backgroundRequest = { 'Sec-Fetch-Mode': 'cors', 'Sec-Fetch-Dest': 'empty' }
      const accounts = () => pool.query('SELECT id FROM core.users WHERE email = $1', [email])
      expect((await start()).status()).toBe(401)
      await pool.query('UPDATE core.saml_providers SET portal_login_enabled = true WHERE tenant_id = $1 AND id = $2', [tenantId, providerId])
      for (const path of [signIn + '/acs', portal]) {
        const denied = await context.request.post(origin + path, { form: {}, headers: backgroundRequest })
        expect(denied.status()).toBe(403)
        expect(await denied.json()).toMatchObject({ code: 'auth.forbidden' })
        expect(denied.headers()['set-cookie']).toBeUndefined()
        const malformed = await context.request.post(origin + path, {
          data: 'SAMLResponse=%EF', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        })
        expect(malformed.status()).toBe(400)
        expect(await malformed.json()).toMatchObject({ code: 'http.invalid_form' })
        expect(malformed.headers()['set-cookie']).toBeUndefined()
      }
      expect(await pool.query('SELECT 1 FROM core.saml_portal_approvals WHERE tenant_id = $1', [tenantId])).toEqual([])
      const started = await start()
      expect(started.status()).toBe(303)
      expect(started.headers().location).toBe(confirm)
      const startCookies = started.headersArray().filter(header => header.name.toLowerCase() === 'set-cookie').map(header => header.value)
      const proofAttributes = 'Secure; HttpOnly; SameSite=Lax'
      expect(startCookies[0]).toMatch(/^__Secure-wf_saml_portal=[A-Za-z0-9._-]+; /u)
      expect(startCookies[0]).toContain(`Path=${confirm};`)
      expect(startCookies[1]).toBe(`wf_saml_portal=; Path=${confirm}; Max-Age=0; ${proofAttributes}`)
      expect(await context.cookies(origin + confirm)).toContainEqual(expect.objectContaining({
        name: '__Secure-wf_saml_portal', path: confirm, httpOnly: true, secure: true, sameSite: 'Lax',
      }))
      expect(await context.cookies(origin + '/admin/')).toEqual([])
      expect(started.headers()['set-cookie']).not.toContain(email)
      expect((await start()).status()).toBe(401)
      expect(await accounts()).toEqual([])
      expect((await context.request.get(origin + '/api/v1/me')).status()).toBe(401)
      expect((await stranger.goto(origin + confirm))?.status()).toBe(410)
      expect((await page.goto(origin + confirm))?.status()).toBe(200)
      await browserExpect(page.getByRole('heading', { name: 'Confirm organization sign-in' })).toBeVisible()
      await browserExpect(page.getByText(email)).toBeVisible()
      await browserExpect(page.getByText('Realtime', { exact: true })).toBeVisible()
      const approval = await page.locator('input[name="approval"]').inputValue()
      expect((await other.request.post(origin + confirm, { form: { approval }, headers: { Origin: origin } })).status()).toBe(410)
      expect((await context.request.post(origin + confirm, { form: { approval }, headers: { Origin: 'https://outside.example.test' } })).status()).toBe(403)
      const backgroundApproval = await context.request.post(origin + confirm, { form: {}, headers: { ...backgroundRequest, Origin: origin } })
      expect(backgroundApproval.status()).toBe(403)
      expect(await backgroundApproval.json()).toMatchObject({ code: 'auth.forbidden' })
      expect(backgroundApproval.headers()['set-cookie']).toBeUndefined()
      const malformedApproval = await context.request.post(origin + confirm, {
        data: 'approval=%', headers: { 'Content-Type': 'application/x-www-form-urlencoded', Origin: origin },
      })
      expect(malformedApproval.status()).toBe(400)
      expect(await malformedApproval.json()).toMatchObject({ code: 'http.invalid_form' })
      expect(malformedApproval.headers()['set-cookie']).toBeUndefined()
      expect(await pool.query('SELECT consumed_at FROM core.saml_portal_approvals WHERE tenant_id = $1 AND provider_id = $2', [tenantId, providerId]))
        .toEqual([{ consumed_at: null }])
      expect(await accounts()).toEqual([])
      const completed = page.waitForResponse(response => response.url() === origin + confirm && response.request().method() === 'POST')
      await page.getByRole('button', { name: 'Sign in' }).click()
      const confirmed = await completed
      expect(confirmed.status()).toBe(303)
      const confirmationCookies = await confirmed.headersArray()
      expect(confirmationCookies.filter(header => header.name.toLowerCase() === 'set-cookie').map(header => header.value))
        .toEqual(expect.arrayContaining([
          `__Secure-wf_saml_portal=; Path=${confirm}; Max-Age=0; ${proofAttributes}`,
          `wf_saml_portal=; Path=${confirm}; Max-Age=0; ${proofAttributes}`,
        ]))
      expect(await context.cookies(origin + confirm)).not.toContainEqual(expect.objectContaining({ name: '__Secure-wf_saml_portal' }))
      const me = await context.request.get(origin + '/api/v1/me')
      expect(me.status()).toBe(200)
      expect(await me.json()).toMatchObject({ activeTenantId: tenantId, user: { email } })
      expect(await accounts()).toHaveLength(1)
      expect((await context.request.post(origin + confirm, { form: { approval }, headers: { Origin: origin } })).status()).toBe(410)
      expect(await pool.query('SELECT consumed_at FROM core.saml_portal_approvals WHERE tenant_id = $1 AND provider_id = $2', [tenantId, providerId]))
        .toEqual([{ consumed_at: expect.any(Date) }])

      const separate = await browser.newContext()
      try {
        expect((await separate.request.post(origin + secondPortal, {
          form: { SAMLResponse: 'verified-portal-fixture' }, maxRedirects: 0,
        })).status()).toBe(303)
        const secondPage = await separate.newPage()
        expect((await secondPage.goto(origin + secondConfirm))?.status()).toBe(200)
        await browserExpect(secondPage.getByText(secondEmail)).toBeVisible()
        await browserExpect(secondPage.getByText('Other portal', { exact: true })).toBeVisible()
        expect((await context.request.get(origin + secondConfirm)).status()).toBe(410)
        const separateApproval = await secondPage.locator('input[name="approval"]').inputValue()
        expect((await separate.request.post(origin + secondConfirm, {
          form: { approval: separateApproval }, headers: { Origin: origin }, maxRedirects: 0,
        })).status()).toBe(303)
        expect(await (await separate.request.get(origin + '/api/v1/me')).json()).toMatchObject({
          activeTenantId: secondTenant, user: { email: secondEmail }, memberships: [{ tenantId: secondTenant, roleId: secondRole }],
        })
        expect(await (await context.request.get(origin + '/api/v1/me')).json()).toMatchObject({ activeTenantId: tenantId, user: { email } })
        expect(await pool.query("SELECT count(DISTINCT subject)::int AS count FROM core.auth_identities WHERE provider = 'saml'"))
          .toEqual([{ count: 2 }])
      } finally { await separate.close() }

      await pool.query('UPDATE core.tenants SET security_policy = $2::jsonb WHERE id = $1',
        [tenantId, { ...defaultTenantSecurityPolicy(12), mfa: 'required', allowedMfaMethods: ['totp'] }])
      assertionId = '_second-signed-fixture'
      expect((await other.request.post(origin + portal, {
        form: { SAMLResponse: 'verified-portal-fixture' }, maxRedirects: 0,
      })).status()).toBe(303)
      await stranger.goto(origin + confirm)
      const secondApproval = await stranger.locator('input[name="approval"]').inputValue()
      const denied = await other.request.post(origin + confirm, {
        form: { approval: secondApproval }, headers: { Origin: origin }, maxRedirects: 0,
      })
      expect(denied.status()).toBe(303)
      expect(denied.headers().location).toContain('samlError=1')
      expect(denied.headers()['set-cookie']).not.toContain('__Host-wf_session=')
      expect((await other.request.get(origin + '/api/v1/me')).status()).toBe(401)

    } finally { await browser.close(); await server.stop() }
  })
})

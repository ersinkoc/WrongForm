import { createIdentitySessions, defaultTenantSecurityPolicy, RequestContextStore, runCoreMigrations, writeTenantSecurityPolicy } from '@wrongform/kernel'
import { createHttpApp, createSessionAuthenticator, createSessionManagementRoutes, createTenantNetworkPolicy, sessionCookies } from '@wrongform/server'
import { expect, test } from 'vitest'
import { seedRealtimeForm } from './draft-realtime-test-fixture.js'
import { withTestDatabase } from './test-database.js'

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')('restricts organization HTTP and tenant selection while keeping the public route available', async () => {
  await withTestDatabase(async ({ pool }) => {
    await runCoreMigrations(pool)
    const masterKey = Buffer.alloc(32, 54)
    const { database, tenantId, cookie } = await seedRealtimeForm(pool, masterKey)
    const [editor] = await pool.query("SELECT id FROM core.users WHERE email = 'editor@example.test'")
    const actorId = typeof editor?.id === 'string' ? editor.id : expect.unreachable('Expected an editor')
    const sessions = createIdentitySessions(database, { masterKey })
    const general = await sessions.issue(actorId, { mfaSatisfied: false, method: 'password' })
    const generalCookie = sessionCookies(general).map(value => value.split(';', 1)[0]).join('; ')
    const tenantNetwork = createTenantNetworkPolicy(database, 12)
    const requests = new RequestContextStore()
    const resolvePermissions = async () => ({ tenant: new Set<string>(), workspaces: new Map<string, ReadonlySet<string>>() })
    const app = createHttpApp({
      version: '1.0.0', readiness: { postgres: () => true, migrations: () => true, criticalPlugins: () => true },
      security: {
        requests, trustedProxies: ['10.0.0.0/8'], enforceTenantNetwork: tenantNetwork.enforce,
        authenticate: createSessionAuthenticator({ sessions, resolvePermissions }),
      },
      routes: [
        ...createSessionManagementRoutes({ sessions, resolvePermissions, tenantNetwork }),
        { method: 'get', path: '/api/v1/test-organization/forms', operationId: 'testOrganizationNetwork', summary: 'Test managed forms',
          authentication: 'required', responses: { 200: { description: 'Organization forms' } },
          handler: () => Response.json({ tenantId: requests.require().tenantId }) },
        { method: 'get', path: '/f/public-network-fixture', operationId: 'testPublicFormNetwork', summary: 'Test a public form',
          responses: { 200: { description: 'Public form response' } }, handler: () => new Response('Public form') },
      ],
    })
    const origin = 'https://forms.example.test'
    const forms = origin + '/api/v1/test-organization/forms'
    const read = (peer?: string, forwarding?: string) => app.fetch(new Request(forms, {
      headers: { cookie, ...(forwarding && { 'x-forwarded-for': forwarding }) },
    }), peer)
    expect((await read()).status).toBe(200)
    await database.withTenant(tenantId, tx => writeTenantSecurityPolicy(tx, { tenantId, actorId }, '1',
      { ...defaultTenantSecurityPolicy(12), ipAllowlist: ['192.0.2.0/24', '2001:db8::/32'] }, 12))
    expect((await read()).status).toBe(403)
    const denied = await read('198.51.100.4', '192.0.2.19')
    expect(denied.status, await denied.clone().text()).toBe(403)
    expect(await denied.json()).toMatchObject({ code: 'auth.tenant_network_denied' })
    expect((await read('2001:db8::4')).status).toBe(200)
    expect((await read('::ffff:c000:214')).status).toBe(200)
    expect((await read('10.0.0.1', '192.0.2.19')).status).toBe(200)
    const publicForm = await app.fetch(new Request(origin + '/f/public-network-fixture', { headers: { cookie } }), '198.51.100.4')
    expect(await publicForm.text()).toBe('Public form')
    expect((await app.fetch(new Request(origin + '/api/v1/me', { headers: { cookie: generalCookie } }), '198.51.100.4')).status).toBe(200)

    const select = (peer: string) => app.fetch(new Request(origin + '/api/v1/session/switch-tenant', {
      method: 'POST',
      headers: { cookie: generalCookie, 'x-wf-csrf': general.csrfToken, 'content-type': 'application/json' },
      body: JSON.stringify({ tenantId }),
    }), peer)
    expect((await select('198.51.100.4')).status).toBe(403)
    expect((await sessions.verify(general.token))?.tenantId).toBeNull()
    expect((await select('192.0.2.19')).status).toBe(204)
    expect((await sessions.verify(general.token))?.tenantId).toBe(tenantId)
    await pool.query("UPDATE core.tenants SET status = 'suspended' WHERE id = $1", [tenantId])
    expect((await read('192.0.2.19')).status).toBe(403)

  })
})

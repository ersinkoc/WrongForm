import { createIdentitySessions, createWrongformKernel, defaultTenantSecurityPolicy, runCoreMigrations, writeTenantSecurityPolicy } from '@wrongform/kernel'
import { createHttpApp, createSessionAuthenticator, createTenantNetworkPolicy, createTenantNetworkSettingsRoutes } from '@wrongform/server'
import { expect, test } from 'vitest'
import { seedRealtimeForm } from './draft-realtime-test-fixture.js'
import { withTestDatabase } from './test-database.js'

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')('saves versioned network ranges without locking out the administrator or changing other settings', async () => {
  await withTestDatabase(async ({ pool }) => {
    await runCoreMigrations(pool)
    const masterKey = Buffer.alloc(32, 54)
    const { database, tenantId, cookie, csrfToken, roleId } = await seedRealtimeForm(pool, masterKey)
    const kernel = await createWrongformKernel({ directory: process.cwd(), database, plugins: [], hookLogger: { warn() {}, error() {} } })
    try {
      const network = createTenantNetworkPolicy(database, 8)
      const sessions = createIdentitySessions(database, { masterKey })
      const { resolvePermissions } = kernel.authorization ?? expect.unreachable('Expected authorization')
      const app = createHttpApp({
        version: '1.0.0', readiness: { postgres: () => true, migrations: () => true, criticalPlugins: () => true },
        security: { requests: kernel.requests, trustedProxies: ['10.0.0.0/8'], enforceTenantNetwork: network.enforce,
          authenticate: createSessionAuthenticator({ sessions, resolvePermissions }) },
        routes: createTenantNetworkSettingsRoutes(kernel, 8),
      })
      const url = 'https://forms.example.test/api/v1/tenant/network-policy'
      const get = (peer = '192.0.2.19') => app.fetch(new Request(url, { headers: { cookie } }), peer)
      const write = (value: string[], tag: string, peer = '192.0.2.19', forwarded = '192.0.2.19') => app.fetch(new Request(url, {
        method: 'PUT', headers: { cookie, 'if-match': tag, 'x-wf-csrf': csrfToken, 'content-type': 'application/json', 'x-forwarded-for': forwarded },
        body: JSON.stringify({ ipAllowlist: value }),
      }), peer)
      expect((await get()).status).toBe(403)
      await pool.query("UPDATE core.roles SET permissions = array_append(permissions, 'tenant:manage') WHERE tenant_id = $1 AND id = $2", [tenantId, roleId])
      const [editor] = await pool.query("SELECT id FROM core.users WHERE email = 'editor@example.test'")
      const actorId = typeof editor?.id === 'string' ? editor.id : expect.unreachable('Expected an editor')
      await database.withTenant(tenantId, tx => writeTenantSecurityPolicy(tx, { tenantId, actorId }, '1',
        { ...defaultTenantSecurityPolicy(12), sessionTtlHours: 9 }, 12))

      const before = await get()
      expect(await before.json()).toEqual({ ipAllowlist: [] })
      const tag = before.headers.get('etag') ?? expect.unreachable('Expected a revision')
      expect((await write([], tag)).headers.get('etag')).toBe(tag)
      expect((await write(['192.0.2.1'], tag)).status).toBe(422)
      const selfLockout = await write(['192.0.2.0/24'], tag, '198.51.100.8')
      expect(selfLockout.status).toBe(422)
      expect(await selfLockout.json()).toMatchObject({ code: 'validation.tenant_network_self_lockout' })
      const restricted = await write(['192.0.2.0/24'], tag, '10.0.0.17')
      expect(restricted.status, await restricted.clone().text()).toBe(200)
      expect(await restricted.json()).toEqual({ ipAllowlist: ['192.0.2.0/24'] })
      const currentTag = restricted.headers.get('etag') ?? expect.unreachable('Expected an updated revision')
      expect(currentTag).not.toBe(tag)
      expect((await write([], tag)).status).toBe(409)
      expect((await get('198.51.100.8')).status).toBe(403)
      expect((await get()).status).toBe(200)
      const [policy] = await pool.query("SELECT security_policy->'sessionTtlHours' AS ttl FROM core.tenants WHERE id = $1", [tenantId])
      expect(policy?.ttl).toBe(9)
      expect((await write([], currentTag)).status).toBe(200)
      expect((await get('198.51.100.8')).status).toBe(200)
    } finally { await kernel.stop() }
  })
})

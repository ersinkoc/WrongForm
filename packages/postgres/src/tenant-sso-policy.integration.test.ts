import { createIdentitySessions, createWrongformKernel, defaultTenantSecurityPolicy, newId, runCoreMigrations, writeTenantSecurityPolicy } from '@wrongform/kernel'
import { createHttpApp, createSessionAuthenticator, createSessionManagementRoutes, createTenantSsoPolicy, sessionCookies } from '@wrongform/server'
import { expect, test } from 'vitest'
import { seedRealtimeForm } from './draft-realtime-test-fixture.js'
import { withTestDatabase } from './test-database.js'

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')('requires work sign-in only in the verified organization while preserving general account access', async () => {
  await withTestDatabase(async ({ pool }) => {
    await runCoreMigrations(pool)
    const masterKey = Buffer.alloc(32, 54)
    const { database, tenantId, roleId } = await seedRealtimeForm(pool, masterKey)
    const kernel = await createWrongformKernel({ directory: process.cwd(), database, plugins: [], hookLogger: { warn() {}, error() {} } })
    try {
      const [editor] = await pool.query("SELECT id FROM core.users WHERE email = 'editor@example.test'")
      const user = typeof editor?.id === 'string' ? editor.id : expect.unreachable('Expected an editor')
      const external = newId('usr')
      await pool.query("INSERT INTO core.users (id,email,name) VALUES ($1,'external@other.test','External member')", [external])
      await pool.query("INSERT INTO core.memberships (id,tenant_id,user_id,role_id,status) VALUES ($1,$2,$3,$4,'active')", [newId('mem'), tenantId, external, roleId])
      const alternative = newId('tnt')
      const alternateRole = newId('rol')
      await pool.query("INSERT INTO core.tenants (id,slug,name,status,plan_id) VALUES ($1,'alternate','Alternate','active','realtime-test')", [alternative])
      await pool.query("INSERT INTO core.roles (id,tenant_id,key,name,permissions) VALUES ($1,$2,'editor','Editor',ARRAY['forms:read'])", [alternateRole, alternative])
      await pool.query("INSERT INTO core.memberships (id,tenant_id,user_id,role_id,status) VALUES ($1,$2,$3,$4,'active')", [newId('mem'), alternative, user, alternateRole])
      const domain = newId('dom')
      await pool.query("INSERT INTO core.tenant_domains (id,tenant_id,hostname,verification_token_hash) VALUES ($1,$2,'example.test',$3)",
        [domain, tenantId, 'a'.repeat(64)])

      const sessions = createIdentitySessions(database, { masterKey })
      const issue = (userId: string) => sessions.issue(userId, { mfaSatisfied: false, method: 'password' })
      const [local, general, outside] = await Promise.all([issue(user), issue(user), issue(external)])
      await sessions.switchTenant(local, tenantId)
      await sessions.switchTenant(outside, tenantId)
      const tenantSso = createTenantSsoPolicy(database)
      const { resolvePermissions } = kernel.authorization ?? expect.unreachable('Expected authorization')
      const app = createHttpApp({
        version: '1.0.0', readiness: { postgres: () => true, migrations: () => true, criticalPlugins: () => true },
        security: { requests: kernel.requests, authenticate: createSessionAuthenticator({ sessions, resolvePermissions, tenantSso }) },
        routes: [...createSessionManagementRoutes({ sessions, resolvePermissions, tenantSso }), {
          path: '/api/v1/test-organization', method: 'get', operationId: 'testSsoOrganization', summary: 'Test organization access',
          authentication: 'required', responses: { 200: { description: 'Organization access' } },
          handler: () => Response.json({ tenantId: kernel.requests.require().tenantId }),
        }],
      })
      const request = (session: typeof local, path: string, selected?: string) => app.fetch(new Request('https://forms.example.test/api/v1/' + path, {
        method: selected ? 'POST' : 'GET',
        headers: { cookie: sessionCookies(session).map(value => value.split(';', 1)[0]).join('; '),
          ...(selected && { 'x-wf-csrf': session.csrfToken, 'content-type': 'application/json' }) },
        ...(selected && { body: JSON.stringify({ tenantId: selected }) }),
      }))
      const policy = { ...defaultTenantSecurityPolicy(12), enforceSso: true }
      await database.withTenant(tenantId, tx => writeTenantSecurityPolicy(tx, { tenantId, actorId: user }, '1', policy, 12))
      expect((await request(local, 'test-organization')).status).toBe(200)
      await pool.query('UPDATE core.tenant_domains SET verified_at = statement_timestamp() WHERE tenant_id = $1 AND id = $2', [tenantId, domain])

      const denied = await request(local, 'test-organization')
      expect(denied.status).toBe(403)
      expect(await denied.json()).toMatchObject({ code: 'auth.tenant_sso_required' })
      expect((await request(general, 'session/switch-tenant', tenantId)).status).toBe(403)
      expect((await sessions.verify(general.token))?.tenantId).toBeNull()
      const current = await request(local, 'me')
      expect(current.status).toBe(200)
      expect(await current.json()).toMatchObject({ memberships: expect.arrayContaining([expect.objectContaining({ tenantId })]), activeTenantId: null })
      expect((await request(outside, 'test-organization')).status).toBe(200)
      expect((await request(local, 'session/switch-tenant', alternative)).status).toBe(204)
      expect(await (await request(local, 'test-organization')).json()).toEqual({ tenantId: alternative })
    } finally { await kernel.stop() }
  })
})

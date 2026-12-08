import { createIdentitySessions, createWrongformKernel, defaultTenantSecurityPolicy, newId, readTenantSecurityPolicy, runCoreMigrations, writeTenantSecurityPolicy } from '@wrongform/kernel'
import { createHttpApp, createSessionAuthenticator, createSessionManagementRoutes, createTenantSessionPolicy, createTenantSessionSettingsRoutes, sessionCookies } from '@wrongform/server'
import { expect, test } from 'vitest'
import { seedRealtimeForm } from './draft-realtime-test-fixture.js'
import { withTestDatabase } from './test-database.js'

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')('requires an allowed factor only for roles covered in the selected organization', async () => {
  await withTestDatabase(async ({ pool }) => {
    await runCoreMigrations(pool)
    const masterKey = Buffer.alloc(32, 54)
    const { database, tenantId } = await seedRealtimeForm(pool, masterKey)
    const kernel = await createWrongformKernel({ directory: process.cwd(), database, plugins: [], hookLogger: { warn() {}, error() {} } })
    try {
      const [editor] = await pool.query("SELECT id FROM core.users WHERE email = 'editor@example.test'")
      const user = typeof editor?.id === 'string' ? editor.id : expect.unreachable('Expected an editor')
      const alternative = newId('tnt')
      const alternateRole = newId('rol')
      await pool.query("INSERT INTO core.tenants (id,slug,name,status,plan_id) VALUES ($1,'alternate','Alternate','active','realtime-test')", [alternative])
      await pool.query("INSERT INTO core.roles (id,tenant_id,key,name,permissions) VALUES ($1,$2,'editor','Editor',ARRAY['forms:read'])", [alternateRole, alternative])
      await pool.query("INSERT INTO core.memberships (id,tenant_id,user_id,role_id,status) VALUES ($1,$2,$3,$4,'active')", [newId('mem'), alternative, user, alternateRole])
      const sessions = createIdentitySessions(database, { masterKey })
      const issue = () => sessions.issue(user, { mfaSatisfied: false, method: 'password' })
      const [local, general, totp, recovery, previous, passkey] = await Promise.all([
        issue(), issue(), issue(), issue(), issue(),
        database.withPlatform('identity', tx => sessions.issueAfterPasskey(tx, user, {})),
      ])
      for (const session of [local, totp, recovery, previous, passkey]) await sessions.switchTenant(session, tenantId)
      for (const [session, method] of [[totp, 'totp'], [recovery, 'recovery-code'], [previous, null]] as const) {
        await pool.query('UPDATE core.sessions SET mfa_verified_at = statement_timestamp(), mfa_method = $2 WHERE id = $1', [session.id, method])
      }
      const tenantSso = createTenantSessionPolicy(database)
      const { resolvePermissions } = kernel.authorization ?? expect.unreachable('Expected authorization')
      const app = createHttpApp({
        version: '1.0.0', readiness: { postgres: () => true, migrations: () => true, criticalPlugins: () => true },
        security: { requests: kernel.requests, authenticate: createSessionAuthenticator({ sessions, resolvePermissions, tenantSso }) },
        routes: [...createSessionManagementRoutes({ sessions, resolvePermissions, tenantSso }), ...createTenantSessionSettingsRoutes(kernel, 12), {
          path: '/api/v1/test-organization', method: 'get', operationId: 'testFactorOrganization', summary: 'Test organization access',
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
      const write = (value: Parameters<typeof writeTenantSecurityPolicy>[3], revision: string) =>
        database.withTenant(tenantId, tx => writeTenantSecurityPolicy(tx, { tenantId, actorId: user }, revision, value, 12))
      const policy = { ...defaultTenantSecurityPolicy(12), mfa: { requiredForRoles: ['editor'] }, allowedMfaMethods: ['totp'] as ['totp'] }
      expect((await request(local, 'test-organization')).status).toBe(200)
      const saved = await write(policy, '1')
      const denied = await request(local, 'test-organization')
      expect(denied.status).toBe(403)
      expect(await denied.json()).toMatchObject({ code: 'auth.tenant_mfa_required' })
      for (const session of [recovery, previous, passkey]) expect((await request(session, 'test-organization')).status).toBe(403)
      expect((await request(totp, 'test-organization')).status).toBe(200)
      expect((await request(general, 'session/switch-tenant', tenantId)).status).toBe(403)
      expect((await sessions.verify(general.token))?.tenantId).toBeNull()
      const current = await request(local, 'me')
      expect(current.status).toBe(200)
      expect(await current.json()).toMatchObject({ memberships: expect.arrayContaining([expect.objectContaining({ tenantId })]), activeTenantId: null })
      expect((await request(local, 'session/switch-tenant', alternative)).status).toBe(204)
      expect(await (await request(local, 'test-organization')).json()).toEqual({ tenantId: alternative })

      const next = await write({ ...policy, mfa: 'required', allowedMfaMethods: ['passkey'] }, saved.revision)
      expect((await request(totp, 'test-organization')).status).toBe(403)
      expect((await request(passkey, 'test-organization')).status).toBe(200)
      const allowed = await write({ ...policy, mfa: { requiredForRoles: ['owner'] } }, next.revision)
      expect((await request(general, 'session/switch-tenant', tenantId)).status).toBe(204)
      expect((await request(general, 'test-organization')).status).toBe(200)

      await write({ ...defaultTenantSecurityPolicy(12), sessionTtlHours: 1 }, allowed.revision)
      await pool.query("UPDATE core.sessions SET created_at = statement_timestamp() - INTERVAL '2 hours' WHERE id = $1", [general.id])
      const expired = await request(general, 'test-organization')
      expect(expired.status).toBe(403)
      expect(await expired.json()).toMatchObject({ code: 'auth.tenant_session_expired' })
      expect(await (await request(general, 'me')).json()).toMatchObject({ activeTenantId: null,
        memberships: expect.arrayContaining([expect.objectContaining({ tenantId })]) })
      expect((await request(general, 'session/switch-tenant', tenantId)).status).toBe(403)
      expect((await request(general, 'session/switch-tenant', alternative)).status).toBe(204)
      expect(await (await request(general, 'test-organization')).json()).toEqual({ tenantId: alternative })
      const renewed = await issue()
      expect((await request(renewed, 'session/switch-tenant', tenantId)).status).toBe(204)
      expect(await (await request(renewed, 'test-organization')).json()).toEqual({ tenantId })
      expect((await request(renewed, 'tenant/session-policy')).status).toBe(403)
      expect((await request(renewed, 'tenant/session-policy/idle')).status).toBe(403)
      await pool.query("UPDATE core.roles SET permissions = array_append(permissions, 'tenant:manage') WHERE tenant_id = $1 AND key = 'editor'", [tenantId])
      const currentPolicy = await request(renewed, 'tenant/session-policy')
      expect(await currentPolicy.json()).toEqual({ hours: 1, installationHours: 12 })
      const etag = currentPolicy.headers.get('etag') ?? expect.unreachable('Expected current organization revision')
      const save = (hours: number | null) => app.fetch(new Request('https://forms.example.test/api/v1/tenant/session-policy', {
        method: 'PUT', headers: { cookie: sessionCookies(renewed).map(value => value.split(';', 1)[0]).join('; '),
          'x-wf-csrf': renewed.csrfToken, 'content-type': 'application/json', 'if-match': etag }, body: JSON.stringify({ hours }),
      }))
      expect((await save(13)).status).toBe(422)
      const inherited = await save(null)
      expect(await inherited.json()).toEqual({ hours: null, installationHours: 12 })
      expect(inherited.headers.get('etag')).not.toBe(etag)
      expect((await save(2)).status).toBe(409)
      const afterInstallationChange = await database.withTenant(tenantId, tx => readTenantSecurityPolicy(tx, tenantId, 24))
      expect(afterInstallationChange?.policy).toMatchObject({ sessionTtlHours: 24, sessionTtlInherited: true, mfa: 'optional' })
      const idleSettings = 'tenant/session-policy/idle'
      const beforeIdle = await request(renewed, idleSettings)
      expect(await beforeIdle.json()).toEqual({ minutes: null })
      const idleTag = beforeIdle.headers.get('etag') ?? expect.unreachable('Expected current inactivity revision')
      const saveIdle = (minutes: number | null, revision: string) => app.fetch(new Request('https://forms.example.test/api/v1/' + idleSettings, {
        method: 'PUT', headers: { cookie: sessionCookies(renewed).map(value => value.split(';', 1)[0]).join('; '),
          'x-wf-csrf': renewed.csrfToken, 'content-type': 'application/json', 'if-match': revision }, body: JSON.stringify({ minutes }),
      }))
      expect((await saveIdle(525_601, idleTag)).status).toBe(422)
      const idleSaved = await saveIdle(45, idleTag)
      expect(await idleSaved.json()).toEqual({ minutes: 45 })
      expect((await saveIdle(null, idleTag)).status).toBe(409)
      const idleRevision = idleSaved.headers.get('etag') ?? expect.unreachable('Expected updated inactivity revision')
      expect(await (await saveIdle(null, idleRevision)).json()).toEqual({ minutes: null })
      expect(await (await request(renewed, 'tenant/session-policy')).json()).toEqual({ hours: null, installationHours: 12 })

      await pool.query(`
        UPDATE core.tenants SET security_policy = $3::jsonb WHERE id IN ($1, $2)
      `, [tenantId, alternative, { ...defaultTenantSecurityPolicy(12), idleTimeoutMinutes: 1 }])
      const idle = await issue()
      expect((await request(idle, 'session/switch-tenant', tenantId)).status).toBe(204)
      const [old] = await pool.query(`
        UPDATE core.tenant_session_activity SET last_active_at = statement_timestamp() - INTERVAL '2 minutes'
        WHERE tenant_id = $1 AND session_id = $2 RETURNING last_active_at
      `, [tenantId, idle.id])
      expect(old?.last_active_at).toBeInstanceOf(Date)
      expect((await request(idle, 'session/switch-tenant', alternative)).status).toBe(204)
      expect((await request(idle, 'test-organization')).status).toBe(200)
      const retried = await Promise.all([
        request(idle, 'session/switch-tenant', tenantId), request(idle, 'session/switch-tenant', tenantId),
      ])
      for (const denied of retried) {
        expect(denied.status).toBe(403)
        expect(await denied.json()).toMatchObject({ code: 'auth.tenant_session_expired' })
      }
      expect(await pool.query('SELECT last_active_at FROM core.tenant_session_activity WHERE tenant_id = $1 AND session_id = $2',
        [tenantId, idle.id])).toEqual([old])
      expect((await request(idle, 'test-organization')).status).toBe(200)

      const untouched = await issue()
      await pool.query("UPDATE core.sessions SET created_at = statement_timestamp() - INTERVAL '2 minutes' WHERE id = $1", [untouched.id])
      expect((await request(untouched, 'session/switch-tenant', tenantId)).status).toBe(403)
      expect(await pool.query('SELECT tenant_id FROM core.tenant_session_activity WHERE session_id = $1', [untouched.id])).toEqual([])


    } finally { await kernel.stop() }
  })
})

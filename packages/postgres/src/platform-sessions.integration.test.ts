import { createIdentitySessions, createWrongformKernel, newId, runCoreMigrations } from '@wrongform/kernel'
import { createHttpApp, createPlatformAuthenticator, createPlatformSessionRoute, sessionCookies } from '@wrongform/server'
import { expect, test } from 'vitest'
import { identityDatabase } from './identity-test-fixture.js'
import { withTestDatabase } from './test-database.js'

type Session = Parameters<typeof sessionCookies>[0]

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')('lets a platform administrator end sessions of one account or every account', async () => {
  await withTestDatabase(async ({ pool }) => {
    await runCoreMigrations(pool)
    const database = identityDatabase(pool)
    const kernel = await createWrongformKernel({ directory: process.cwd(), database, plugins: [], hookLogger: { warn() {}, error() {} } })
    try {
      const sessions = createIdentitySessions(database, { masterKey: Buffer.alloc(32, 88) })
      await pool.query("INSERT INTO core.plans (id,name,limits) VALUES ('sessions','Sessions','{}')")
      async function account(email: string, platform = false) {
        const id = newId('usr')
        await pool.query("INSERT INTO core.users (id,email,name,is_platform_admin) VALUES ($1,$2,'Account',$3)", [id, email, platform])
        return id
      }
      const admin = await account('admin@example.test', true)
      const secondAdmin = await account('second-admin@example.test', true)
      const member = await account('Member@example.test')
      const other = await account('other@example.test')
      const tenants = [newId('tnt'), newId('tnt')] as const
      for (const [index, tenantId] of tenants.entries()) {
        const role = newId('rol')
        await pool.query("INSERT INTO core.tenants (id,slug,name,plan_id,status) VALUES ($1,$2,$2,'sessions','active')", [tenantId, 'sessions-' + String(index)])
        await pool.query("INSERT INTO core.roles (id,tenant_id,key,name,permissions,is_system) VALUES ($1,$2,'viewer','Viewer',ARRAY['forms:read'],true)", [role, tenantId])
        await pool.query("INSERT INTO core.memberships (id,tenant_id,user_id,role_id,status) VALUES ($1,$2,$3,$4,'active')", [newId('mem'), tenantId, member, role])
      }
      const issue = (userId: string, mfaSatisfied = true) => sessions.issue(userId, { mfaSatisfied, method: 'password' })
      const current = await issue(admin)
      const app = createHttpApp({
        version: '1.0.0', readiness: { postgres: () => true, migrations: () => true, criticalPlugins: () => true },
        security: { requests: kernel.requests, authenticatePlatform: createPlatformAuthenticator({ sessions }) },
        routes: [createPlatformSessionRoute(sessions)],
      })
      const revoke = (body: object, session: Session = current) => app.fetch(new Request('https://forms.example.test/api/platform/v1/sessions/revoke', {
        method: 'POST', body: JSON.stringify(body), headers: {
          'content-type': 'application/json', 'x-wf-csrf': session.csrfToken,
          cookie: sessionCookies(session).map(value => value.split(';', 1)[0]).join('; '),
        },
      }))
      const open = async (session: Session) => await sessions.verify(session.token) !== null
      const user = { scope: 'user', email: 'member@EXAMPLE.test' }

      const [first, second, unrelated] = [await issue(member), await issue(member), await issue(other)]
      await sessions.switchTenant(first, tenants[0])
      await sessions.switchTenant(second, tenants[1])

      // Direct calls repeat the administrator check that the HTTP gate makes.
      await expect(sessions.revokeInstallationSessions(unrelated, { scope: 'all' })).rejects.toMatchObject({ code: 'auth.forbidden' })
      const pending = await issue(admin, false)
      await expect(sessions.revokeInstallationSessions(pending, { scope: 'all' })).rejects.toMatchObject({ code: 'auth.forbidden' })
      for (const body of [{}, { scope: 'user' }, { scope: 'all', email: 'member@example.test' }]) expect((await revoke(body)).status).toBe(422)
      const missing = await revoke({ scope: 'user', email: 'nobody@example.test' })
      expect(missing.status).toBe(404)
      expect(await missing.json()).toMatchObject({ code: 'account.not_found' })

      const stale = await issue(admin)
      await pool.query(`UPDATE core.sessions SET created_at = statement_timestamp() - interval '11 minutes',
        mfa_verified_at = statement_timestamp() - interval '11 minutes' WHERE id = $1`, [stale.id])
      const old = await revoke(user, stale)
      expect(old.status).toBe(403)
      expect(await old.json()).toMatchObject({ code: 'auth.session_reauthentication_required' })

      await pool.query("ALTER TABLE core.audit_log ADD CONSTRAINT fixture_audit CHECK (action <> 'auth.sessions.revoked') NOT VALID")
      expect((await revoke(user)).status).toBe(500)
      expect(await Promise.all([first, second].map(open))).toEqual([true, true])
      await pool.query('ALTER TABLE core.audit_log DROP CONSTRAINT fixture_audit')

      const closed = await revoke(user)
      expect(closed.status).toBe(200)
      expect(closed.headers.get('cache-control')).toBe('no-store')
      expect(await closed.json()).toEqual({ count: 2 })
      expect(await Promise.all([first, second, unrelated, current].map(open))).toEqual([false, false, true, true])
      expect(await (await revoke(user)).json()).toEqual({ count: 0 })

      // The member, the other account, the pending and the stale administrator sessions close. The current one stays.
      const returned = await issue(member)
      expect(await (await revoke({ scope: 'all' })).json()).toEqual({ count: 4 })
      expect(await Promise.all([returned, unrelated, pending, stale, current].map(open))).toEqual([false, false, false, false, true])

      const rival = await issue(secondAdmin)
      const race = await Promise.all([revoke({ scope: 'all' }), revoke({ scope: 'all' }, rival)])
      expect(race.map(response => response.status).sort()).toEqual([200, 401])
      expect((await Promise.all([current, rival].map(open))).filter(Boolean)).toHaveLength(1)

      const entries = await pool.query(`SELECT tenant_id, actor->>'id' AS actor_id, subject_type, subject_id, data FROM core.audit_log
        WHERE action = 'auth.sessions.revoked' ORDER BY seq LIMIT 3`)
      const entry = { tenant_id: null, actor_id: admin, subject_type: 'user' }
      expect(entries).toEqual([
        { ...entry, subject_id: member, data: { reason: 'platform-admin', count: 2 } },
        { ...entry, subject_id: member, data: { reason: 'platform-admin', count: 0 } },
        { ...entry, subject_id: null, data: { reason: 'platform-admin', count: 4 } },
      ])
    } finally { await kernel.stop() }
  })
})

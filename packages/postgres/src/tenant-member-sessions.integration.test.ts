import { createIdentitySessions, createWrongformKernel, newId, runCoreMigrations, systemRolePermissions } from '@wrongform/kernel'
import { createHttpApp, createSessionAuthenticator, createTenantMemberSessionRoutes, sessionCookies } from '@wrongform/server'
import { expect, test } from 'vitest'
import { seedRealtimeForm } from './draft-realtime-test-fixture.js'
import { withTestDatabase } from './test-database.js'

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')('allows only the organization owner to close another member session scoped to that organization', async () => {
  await withTestDatabase(async ({ pool }) => {
    await runCoreMigrations(pool)
    const masterKey = Buffer.alloc(32, 54)
    const { database, tenantId, cookie, csrfToken, roleId } = await seedRealtimeForm(pool, masterKey)
    const kernel = await createWrongformKernel({ directory: process.cwd(), database, plugins: [], hookLogger: { warn() {}, error() {} } })
    try {
      const account = newId('usr')
      const ownerRole = newId('rol')
      const member = newId('mem')
      const otherTenant = newId('tnt')
      const secondRole = newId('rol')
      await pool.query("INSERT INTO core.users (id,email,name) VALUES ($1,'member@example.test','Test member')", [account])
      await pool.query("INSERT INTO core.tenants (id,slug,name,status,plan_id) VALUES ($1,'another','Another','active','realtime-test')", [otherTenant])
      await pool.query(`
        INSERT INTO core.roles (id,tenant_id,key,name,permissions,is_system) VALUES
          ($1,$2,'owner','Owner',$3,true), ($4,$5,'viewer','Viewer',ARRAY['forms:read'],true)
      `, [ownerRole, tenantId, systemRolePermissions.owner, secondRole, otherTenant])
      await pool.query(`
        INSERT INTO core.memberships (id,tenant_id,user_id,role_id,status) VALUES
          ($1,$3,$5,$6,'active'), ($2,$4,$5,$7,'active')
      `, [member, newId('mem'), tenantId, otherTenant, account, roleId, secondRole])
      const [manager] = await pool.query("SELECT user_id, id FROM core.memberships WHERE tenant_id = $1 AND user_id <> $2", [tenantId, account])
      const managerMember = typeof manager?.id === 'string' ? manager.id : expect.unreachable('Expected the manager membership')
      const sessions = createIdentitySessions(database, { masterKey })
      const issue = () => sessions.issue(account, { mfaSatisfied: false, method: 'password' })
      const [general, local, other, pastDeadline] = await Promise.all([issue(), issue(), issue(), issue()])
      await sessions.switchTenant(local, tenantId)
      await sessions.switchTenant(other, otherTenant)
      await sessions.switchTenant(pastDeadline, tenantId)
      await pool.query("UPDATE core.sessions SET created_at = statement_timestamp() - INTERVAL '169 hours' WHERE id = $1", [pastDeadline.id])
      const { resolvePermissions } = kernel.authorization ?? expect.unreachable('Expected authorization')
      const app = createHttpApp({
        version: '1.0.0', readiness: { postgres: () => true, migrations: () => true, criticalPlugins: () => true },
        security: { requests: kernel.requests, authenticate: createSessionAuthenticator({ sessions, resolvePermissions }) },
        routes: createTenantMemberSessionRoutes({ database, kernel }),
      })
      const url = 'https://forms.example.test/api/v1/members/'
      const get = (memberId: string = member, authCookie = cookie) => app.fetch(new Request(url + memberId + '/sessions', { headers: { cookie: authCookie } }))
      const close = (id: string, csrf = csrfToken) => app.fetch(new Request(url + member + '/sessions/' + id, {
        method: 'DELETE', headers: { cookie, 'x-wf-csrf': csrf },
      }))
      const closeMember = (memberId: string = member, csrf = csrfToken) => app.fetch(new Request(url + memberId + '/sessions', {
        method: 'DELETE', headers: { cookie, 'x-wf-csrf': csrf },
      }))
      const closeOrganization = () => app.fetch(new Request('https://forms.example.test/api/v1/tenant/sessions', {
        method: 'DELETE', headers: { cookie, 'x-wf-csrf': csrfToken },
      }))
      expect((await get()).status).toBe(403)
      expect((await closeMember()).status).toBe(403)
      expect((await closeOrganization()).status).toBe(403)
      await pool.query('UPDATE core.memberships SET role_id = $3 WHERE tenant_id = $1 AND id = $2', [tenantId, managerMember, ownerRole])
      const listed = await get()
      expect(listed.status, await listed.clone().text()).toBe(200)
      expect(await listed.json()).toMatchObject({ items: [{ id: local.id, method: 'password', createdAt: expect.any(String), expiresAt: expect.any(String) }], nextCursor: null })
      expect((await get(managerMember)).status).toBe(404)
      expect((await close(general.id)).status).toBe(404)
      expect((await close(other.id)).status).toBe(404)
      expect((await close(pastDeadline.id)).status).toBe(404)
      expect((await close(local.id, 'invalid')).status).toBe(403)
      expect((await close(local.id)).status).toBe(204)
      expect((await close(local.id)).status).toBe(204)
      expect(await sessions.verify(local.token)).toBeNull()
      expect(await sessions.verify(general.token)).not.toBeNull()
      expect((await sessions.verify(other.token))?.tenantId).toBe(otherTenant)
      const localCookies = sessionCookies(local).map(value => value.split(';', 1)[0]).join('; ')
      expect((await get(member, localCookies)).status).toBe(401)
      expect(await (await get()).json()).toEqual({ items: [], nextCursor: null })
      const logs = await pool.query("SELECT subject_id, data FROM core.audit_log WHERE tenant_id = $1 AND action = 'auth.session.revoked' AND subject_id = $2",
        [tenantId, local.id])
      expect(logs).toEqual([{ subject_id: local.id, data: { reason: 'tenant_owner' } }])

      const secondAccount = newId('usr')
      await pool.query("INSERT INTO core.users (id,email,name) VALUES ($1,'other-member@example.test','Other member')", [secondAccount])
      await pool.query(`
        INSERT INTO core.memberships (id,tenant_id,user_id,role_id,status) VALUES ($1,$2,$3,$4,'active')
      `, [newId('mem'), tenantId, secondAccount, roleId])
      const secondAccountSession = await sessions.issue(secondAccount, { mfaSatisfied: false, method: 'password' })
      const [first, second, third] = await Promise.all([issue(), issue(), issue()])
      for (const active of [first, second, third, secondAccountSession]) await sessions.switchTenant(active, tenantId)
      expect((await closeMember(managerMember)).status).toBe(404)
      expect((await closeMember(member, 'invalid')).status).toBe(403)
      expect((await closeMember()).status).toBe(204)
      expect((await closeMember()).status).toBe(204)
      for (const closed of [first, second, third]) expect(await sessions.verify(closed.token)).toBeNull()
      expect(await sessions.verify(secondAccountSession.token)).not.toBeNull()
      const memberSession = await issue()
      await sessions.switchTenant(memberSession, tenantId)
      await pool.query("ALTER TABLE core.audit_log ADD CONSTRAINT fixture_member_session_audit CHECK (action <> 'auth.sessions.revoked') NOT VALID")
      expect((await closeOrganization()).status).toBe(500)
      expect(await sessions.verify(memberSession.token)).not.toBeNull()
      expect(await sessions.verify(secondAccountSession.token)).not.toBeNull()
      await pool.query('ALTER TABLE core.audit_log DROP CONSTRAINT fixture_member_session_audit')
      const ending = await Promise.all([closeOrganization(), closeOrganization()])
      expect(ending.map(response => response.status)).toEqual([204, 204])
      for (const closed of [memberSession, secondAccountSession]) expect(await sessions.verify(closed.token)).toBeNull()
      expect((await get()).status).toBe(200)
      expect(await sessions.verify(general.token)).not.toBeNull()
      expect((await sessions.verify(other.token))?.tenantId).toBe(otherTenant)
      expect(await pool.query('SELECT revoked_at FROM core.sessions WHERE id = $1', [pastDeadline.id])).toEqual([{ revoked_at: null }])
      expect(await pool.query(`
        SELECT subject_type, subject_id, data FROM core.audit_log
        WHERE tenant_id = $1 AND action = 'auth.sessions.revoked' ORDER BY seq
      `, [tenantId])).toEqual([
        { subject_type: 'membership', subject_id: member, data: { reason: 'tenant_owner', count: 3 } },
        { subject_type: 'tenant', subject_id: tenantId, data: { reason: 'tenant_owner', count: 2 } },
      ])
    } finally { await kernel.stop() }
  })
})

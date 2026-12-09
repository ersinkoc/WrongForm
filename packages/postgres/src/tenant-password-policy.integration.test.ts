import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createIdentitySessions, createPasswordVerifier, createWrongformKernel, defaultTenantSecurityPolicy, hashPassword, newId, runCoreMigrations } from '@wrongform/kernel'
import { createHttpApp, createSessionAuthenticator, createTenantPasswordPolicyRoutes, sessionCookies } from '@wrongform/server'
import { expect, test } from 'vitest'
import { seedRealtimeForm } from './draft-realtime-test-fixture.js'
import { withTestDatabase } from './test-database.js'

const publicUrl = 'https://forms.example.test'
const url = publicUrl + '/api/v1/tenant/password-policy'

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')('controls the new password minimum with organization permissions and revisions', async () => {
  await withTestDatabase(async ({ pool }) => {
    await runCoreMigrations(pool)
    const masterKey = Buffer.alloc(32, 54)
    const { database, tenantId, roleId, cookie, csrfToken } = await seedRealtimeForm(pool, masterKey)
    const directory = await mkdtemp(join(tmpdir(), 'wf-password-policy-'))
    try {
      const kernel = await createWrongformKernel({ directory, database, plugins: [], hookLogger: { warn() {}, error() {} } })
      try {
        const sessions = createIdentitySessions(database, { masterKey })
        const { resolvePermissions } = kernel.authorization ?? expect.unreachable('Expected authorization')
        const app = createHttpApp({
          version: '1.0.0', readiness: { postgres: () => true, migrations: () => true, criticalPlugins: () => true },
          security: { requests: kernel.requests, authenticate: createSessionAuthenticator({ sessions, resolvePermissions }) },
          routes: createTenantPasswordPolicyRoutes(kernel, 12),
        })
        const read = (identity = cookie, address = '192.0.2.19') => app.fetch(new Request(url, { headers: { cookie: identity } }), address)
        const write = (value: object, version: string) => app.fetch(new Request(url, {
          method: 'PUT', headers: { cookie, 'if-match': version, 'x-wf-csrf': csrfToken, 'content-type': 'application/json' },
          body: JSON.stringify(value),
        }), '192.0.2.19')
        const revision = (result: Response) => result.headers.get('etag') ?? expect.unreachable('Expected a policy revision')
        expect((await read()).status).toBe(403)
        await pool.query("UPDATE core.roles SET permissions = array_append(permissions, 'tenant:manage') WHERE tenant_id = $1 AND id = $2", [tenantId, roleId])
        const email = 'editor@example.test'
        const existingPassword = 'Fixture existing password'
        const [account] = await pool.query('UPDATE core.users SET password_hash = $2 WHERE email = $1 RETURNING id',
          [email, await hashPassword(existingPassword)])
        const userId = typeof account?.id === 'string' ? account.id : expect.unreachable('Expected a local account')
        const session = await sessions.issue(userId, { mfaSatisfied: false, method: 'password' })
        const other = newId('tnt')
        const otherRole = newId('rol')
        await pool.query(`INSERT INTO core.tenants (id, slug, name, status, plan_id)
          SELECT $2, 'password-other', 'Other', 'active', plan_id FROM core.tenants WHERE id = $1`, [tenantId, other])
        await pool.query(`INSERT INTO core.roles (id, tenant_id, key, name, permissions)
          VALUES ($1,$2,'test','Other manager',ARRAY['tenant:manage'])`, [otherRole, other])
        await pool.query(`INSERT INTO core.memberships (id,tenant_id,user_id,role_id,status) VALUES ($1,$2,$3,$4,'active')`,
          [newId('mem'), other, userId, otherRole])
        await sessions.switchTenant(session, other)
        const otherCookie = sessionCookies(session).map(value => value.split(';', 1)[0]).join('; ')
        const otherRevision = revision(await read(otherCookie))
        const policy = { ...defaultTenantSecurityPolicy(12), ipAllowlist: ['192.0.2.0/24'], idleTimeoutMinutes: 30 }
        await pool.query('UPDATE core.tenants SET security_policy = $2 WHERE id = $1', [tenantId, policy])
        expect((await read(cookie, '198.51.100.10')).status).toBe(403)
        const initial = await read()
        const tag = revision(initial)
        expect(await initial.json()).toEqual({ minLength: 8 })
        expect((await write({ minLength: 7 }, tag)).status).toBe(422)
        expect((await write({ minLength: 1_025 }, tag)).status).toBe(422)
        expect((await write({ minLength: 30 }, otherRevision)).status).toBe(409)
        const saved = await write({ minLength: 30 }, tag)
        expect(saved.status, await saved.clone().text()).toBe(200)
        expect(await saved.json()).toEqual({ minLength: 30 })
        expect(revision(saved)).not.toBe(tag)
        expect((await write({ minLength: 16 }, tag)).status).toBe(409)
        expect(await (await read(otherCookie)).json()).toEqual({ minLength: 8 })
        expect(await sessions.passwordStatus(session.token)).toEqual({ available: true, minLength: 30 })
        await expect(sessions.changePassword(session, { currentPassword: existingPassword, newPassword: 'Fixture too short' }))
          .rejects.toMatchObject({ code: 'validation.password_too_short' })
        expect(await createPasswordVerifier(database).verify({ email, password: existingPassword })).toBe(userId)
        expect(await sessions.verify(session.token)).toMatchObject({ id: session.id })
        const [stored] = await pool.query('SELECT security_policy FROM core.tenants WHERE id = $1', [tenantId])
        expect(stored?.security_policy).toEqual({ ...policy, passwordPolicy: { minLength: 30, disallowBreached: false } })
        const legacy = { ...policy, passwordPolicy: { minLength: 30, disallowBreached: true } }
        await pool.query('UPDATE core.tenants SET security_policy = $2 WHERE id = $1', [tenantId, legacy])
        const legacyPolicy = await read()
        expect(await legacyPolicy.json()).toEqual({ minLength: 30, legacyBreachRequirement: true })
        expect(await sessions.passwordStatus(session.token)).toEqual({ available: false, minLength: 30 })
        const legacyRevision = revision(legacyPolicy)
        expect((await write({ minLength: 32, clearLegacyBreachRequirement: false }, legacyRevision)).status).toBe(422)
        expect((await write({ minLength: 32, clearLegacyBreachRequirement: true }, revision(saved))).status).toBe(409)
        const revised = await write({ minLength: 32 }, legacyRevision)
        expect(await revised.json()).toEqual({ minLength: 32, legacyBreachRequirement: true })
        const cleared = await write({ minLength: 32, clearLegacyBreachRequirement: true }, revision(revised))
        expect(await cleared.json()).toEqual({ minLength: 32 })
        expect(await sessions.passwordStatus(session.token)).toEqual({ available: true, minLength: 32 })
        const replacement = 'A longer local password for the fixture'
        await sessions.changePassword(session, { currentPassword: existingPassword, newPassword: replacement })
        expect(await createPasswordVerifier(database).verify({ email, password: replacement })).toBe(userId)
        expect(await sessions.verify(session.token)).toMatchObject({ id: session.id })
        const [after] = await pool.query('SELECT security_policy FROM core.tenants WHERE id = $1', [tenantId])
        expect(after?.security_policy).toEqual({ ...policy, passwordPolicy: { minLength: 32, disallowBreached: false } })
      } finally { await kernel.stop() }
    } finally { await rm(directory, { recursive: true, force: true }) }
  })
})

import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { v } from '@oxog/vld'
import { createIdentitySessions, createIdentityTotp, createPasswordVerifier, createRateLimiter, createWrongformKernel, defaultTenantSecurityPolicy,
  hashPassword, newId, registerPasskeyCredential, runCoreMigrations, SecretKeyRing, systemRolePermissions } from '@wrongform/kernel'
import { createAccountPasswordRoutes, createHttpApp, createPasskeyManagementRoutes, createSessionManagementRoutes, createTotpRoutes,
  createTotpStatusRoute, sessionCookies } from '@wrongform/server'
import { expect, test } from 'vitest'
import { authenticatorCode, identityDatabase, installAuthPlugins, readIdentityCookies, testAuthenticatorClock, totpInstallation } from './identity-test-fixture.js'
import { withTestDatabase } from './test-database.js'

const roles = ['owner', 'admin', 'editor', 'reviewer', 'viewer'] as const
const rpId = 'wrongform.test'
const origin = 'https://' + rpId
const sessionsPath = '/me/sessions'
const passkeysPath = '/me/passkeys'
const totpPath = '/me/totp'
const passwordPath = '/me/password'
const mePath = '/me'
const page = v.object({ items: v.array(v.object({ id: v.string(), current: v.boolean() })) })
const enrollment = v.object({ secret: v.string() })

function credentials(session: Parameters<typeof sessionCookies>[0]) {
  return { cookie: sessionCookies(session).map(value => value.split(';', 1)[0]).join('; '), csrf: session.csrfToken }
}

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')('keeps personal security operations scoped to the account for every default role',
  { timeout: 60_000 }, async () => {
    const directory = await mkdtemp(join(tmpdir(), 'wrongform-personal-security-roles-'))
    try {
      await installAuthPlugins(directory, [totpInstallation])
      await withTestDatabase(async ({ pool }) => {
        await runCoreMigrations(pool)
        const clock = testAuthenticatorClock(identityDatabase(pool))
        const database = clock.database
        const masterKey = Buffer.alloc(32, 193)
        const secretKeys = new SecretKeyRing(1, [{ version: 1, key: masterKey }])
        const kernel = await createWrongformKernel({ directory, database, plugins: [totpInstallation], secretKeys,
          corePackages: new Map([[totpInstallation.id, totpInstallation.package]]),
          totp: createIdentityTotp(database, { masterKey, secretKeys }), hookLogger: { warn() {}, error() {} } })
        try {
          const sessions = createIdentitySessions(database, { masterKey })
          const passwords = createPasswordVerifier(database)
          const { resolvePermissions } = kernel.authorization ?? expect.unreachable('Expected PostgreSQL authorization')
          const app = createHttpApp({
            version: '1.0.0', readiness: { postgres: () => true, migrations: () => true, criticalPlugins: () => true },
            security: { requests: kernel.requests }, rateLimiter: createRateLimiter(database, { secret: masterKey }),
            routes: [...createSessionManagementRoutes({ sessions, resolvePermissions }), ...createAccountPasswordRoutes(sessions, () => true),
              ...createPasskeyManagementRoutes({ database, kernel, sessions, publicUrl: origin, mfaRequiredForPlatformAdmins: true }),
              ...createTotpRoutes(kernel), createTotpStatusRoute(kernel, sessions)],
          })
          const issue = (userId: string) => sessions.issue(userId, { mfaSatisfied: false, method: 'password' })
          const send = async (proof: ReturnType<typeof credentials>, path: string, method: string, status: number, body?: object, csrf = proof.csrf) => {
            const response = await app.fetch(new Request(origin + '/api/v1' + path, { method,
              headers: { origin, cookie: proof.cookie, 'X-WF-CSRF': csrf, ...(body && { 'Content-Type': 'application/json' }) },
              ...(body && { body: JSON.stringify(body) }),
            }))
            expect(response.status, method + ' ' + path).toBe(status)
            return response
          }
          async function organization(slug: string, minLength: number) {
            const tenantId = newId('tnt')
            const previous = `Synthetic ${slug} password`
            const hash = await hashPassword(previous)
            const policy = { ...defaultTenantSecurityPolicy(12), passwordPolicy: { minLength, disallowBreached: false } }
            await pool.query('INSERT INTO core.plans (id,name,limits) VALUES ($1,$1,$2)', [slug, {}])
            await pool.query(`INSERT INTO core.tenants (id,slug,name,plan_id,status,security_policy)
              VALUES ($1,$2,$2,$2,'active',$3)`, [tenantId, slug, policy])
            const users = []
            for (const role of roles) {
              const id = newId('usr')
              const email = `${role}@${slug}.example.test`
              const roleId = newId('rol')
              await pool.query('INSERT INTO core.users (id,name,email,password_hash) VALUES ($1,$2,$3,$4)', [id, role, email, hash])
              await pool.query('INSERT INTO core.roles (id,tenant_id,key,name,permissions,is_system) VALUES ($1,$2,$3,$3,$4,true)',
                [roleId, tenantId, role, systemRolePermissions[role]])
              await pool.query("INSERT INTO core.memberships (id,tenant_id,user_id,role_id,status) VALUES ($1,$2,$3,$4,'active')",
                [newId('mem'), tenantId, id, roleId])
              const session = await issue(id)
              const peer = await issue(id)
              const label = `${slug} ${role}`
              const key = await database.withPlatform('identity', tx => registerPasskeyCredential(tx, {
                userId: id, rpId, label, credentialId: Buffer.from(label).toString('base64url'), publicKey: new Uint8Array([5, 6, 7]), counter: 1,
              }))
              users.push({ id, email, role, session, peer, key, proof: credentials(session) })
            }
            return { tenantId, previous, minLength, users }
          }

          const north = await organization('north-personal', 12)
          const south = await organization('south-personal', 20)
          for (const [current, foreign] of [[north, south], [south, north]] as const) {
            for (const { id, role, session, peer, key, proof } of current.users) {
              const other = foreign.users.find(user => user.role === role) ?? expect.unreachable('Expected the peer role')
              await send(proof, '/session/switch-tenant', 'POST', 204, { tenantId: current.tenantId })
              await send(proof, '/session/switch-tenant', 'POST', 403, { tenantId: foreign.tenantId })
              expect(await (await send(proof, mePath, 'GET', 200)).json()).toMatchObject({
                user: { id }, activeTenantId: current.tenantId, memberships: [{ tenantId: current.tenantId }],
                permissions: { tenant: [...systemRolePermissions[role]].sort(), workspaces: {} },
              })
              const ownSessions = page.parse(await (await send(proof, sessionsPath, 'GET', 200)).json())
              expect(ownSessions.items).toHaveLength(2)
              expect(ownSessions.items).toEqual(expect.arrayContaining([{ id: session.id, current: true }, { id: peer.id, current: false }]))
              await send(proof, `${sessionsPath}/${other.peer.id}`, 'DELETE', 204)
              expect((await sessions.verify(other.peer.token))?.userId).toBe(other.id)

              const passkeys = await send(proof, passkeysPath, 'GET', 200)
              expect(await passkeys.json()).toMatchObject({ keys: [{ id: key.id, label: key.label }] })
              await send(proof, `${passkeysPath}/${other.key.id}`, 'DELETE', 404)
              expect(await (await send(other.proof, passkeysPath, 'GET', 200)).json()).toMatchObject({ keys: [{ id: other.key.id }] })

              expect(await (await send(proof, passwordPath, 'GET', 200)).json()).toEqual({ available: true, minLength: current.minLength })
              await send(proof, passwordPath, 'POST', 403, {
                currentPassword: current.previous, newPassword: 'Blocked credential update',
              }, other.proof.csrf)
              expect(await (await send(proof, totpPath, 'GET', 200)).json()).toEqual({ enrolled: false, available: true })
            }
          }
          for (const current of [north, south]) {
            for (const { id, email, role, session, peer, key, proof } of current.users) {
              const changed = `Updated credential for ${email}`
              await send(proof, passwordPath, 'POST', 204, { currentPassword: current.previous, newPassword: changed })
              expect(await passwords.verify({ email, password: changed })).toBe(id)
              expect((await sessions.verify(session.token))?.userId).toBe(id)
              await pool.query('UPDATE core.users SET password_hash = NULL WHERE id = $1', [id])
              expect(await (await send(proof, passwordPath, 'GET', 200)).json())
                .toEqual({ available: false, minLength: current.minLength, canCreate: true })
              const first = `First credential for ${email}`
              await send(proof, passwordPath, 'PUT', 403, { newPassword: first }, 'invalid')
              await send(proof, passwordPath, 'PUT', 204, { newPassword: first })
              expect(await passwords.verify({ email, password: first })).toBe(id)
              await send(proof, passwordPath, 'PUT', 409, { newPassword: changed })
              await send(proof, `${passkeysPath}/${key.id}`, 'DELETE', 204)
              expect(await (await send(proof, passkeysPath, 'GET', 200)).json()).toMatchObject({ keys: [] })
              await send(proof, `${sessionsPath}/${peer.id}`, 'DELETE', 204)
              expect(await sessions.verify(peer.token)).toBeNull()

              const logout = await issue(id)
              await send(credentials(logout), '/auth/logout', 'POST', 204)
              expect(await sessions.verify(logout.token)).toBeNull()
              const { secret } = enrollment.parse(await (await send(proof, '/auth/mfa/totp/setup', 'POST', 200)).json())
              const code = authenticatorCode(secret, clock.counter())
              const confirmed = await send(proof, '/auth/mfa/totp/confirm', 'POST', 200, { code })
              const rotated = readIdentityCookies(confirmed)
              expect(await (await send(rotated, totpPath + '?includeRemoval=1', 'GET', 200)).json())
                .toEqual({ enrolled: true, available: true, removable: true })
              const extra = await issue(id)
              clock.advanceStep()
              await send(rotated, totpPath, 'DELETE', 204, { code: authenticatorCode(secret, clock.counter()) })
              await send(rotated, sessionsPath, 'GET', 401)
              expect(await sessions.verify(extra.token)).toBeNull()
              const renewed = await issue(id)
              expect(await (await send(credentials(renewed), totpPath, 'GET', 200)).json()).toEqual({ enrolled: false, available: true })
              const backup = await issue(id)
              await send(credentials(renewed), sessionsPath, 'DELETE', 204)
              expect(await sessions.verify(renewed.token), role).toBeNull()
              expect(await sessions.verify(backup.token), role).toBeNull()
            }
          }
          expect(await pool.query("SELECT action, count(*)::int AS count FROM core.audit_log WHERE action IN ('auth.password.changed','auth.password.created','auth.mfa.removed') GROUP BY action ORDER BY action"))
            .toEqual([{ action: 'auth.mfa.removed', count: 10 }, { action: 'auth.password.changed', count: 10 },
              { action: 'auth.password.created', count: 10 }])
        } finally { await kernel.stop() }
      })
    } finally { await rm(directory, { recursive: true, force: true }) }
  })

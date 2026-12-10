import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createIdentitySessions, createIdentityTotp, createRateLimiter, createWrongformKernel, hashPassword, newId, runCoreMigrations, SecretKeyRing } from '@wrongform/kernel'
import { createHttpApp, createPasswordLoginRoute, createSessionAuthenticator, createTotpRoutes, createTotpStatusRoute, startServer } from '@wrongform/server'
import { expect, test } from 'vitest'
import { authenticatorCode, identityDatabase, installAuthPlugins, passwordInstallation, readIdentityCookies, testAuthenticatorClock, totpInstallation } from './identity-test-fixture.js'
import { withTestDatabase } from './test-database.js'

const databaseTests = process.env.WRONGFORM_DATABASE_TESTS === '1'
const masterKey = new Uint8Array(32).fill(7)
const plugins = [passwordInstallation, totpInstallation] as const
type Cookies = ReturnType<typeof readIdentityCookies>

test.runIf(databaseTests)('enrolls separate TOTP accounts and verifies only the matching pending session', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'wrongform-auth-totp-'))
  try {
    await installAuthPlugins(directory, plugins)
    await withTestDatabase(async ({ pool }) => {
      await runCoreMigrations(pool)
      const email = 'operator@example.test'
      const password = 'Fixture password'
      const userId = newId('usr')
      const personId = newId('usr')
      await pool.query(`INSERT INTO core.users (id, email, name, password_hash, is_platform_admin) VALUES
        ($1, $2, 'Operator', $3, true), ($4, 'person@example.test', 'Person', $3, false)`,
      [userId, email, await hashPassword(password), personId])
      const db = identityDatabase(pool)
      const clock = testAuthenticatorClock(db)
      const secretKeys = new SecretKeyRing(1, [{ version: 1, key: masterKey }])
      const sessions = createIdentitySessions(db, { masterKey })
      const kernel = await createWrongformKernel({
        directory, database: db, plugins, totp: createIdentityTotp(clock.database, { masterKey, secretKeys }),
        corePackages: new Map(plugins.map(plugin => [plugin.id, plugin.package])),
        enabledPluginIds: () => new Set(), hookLogger: { warn() {}, error() {} },
      })
      const app = createHttpApp({
        version: '1.0.0', readiness: { postgres: () => true, migrations: () => true, criticalPlugins: () => true },
        rateLimiter: createRateLimiter(db, { secret: masterKey }),
        security: { requests: kernel.requests, authenticate: createSessionAuthenticator({ sessions, async resolvePermissions() { return null } }) },
        routes: [createPasswordLoginRoute({ kernel, sessions }), ...createTotpRoutes(kernel), createTotpStatusRoute(kernel, sessions), {
          method: 'post', path: '/protected', operationId: 'totpFixture', summary: 'Session fixture', authentication: 'required',
          responses: { 204: { description: 'Authenticated' } }, handler: () => new Response(null, { status: 204 }),
        }],
      })
      const server = await startServer({ mode: 'api', http: { app, hostname: '127.0.0.1', port: 0 }, kernel, async closeInfrastructure() {} })
      try {
        expect(kernel.plugins.status('auth-totp')).toEqual({ state: 'ready' })
        const origin = `http://127.0.0.1:${server.address?.port ?? expect.unreachable('Expected a listening server')}`
        const post = (path: string, data?: object, auth?: Cookies, csrf = auth?.csrf) => fetch(`${origin}${path}`, {
          method: 'POST',
          headers: { ...(data ? { 'content-type': 'application/json' } : {}), ...(auth ? { cookie: auth.cookie } : {}), ...(csrf ? { 'x-wf-csrf': csrf } : {}) },
          ...(data ? { body: JSON.stringify(data) } : {}),
        })
        const setupPath = '/api/v1/auth/mfa/totp/setup'
        const confirmPath = '/api/v1/auth/mfa/totp/confirm'
        const verifyPath = '/api/v1/auth/mfa/verify'
        const status = (auth?: Cookies) => fetch(`${origin}/api/v1/me/totp`, auth ? { headers: { cookie: auth.cookie } } : {})
        async function pending(accountEmail = email) {
          const result = await post('/api/v1/auth/login', { email: accountEmail, password })
          expect(result.status).toBe(200)
          const output: unknown = await result.json()
          expect(output).toMatchObject({ mfaRequired: true, challengeId: expect.stringMatching(/^ses_/) })
          if (typeof output !== 'object' || output === null || !('challengeId' in output) || typeof output.challengeId !== 'string') {
            throw new Error('Missing MFA challenge')
          }
          return { auth: readIdentityCookies(result), challengeId: output.challengeId }
        }
        async function attempt(session: Awaited<ReturnType<typeof pending>>, response: string) {
          return post(verifyPath, { method: 'totp', response, challengeId: session.challengeId }, session.auth)
        }

        const normal = await post('/api/v1/auth/login', { email: 'person@example.test', password })
        expect(await normal.json()).toEqual({ mfaRequired: false })
        expect((await status()).status).toBe(401)
        const normalCookies = readIdentityCookies(normal)
        const initialStatus = await status(normalCookies)
        expect(initialStatus.headers.get('cache-control')).toBe('no-store')
        expect(await initialStatus.json()).toEqual({ enrolled: false, available: true })
        const ownSetup = await post('/api/v1/me/totp', undefined, normalCookies)
        expect(ownSetup.status).toBe(200)
        const ownFactor = await ownSetup.json() as { secret: string }
        const [ownSession] = await pool.query('SELECT id FROM core.sessions WHERE user_id = $1', [personId])
        expect((await post('/protected', undefined, normalCookies)).status).toBe(204)
        expect(await (await status(normalCookies)).json()).toEqual({ enrolled: false, available: true })

        const first = await pending()
        const other = await pending()
        expect((await status(first.auth)).status).toBe(401)
        expect((await post('/api/v1/me/totp', undefined, first.auth)).status).toBe(401)
        expect((await post(setupPath, undefined, first.auth, '')).status).toBe(403)
        const wrongCsrf = { cookie: first.auth.cookie.split(';', 1)[0] + `; __Host-wf_csrf=${other.auth.csrf}`, csrf: other.auth.csrf }
        expect((await post(setupPath, undefined, wrongCsrf)).status).toBe(403)
        const previous = await post(setupPath, undefined, other.auth)
        expect(previous.status).toBe(200)
        const previousFactor = await previous.json() as { secret: string }
        const pendingFactor = () => pool.query(`SELECT data FROM core.auth_identities WHERE user_id = $1 AND provider = 'totp'`, [userId])
        const saved = await pendingFactor()
        expect(saved).toMatchObject([{ data: { state: 'pending', sessionId: other.challengeId } }])
        await pool.query(`ALTER TABLE core.audit_log ADD CONSTRAINT audit_setup_fixture_failure CHECK (action <> 'auth.mfa.enrollment_started') NOT VALID`)
        try {
          const rejected = await post(setupPath, undefined, first.auth)
          expect(rejected.status).toBe(500)
          await rejected.arrayBuffer()
          expect(await pendingFactor()).toEqual(saved)
        } finally { await pool.query('ALTER TABLE core.audit_log DROP CONSTRAINT audit_setup_fixture_failure') }

        const [enrollment, concurrent] = await Promise.all([post(setupPath, undefined, first.auth), post(setupPath, undefined, first.auth)])
        expect(enrollment.status).toBe(200)
        expect(enrollment.headers.get('cache-control')).toBe('no-store')
        const data: unknown = await enrollment.json()
        expect(data).toMatchObject({ uri: expect.stringMatching(/^otpauth:\/\/totp\//), expiresAt: expect.any(String) })
        if (typeof data !== 'object' || data === null || !('secret' in data) || typeof data.secret !== 'string') {
          throw new Error('Missing TOTP seed')
        }
        expect(concurrent.status).toBe(200)
        expect(await concurrent.json()).toEqual(data)
        expect(data.secret).not.toBe(previousFactor.secret)
        const counter = clock.counter()
        const initialCode = authenticatorCode(data.secret, counter)
        expect((await post(confirmPath, { code: initialCode }, other.auth)).status).toBe(401)
        const confirmed = await post(confirmPath, { code: initialCode }, first.auth)
        expect(confirmed.status).toBe(200)
        expect(await pool.query('SELECT mfa_method FROM core.sessions WHERE id = $1', [first.challengeId]))
          .toEqual([{ mfa_method: 'totp' }])
        const recovery: unknown = await confirmed.json()
        expect(recovery).toMatchObject({ recoveryCodes: Array.from({ length: 10 }, () => expect.stringMatching(/^[A-Za-z0-9_-]{22}$/u)) })
        if (typeof recovery !== 'object' || recovery === null || !('recoveryCodes' in recovery) ||
            !Array.isArray(recovery.recoveryCodes) || typeof recovery.recoveryCodes[0] !== 'string') throw new Error('Missing recovery codes')
        const recoveryCode = recovery.recoveryCodes[0]
        const rotated = readIdentityCookies(confirmed)
        expect(rotated.cookie).not.toBe(first.auth.cookie)
        expect((await post('/protected', undefined, first.auth)).status).toBe(401)
        expect((await post(setupPath, undefined, other.auth)).status).toBe(401)
        expect((await post('/protected', undefined, rotated)).status).toBe(204)
        expect(await (await status(rotated)).json()).toEqual({ enrolled: true, available: true })
        expect(await (await status(normalCookies)).json()).toEqual({ enrolled: false, available: true })
        expect((await post(setupPath, undefined, rotated)).status).toBe(409)
        const [before] = await pool.query(`SELECT data FROM core.auth_identities WHERE user_id = $1 AND provider = 'totp'`, [userId])
        expect(before?.data).toMatchObject({ state: 'active', seed: { keyVersion: 1, ciphertext: expect.any(String) }, lastCounter: counter })
        expect(JSON.stringify(before?.data)).not.toContain(data.secret)
        expect(JSON.stringify(before?.data)).not.toContain(recoveryCode)

        const left = await pending()
        const right = await pending()
        expect((await post(verifyPath, { challengeId: right.challengeId, method: 'totp', response: recoveryCode }, left.auth)).status).toBe(401)
        expect((await attempt(left, initialCode)).status).toBe(401)
        clock.advanceStep()
        const nextCode = authenticatorCode(data.secret, clock.counter())
        await pool.query(`ALTER TABLE core.audit_log ADD CONSTRAINT audit_fixture_failure CHECK (action <> 'auth.mfa.verified') NOT VALID`)
        expect((await attempt(left, nextCode)).status).toBe(500)
        expect(await pool.query(`SELECT data FROM core.auth_identities WHERE user_id = $1 AND provider = 'totp'`, [userId])).toEqual([before])
        await pool.query('ALTER TABLE core.audit_log DROP CONSTRAINT audit_fixture_failure')
        const outcomes = await Promise.all([attempt(left, nextCode), attempt(right, nextCode)])
        expect(outcomes.map(reply => reply.status).sort()).toEqual([200, 401])
        const verified = outcomes.find(reply => reply.ok) ?? expect.unreachable('Expected one new session')
        expect(await verified.json()).toEqual({ mfaRequired: false })
        expect((await post('/protected', undefined, readIdentityCookies(verified))).status).toBe(204)

        const recoverySessions = [await pending(), await pending()]
        const recoveryAttempts = await Promise.all(recoverySessions.map(session => attempt(session, recoveryCode)))
        expect(recoveryAttempts.map(reply => reply.status).sort()).toEqual([200, 401])
        const recovered = recoverySessions[recoveryAttempts.findIndex(reply => reply.ok)] ?? expect.unreachable('Expected a recovery session')
        expect(await pool.query('SELECT mfa_method FROM core.sessions WHERE id = $1', [recovered.challengeId]))
          .toEqual([{ mfa_method: 'recovery-code' }])
        const [after] = await pool.query(`SELECT data FROM core.auth_identities WHERE user_id = $1 AND provider = 'totp'`, [userId])
        expect(after?.data).toMatchObject({ lastCounter: clock.counter(), recovery: Array.from({ length: 9 }, () => expect.stringMatching(/^[a-f0-9]{64}$/u)) })

        const limited = await pending()
        for (let index = 0; index < 10; index++) {
          const rejected = await attempt(limited, 'A'.repeat(22))
          expect(rejected.status).toBe(401)
          await rejected.arrayBuffer()
        }
        const blocked = await attempt(limited, 'A'.repeat(22))
        expect(blocked.status).toBe(429)
        expect(blocked.headers.get('ratelimit-limit')).toBe('10')
        expect(await blocked.json()).toMatchObject({ code: 'rate_limited' })
        const audit = await pool.query(`
          SELECT tenant_id, actor, action, subject_type, subject_id, data FROM core.audit_log
          WHERE action LIKE 'auth.mfa.%' OR action = 'auth.sessions.revoked' ORDER BY seq
        `)
        expect(audit.every(record => record.tenant_id === null)).toBe(true)
        expect(audit.filter(record => record.action === 'auth.mfa.enrollment_started')).toEqual([
          { tenant_id: null, actor: { type: 'user', id: personId }, action: 'auth.mfa.enrollment_started',
            subject_type: 'session', subject_id: ownSession?.id, data: { method: 'totp' } },
          { tenant_id: null, actor: { type: 'user', id: userId }, action: 'auth.mfa.enrollment_started',
            subject_type: 'session', subject_id: other.challengeId, data: { method: 'totp' } },
          { tenant_id: null, actor: { type: 'user', id: userId }, action: 'auth.mfa.enrollment_started',
            subject_type: 'session', subject_id: first.challengeId, data: { method: 'totp' } },
        ])
        expect(audit.slice(3, 6)).toMatchObject([
          { actor: { type: 'user', id: userId }, action: 'auth.mfa.failed', subject_id: other.challengeId, data: { stage: 'enrollment' } },
          { actor: { type: 'user', id: userId }, action: 'auth.mfa.enrolled', subject_id: first.challengeId, data: { method: 'totp' } },
          { actor: { type: 'user', id: userId }, action: 'auth.sessions.revoked', subject_id: userId, data: { reason: 'mfa-enrollment', count: 1 } },
        ])
        expect(audit.filter(record => record.action === 'auth.mfa.verified').map(record => record.data)).toEqual([
          { method: 'totp' }, { method: 'recovery-code' },
        ])
        expect(audit.filter(record => record.action === 'auth.mfa.failed')).toHaveLength(14)
        const entries = JSON.stringify(audit)
        for (const secret of [data.secret, ownFactor.secret, previousFactor.secret, recoveryCode, rotated.csrf, rotated.cookie, password, email]) {
          expect(entries).not.toContain(secret)
        }

        const enrolledPerson = await post(confirmPath, { code: authenticatorCode(ownFactor.secret, clock.counter()) }, normalCookies)
        expect(enrolledPerson.status).toBe(200)
        expect(await (await status(readIdentityCookies(enrolledPerson))).json()).toEqual({ enrolled: true, available: true })
        const operatorPending = await pending()
        const personPending = await pending('person@example.test')
        clock.advanceStep()
        const operatorSeed = data.secret
        const codesAt = () => [authenticatorCode(operatorSeed, clock.counter()), authenticatorCode(ownFactor.secret, clock.counter())] as const
        const initialCodes = codesAt()
        if (initialCodes[0] === initialCodes[1]) clock.advanceStep()
        const [operatorCode, personCode] = codesAt()
        expect(operatorCode !== personCode).toBe(true)
        expect((await attempt(operatorPending, personCode)).status).toBe(401)
        expect((await attempt(personPending, operatorCode)).status).toBe(401)
        for (const [waiting, code, id] of [[operatorPending, operatorCode, userId], [personPending, personCode, personId]] as const) {
          expect((await post('/protected', undefined, waiting.auth)).status).toBe(401)
          const accepted = await attempt(waiting, code)
          expect(accepted.status).toBe(200)
          const current = readIdentityCookies(accepted)
          expect(current.cookie).not.toBe(waiting.auth.cookie)
          expect((await post('/protected', undefined, current)).status).toBe(204)
          expect(await pool.query('SELECT user_id, mfa_method FROM core.sessions WHERE id = $1', [waiting.challengeId]))
            .toEqual([{ user_id: id, mfa_method: 'totp' }])
        }
      } finally { await server.stop() }
    })
  } finally { await rm(directory, { recursive: true, force: true }) }
}, 25_000)

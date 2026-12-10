import { scryptSync } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createIdentitySessions, createRateLimiter, createWrongformKernel, hashPassword, newId, runCoreMigrations } from '@wrongform/kernel'
import { createHttpApp, createPasswordLoginRoute, createSessionAuthenticator, startServer } from '@wrongform/server'
import { expect, test } from 'vitest'
import { identityDatabase, installAuthPlugins, passwordInstallation as installation, readIdentityCookies as readCookies } from './identity-test-fixture.js'
import { withTestDatabase } from './test-database.js'

const databaseTests = process.env.WRONGFORM_DATABASE_TESTS === '1'
const masterKey = new Uint8Array(32).fill(7)

test.runIf(databaseTests)('runs the installed password provider, HTTP admission limits and MFA session gating on Postgres', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'wrongform-auth-password-'))
  try {
    await installAuthPlugins(directory, [installation])
    await withTestDatabase(async ({ pool }) => {
      await runCoreMigrations(pool)
      const password = ' Örnek yönetim parolası '
      const stronger = await hashPassword(password)
      const salt = Buffer.alloc(16, 20)
      const key = scryptSync(password, salt, 32, { N: 32_768, r: 8, p: 1, maxmem: 64 * 1024 ** 2 })
      const legacy = 'scrypt$v1$' + salt.toString('base64url') + '$' + key.toString('base64url')
      const person = newId('usr')
      const admin = newId('usr')
      const limitedAccount = newId('usr')
      await pool.query(`
        INSERT INTO core.users (id, name, email, password_hash, status, is_platform_admin) VALUES
          ($1, 'Person', 'Person@EXAMPLE.test', $5, 'active', false),
          ($2, 'Admin', 'admin@example.test', $4, 'active', true),
          ($3, 'Disabled', 'disabled@example.test', $4, 'disabled', false),
          ($6, 'Rate limit fixture', 'quota@example.test', $5, 'active', false)
      `, [person, admin, newId('usr'), legacy, stronger, limitedAccount])
      const db = identityDatabase(pool)
      const kernel = await createWrongformKernel({
        directory, database: db, plugins: [installation], corePackages: new Map([[installation.id, installation.package]]),
        enabledPluginIds: () => new Set(), hookLogger: { warn() {}, error() {} },
      })
      const sessions = createIdentitySessions(db, { masterKey })
      const app = createHttpApp({
        version: '1.0.0', readiness: { postgres: () => true, migrations: () => true, criticalPlugins: () => true },
        rateLimiter: createRateLimiter(db, { secret: masterKey }),
        security: { requests: kernel.requests, authenticate: createSessionAuthenticator({ sessions, async resolvePermissions() { return null } }) },
        routes: [createPasswordLoginRoute({ kernel, sessions }), {
          method: 'post', path: '/protected', operationId: 'passwordFixture', summary: 'Session fixture', authentication: 'required',
          responses: { 200: { description: 'Accepted' } }, handler: () => Response.json({ actor: kernel.requests.require().actor }),
        }],
      })
      const server = await startServer({ mode: 'api', http: { app, hostname: '127.0.0.1', port: 0 }, kernel, async closeInfrastructure() {} })
      try {
        expect(kernel.plugins.status(installation.id)).toEqual({ state: 'ready' })
        const origin = `http://127.0.0.1:${server.address?.port ?? expect.unreachable('Expected a listening server')}`
        let attempts = 0
        const post = (body: string, headers: Readonly<Record<string, string>> = { 'content-type': 'application/json' }) => {
          attempts++
          return fetch(`${origin}/api/v1/auth/login`, { method: 'POST', body, headers })
        }
        const login = (email: string, value = password) => post(JSON.stringify({ email, password: value }))
        const protectedRoute = (auth: ReturnType<typeof readCookies>, csrf = auth.csrf) => fetch(`${origin}/protected`, {
          method: 'POST', headers: { cookie: auth.cookie, 'x-wf-csrf': csrf },
        })

        for (const [email, value] of [['person@example.test', password.trim()], ['disabled@example.test', password], ['missing@example.test', password]] as const) {
          const denied = await login(email, value)
          expect(denied.status).toBe(401)
          expect(await denied.json()).toMatchObject({ code: 'auth.invalid_credentials', detail: 'Invalid email or password' })
          expect(denied.headers.getSetCookie()).toEqual([])
        }
        const signedIn = await login(' Person@Example.TEST ')
        expect(signedIn.status).toBe(200)
        expect(await signedIn.json()).toEqual({ mfaRequired: false })
        const cookies = readCookies(signedIn)
        expect((await protectedRoute(cookies, 'another-session')).status).toBe(403)
        expect(await (await protectedRoute(cookies)).json()).toEqual({ actor: { kind: 'user', id: person } })

        const pending = await login('admin@example.test')
        expect(pending.status).toBe(200)
        expect(await pending.json()).toMatchObject({ mfaRequired: true, challengeId: expect.stringMatching(/^ses_/) })
        expect((await protectedRoute(readCookies(pending))).status).toBe(401)
        expect(await pool.query('SELECT password_hash FROM core.users WHERE id = $1', [admin]))
          .toEqual([{ password_hash: expect.stringMatching(/^scrypt\$v2\$/u) }])
        expect((await post(' '.repeat(16_385))).status).toBe(413)

        for (let count = 0; count < 10; count++) {
          const rejected = await login('quota@example.test', password.trim())
          expect(rejected.status).toBe(401)
          await rejected.arrayBuffer()
        }
        const emailRate = await login(' QUOTA@Example.test ')
        expect(emailRate.status).toBe(429)
        expect(emailRate.headers.get('ratelimit-limit')).toBe('10')
        expect(await emailRate.json()).toMatchObject({ code: 'rate_limited' })
        while (attempts < 50) {
          const bad = await post('{')
          expect(bad.status).toBe(400)
          await bad.arrayBuffer()
        }
        const ipRate = await post(JSON.stringify({ email: 'person@example.test', password }), {
          'content-type': 'application/json', 'x-forwarded-for': '203.0.113.9',
        })
        expect(ipRate.status).toBe(429)
        expect(ipRate.headers.get('ratelimit-limit')).toBe('50')
        expect(ipRate.headers.get('retry-after')).toBeTruthy()
        await ipRate.arrayBuffer()
        const audit = await pool.query(`
          SELECT tenant_id, seq::int, actor, action, subject_type, subject_id, data, ip
          FROM core.audit_log ORDER BY seq
        `)
        expect(audit).toHaveLength(15)
        expect(audit.map(record => record.seq)).toEqual(Array.from({ length: 15 }, (_, index) => index + 1))
        for (const record of audit.filter(record => record.action === 'auth.login.failed')) {
          expect(record).toMatchObject({
            tenant_id: null, actor: { type: 'system', id: null }, subject_type: 'session', subject_id: null,
            data: { method: 'password' }, ip: null,
          })
        }
        expect(audit.filter(record => record.action === 'auth.login.failed')).toHaveLength(13)
        expect(audit.filter(record => record.action === 'auth.login.accepted')).toMatchObject([
          { actor: { type: 'user', id: person }, data: { method: 'password', mfaPending: false } },
          { actor: { type: 'user', id: admin }, data: { method: 'password', mfaPending: true } },
        ])
        expect(JSON.stringify(audit)).not.toContain(password)
        expect(JSON.stringify(audit)).not.toContain('@example.test')

        // Move only synthetic attempts outside the normal rolling window.
        await pool.query(`UPDATE core.rate_limit_buckets SET window_start = window_start - interval '16 minutes'
          WHERE key LIKE 'login:%' OR key LIKE 'login-ip:%'`)
        await expect.poll(async () => {
          const recovered = await login('quota@example.test')
          if (recovered.ok) expect(await (await protectedRoute(readCookies(recovered))).json()).toEqual({ actor: { kind: 'user', id: limitedAccount } })
          await recovered.arrayBuffer()
          return recovered.status
        }, { timeout: 4_000 }).toBe(200)
        expect(await pool.query('SELECT status FROM core.users WHERE id = $1', [limitedAccount])).toEqual([{ status: 'active' }])
      } finally { await server.stop() }
    })
  } finally { await rm(directory, { recursive: true, force: true }) }
}, 25_000)

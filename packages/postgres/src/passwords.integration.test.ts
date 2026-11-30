import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createIdentitySessions, createRateLimiter, createWrongformKernel, hashPassword, newId, runCoreMigrations } from '@wrongform/kernel'
import type { DatabasePool, DatabasePools } from '@wrongform/kernel'
import { createHttpApp, createPasswordLoginRoute, createSessionAuthenticator, startServer } from '@wrongform/server'
import { expect, test } from 'vitest'
import { withTestDatabase } from './test-database.js'

const databaseTests = process.env.WRONGFORM_DATABASE_TESTS === '1'
const masterKey = new Uint8Array(32).fill(7)
const installation = { id: 'auth-password', package: '@wrongform/plugin-auth-password', version: '0.1.0', trust: 'core' } as const

function database(pool: DatabasePool): DatabasePools {
  return {
    async withTenant() { throw new Error('Expected the platform identity or rate limit operation') },
    withPlatform(operation, run) {
      expect(['identity', 'rateLimit']).toContain(operation)
      return pool.transaction(async sql => {
        await sql.query('SET LOCAL ROLE wrongform_platform')
        return run(sql)
      })
    },
    async close() {},
  }
}

async function install(directory: string) {
  await mkdir(join(directory, 'node_modules', '@wrongform'), { recursive: true })
  await symlink(fileURLToPath(new URL('../../../plugins/auth-password/', import.meta.url)),
    join(directory, 'node_modules', installation.package), 'junction')
  await writeFile(join(directory, 'wrongform.plugins.lock.json'), JSON.stringify({ version: 1, plugins: {
    [installation.id]: { package: installation.package, version: installation.version, trust: installation.trust, permissions: ['identity:passwords'] },
  } }))
}

function readCookies(response: Response) {
  const cookies = response.headers.getSetCookie()
  expect(cookies).toHaveLength(2)
  expect(cookies[0]).toMatch(/^wf_session=[A-Za-z0-9_-]+; Path=\/; Secure; HttpOnly; SameSite=Lax$/)
  expect(cookies[1]).toMatch(/^wf_csrf=[A-Za-z0-9_-]+; Path=\/; Secure; SameSite=Lax$/)
  const values = cookies.map(cookie => cookie.split(';', 1)[0])
  return { cookie: values.join('; '), csrf: values[1]?.slice('wf_csrf='.length) ?? '' }
}

test.runIf(databaseTests)('runs the installed password provider, HTTP admission limits and MFA session gating on Postgres', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'wrongform-auth-password-'))
  try {
    await install(directory)
    await withTestDatabase(async ({ pool }) => {
      await runCoreMigrations(pool)
      const password = ' Örnek yönetim parolası '
      const hashed = await hashPassword(password)
      const person = newId('usr')
      const admin = newId('usr')
      await pool.query(`
        INSERT INTO core.users (id, name, email, password_hash, status, is_platform_admin) VALUES
          ($1, 'Person', 'Person@EXAMPLE.test', $4, 'active', false),
          ($2, 'Admin', 'admin@example.test', $4, 'active', true),
          ($3, 'Disabled', 'disabled@example.test', $4, 'disabled', false)
      `, [person, admin, newId('usr'), hashed])
      const db = database(pool)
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
        expect((await post(' '.repeat(16_385))).status).toBe(413)

        for (let count = 0; count < 10; count++) {
          const rejected = await login('quota@example.test')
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
      } finally { await server.stop() }
    })
  } finally { await rm(directory, { recursive: true, force: true }) }
}, 25_000)

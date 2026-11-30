import { createHmac } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createIdentitySessions, createIdentityTotp, createRateLimiter, createWrongformKernel, hashPassword, newId, runCoreMigrations, SecretKeyRing } from '@wrongform/kernel'
import { createHttpApp, createPasswordLoginRoute, createSessionAuthenticator, createTotpRoutes, startServer } from '@wrongform/server'
import { expect, test } from 'vitest'
import { identityDatabase, installAuthPlugins, passwordInstallation, readIdentityCookies, totpInstallation } from './identity-test-fixture.js'
import { withTestDatabase } from './test-database.js'

const databaseTests = process.env.WRONGFORM_DATABASE_TESTS === '1'
const masterKey = new Uint8Array(32).fill(7)
const plugins = [passwordInstallation, totpInstallation] as const
type Cookies = ReturnType<typeof readIdentityCookies>

function authenticatorCode(secret: string, counter: number): string {
  const bits = Array.from(secret, char => 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'.indexOf(char).toString(2).padStart(5, '0')).join('')
  const bytes = bits.match(/.{8}/gu)?.map(byte => Number.parseInt(byte, 2)) ?? []
  const input = Buffer.alloc(8)
  input.writeBigUInt64BE(BigInt(counter))
  const hash = createHmac('sha1', Buffer.from(bytes)).update(input).digest()
  return String((hash.readUInt32BE((hash.at(-1) ?? 0) & 15) & 0x7fffffff) % 1_000_000).padStart(6, '0')
}

test.runIf(databaseTests)('enrolls the installed provider and verifies codes only once across concurrent Postgres sessions', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'wrongform-auth-totp-'))
  try {
    await installAuthPlugins(directory, plugins)
    await withTestDatabase(async ({ pool }) => {
      await runCoreMigrations(pool)
      const email = 'operator@example.test'
      const password = 'Fixture password'
      const userId = newId('usr')
      await pool.query(`INSERT INTO core.users (id, email, name, password_hash, is_platform_admin) VALUES
        ($1, $2, 'Operator', $3, true), ($4, 'person@example.test', 'Person', $3, false)`,
      [userId, email, await hashPassword(password), newId('usr')])
      const db = identityDatabase(pool)
      const secretKeys = new SecretKeyRing(1, [{ version: 1, key: masterKey }])
      const sessions = createIdentitySessions(db, { masterKey })
      const kernel = await createWrongformKernel({
        directory, database: db, plugins, totp: createIdentityTotp(db, { masterKey, secretKeys }),
        corePackages: new Map(plugins.map(plugin => [plugin.id, plugin.package])),
        enabledPluginIds: () => new Set(), hookLogger: { warn() {}, error() {} },
      })
      const app = createHttpApp({
        version: '1.0.0', readiness: { postgres: () => true, migrations: () => true, criticalPlugins: () => true },
        rateLimiter: createRateLimiter(db, { secret: masterKey }),
        security: { requests: kernel.requests, authenticate: createSessionAuthenticator({ sessions, async resolvePermissions() { return null } }) },
        routes: [createPasswordLoginRoute({ kernel, sessions }), ...createTotpRoutes(kernel), {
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
        async function pending() {
          const result = await post('/api/v1/auth/login', { email, password })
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
        const normalCookies = readIdentityCookies(normal)
        const ownSetup = await post('/api/v1/me/totp', undefined, normalCookies)
        expect(ownSetup.status).toBe(200)
        await ownSetup.arrayBuffer()
        expect((await post('/protected', undefined, normalCookies)).status).toBe(204)

        const first = await pending()
        const other = await pending()
        expect((await post('/api/v1/me/totp', undefined, first.auth)).status).toBe(401)
        expect((await post(setupPath, undefined, first.auth, '')).status).toBe(403)
        const wrongCsrf = { cookie: first.auth.cookie.split(';', 1)[0] + `; wf_csrf=${other.auth.csrf}`, csrf: other.auth.csrf }
        expect((await post(setupPath, undefined, wrongCsrf)).status).toBe(403)
        const enrollment = await post(setupPath, undefined, first.auth)
        expect(enrollment.status).toBe(200)
        expect(enrollment.headers.get('cache-control')).toBe('no-store')
        const data: unknown = await enrollment.json()
        expect(data).toMatchObject({ uri: expect.stringMatching(/^otpauth:\/\/totp\//), expiresAt: expect.any(String) })
        if (typeof data !== 'object' || data === null || !('secret' in data) || typeof data.secret !== 'string') {
          throw new Error('Missing TOTP seed')
        }
        expect(await (await post(setupPath, undefined, first.auth)).json()).toEqual(data)
        const counter = Math.floor(Date.now() / 30_000)
        const initialCode = authenticatorCode(data.secret, counter)
        expect((await post(confirmPath, { code: initialCode }, other.auth)).status).toBe(401)
        const confirmed = await post(confirmPath, { code: initialCode }, first.auth)
        expect(confirmed.status).toBe(200)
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
        expect((await post(setupPath, undefined, rotated)).status).toBe(409)
        const [before] = await pool.query(`SELECT data FROM core.auth_identities WHERE user_id = $1 AND provider = 'totp'`, [userId])
        expect(before?.data).toMatchObject({ state: 'active', seed: { keyVersion: 1, ciphertext: expect.any(String) }, lastCounter: counter })
        expect(JSON.stringify(before?.data)).not.toContain(data.secret)
        expect(JSON.stringify(before?.data)).not.toContain(recoveryCode)

        const left = await pending()
        const right = await pending()
        expect((await post(verifyPath, { challengeId: right.challengeId, method: 'totp', response: recoveryCode }, left.auth)).status).toBe(401)
        expect((await attempt(left, initialCode)).status).toBe(401)
        const nextCode = authenticatorCode(data.secret, counter + 1)
        const outcomes = await Promise.all([attempt(left, nextCode), attempt(right, nextCode)])
        expect(outcomes.map(reply => reply.status).sort()).toEqual([200, 401])
        const verified = outcomes.find(reply => reply.ok) ?? expect.unreachable('Expected one new session')
        expect(await verified.json()).toEqual({ mfaRequired: false })
        expect((await post('/protected', undefined, readIdentityCookies(verified))).status).toBe(204)

        const recoveryAttempts = await Promise.all([attempt(await pending(), recoveryCode), attempt(await pending(), recoveryCode)])
        expect(recoveryAttempts.map(reply => reply.status).sort()).toEqual([200, 401])
        const [after] = await pool.query(`SELECT data FROM core.auth_identities WHERE user_id = $1 AND provider = 'totp'`, [userId])
        expect(after?.data).toMatchObject({ lastCounter: counter + 1, recovery: Array.from({ length: 9 }, () => expect.stringMatching(/^[a-f0-9]{64}$/u)) })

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
      } finally { await server.stop() }
    })
  } finally { await rm(directory, { recursive: true, force: true }) }
}, 25_000)

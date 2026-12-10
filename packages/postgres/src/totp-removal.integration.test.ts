import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { v } from '@oxog/vld'
import { chromium, expect as browserExpect } from '@playwright/test'
import { hashPassword, newId } from '@wrongform/kernel'
import { startConfiguredServer } from '@wrongform/server'
import { expect, test } from 'vitest'
import { authenticatorCode, identityDatabase, installAuthPlugins, passwordInstallation, readIdentityCookies, testAuthenticatorClock, totpInstallation } from './identity-test-fixture.js'
import { PostgresJobQueue, postgresOutboxSubscriber } from './pg-boss.js'
import { withTestDatabase } from './test-database.js'

const plugins = [passwordInstallation, totpInstallation] as const
const factorPath = '/api/v1/me/totp'
const securityPage = '/admin/account/security'
const password = 'Fixture password for TOTP removal'
type Cookies = ReturnType<typeof readIdentityCookies>

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')('removes optional TOTP from the account screen and atomically revokes every session', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'wrongform-totp-removal-'))
  try {
    await installAuthPlugins(directory, plugins)
    await withTestDatabase(async ({ pool, url }) => {
      const database = identityDatabase(pool, ['migrations', 'outbox', 'jobs', 'tenancy', 'plugins'])
      const clock = testAuthenticatorClock(database)
      const queue = new PostgresJobQueue(url, () => {})
      const server = await startConfiguredServer({
        directory, database: clock.database, installationPool: pool, queue, subscribe: postgresOutboxSubscriber(url), closeInfrastructure: () => queue.close(),
        corePackages: new Map(plugins.map(plugin => [plugin.id, plugin.package])), hookLogger: { warn() {}, error() {} },
        config: { publicUrl: 'http://127.0.0.1', database: { url, platformUrl: url }, masterKey: Buffer.alloc(32, 71).toString('base64'),
          storage: { default: 'local' }, plugins },
        http: { hostname: '127.0.0.1', port: 0,
          adminDirectory: fileURLToPath(new URL('../../../apps/admin/dist/', import.meta.url)),
          browserDirectory: fileURLToPath(new URL('../../../apps/server/dist/browser-assets/', import.meta.url)) },
      })
      try {
        const operator = newId('usr')
        const member = newId('usr')
        await pool.query(`INSERT INTO core.users (id, name, email, password_hash, is_platform_admin, locale) VALUES
          ($1, 'Operator', 'operator@example.test', $3, true, 'en'), ($2, 'Member', 'member@example.test', $3, false, 'en')`,
        [operator, member, await hashPassword(password)])
        const origin = `http://127.0.0.1:${server.address?.port ?? expect.unreachable('Expected a listening server')}`
        const send = (method: 'POST' | 'DELETE', path: string, input?: object, auth?: Cookies, csrf = auth?.csrf) => fetch(origin + path, {
          method, headers: { ...(input && { 'Content-Type': 'application/json' }), ...(auth && { Cookie: auth.cookie }), ...(csrf && { 'X-WF-CSRF': csrf }) },
          ...(input && { body: JSON.stringify(input) }),
        })
        const login = (email: string) => send('POST', '/api/v1/auth/login', { email, password })
        const read = (path: string, auth: Cookies) => fetch(origin + path, { headers: { Cookie: auth.cookie } })
        const inspect = (auth: Cookies) => read(`${factorPath}?includeRemoval=1`, auth)
        const remove = (code: string, auth: Cookies, csrf?: string) => send('DELETE', factorPath, { code }, auth, csrf)
        const factor = (id: string) => pool.query(`SELECT data FROM core.auth_identities WHERE user_id = $1 AND provider = 'totp'`, [id])
        const liveSessions = (id: string) => pool.query('SELECT id FROM core.sessions WHERE user_id = $1 AND revoked_at IS NULL ORDER BY id', [id])
        const removals = () => pool.query(`SELECT tenant_id, actor, subject_type, subject_id, data FROM core.audit_log WHERE action = 'auth.mfa.removed'`)

        async function enroll(email: string) {
          const loginResponse = await login(email)
          expect(loginResponse.status).toBe(200)
          const initial = readIdentityCookies(loginResponse)
          const enrollment = await send('POST', '/api/v1/auth/mfa/totp/setup', undefined, initial)
          expect(enrollment.status).toBe(200)
          const { secret } = v.object({ secret: v.string() }).parse(await enrollment.json())
          const counter = clock.counter()
          const used = authenticatorCode(secret, counter)
          const confirmation = await send('POST', '/api/v1/auth/mfa/totp/confirm', { code: used }, initial)
          expect(confirmation.status).toBe(200)
          const { recoveryCodes } = v.object({ recoveryCodes: v.array(v.string()).length(10) }).parse(await confirmation.json())
          const recovery = recoveryCodes[0] ?? expect.unreachable('Expected recovery codes')
          return { auth: readIdentityCookies(confirmation), used, recovery, fresh: () => authenticatorCode(secret, clock.counter()) }
        }

        const required = await enroll('operator@example.test')
        expect(await (await inspect(required.auth)).json()).toEqual({ enrolled: true, available: true, removable: false })
        expect((await remove(required.fresh(), required.auth)).status).toBe(403)
        expect(await factor(operator)).toHaveLength(1)

        const optional = await enroll('member@example.test')
        expect(await (await read(factorPath, optional.auth)).json()).toEqual({ enrolled: true, available: true })
        expect(await (await inspect(optional.auth)).json()).toEqual({ enrolled: true, available: true, removable: true })
        const pending = readIdentityCookies(await login('member@example.test'))
        expect((await remove(optional.fresh(), pending)).status).toBe(401)
        expect((await remove(optional.recovery, optional.auth)).status).toBe(422)
        expect((await remove(optional.fresh(), optional.auth, '')).status).toBe(403)
        const replay = await remove(optional.used, optional.auth)
        expect(replay.status).toBe(401)
        expect(await replay.json()).toMatchObject({ code: 'auth.invalid_mfa' })

        clock.advanceStep()
        const originalFactor = await factor(member)
        const originalSessions = await liveSessions(member)
        expect(originalSessions).toHaveLength(2)
        await pool.query(`ALTER TABLE core.audit_log ADD CONSTRAINT removal_fixture_failure CHECK (action <> 'auth.mfa.removed') NOT VALID`)
        try {
          expect((await remove(optional.fresh(), optional.auth)).status).toBe(500)
          expect(await factor(member)).toEqual(originalFactor)
          expect(await liveSessions(member)).toEqual(originalSessions)
          expect(await removals()).toEqual([])
        } finally { await pool.query('ALTER TABLE core.audit_log DROP CONSTRAINT removal_fixture_failure') }

        const browser = await chromium.launch()
        try {
          const page = await browser.newPage({ locale: 'en-US' })
          await page.context().addCookies(optional.auth.cookie.split('; ').map(cookie => {
            const [name = '', value = ''] = cookie.split('=', 2)
            return { name, value, domain: new URL(origin).hostname, path: '/', secure: true,
              httpOnly: name === '__Host-wf_session', sameSite: 'Lax' as const }
          }))
          await page.goto(origin + securityPage)
          await page.getByRole('textbox', { name: 'Verification code' }).fill(optional.fresh())
          const reply = page.waitForResponse(response => response.url() === origin + factorPath && response.request().method() === 'DELETE')
          await page.getByRole('button', { name: 'Remove authenticator' }).click()
          const removed = await reply
          expect(removed.status()).toBe(204)
          expect((await removed.headersArray()).filter(header => header.name.toLowerCase() === 'set-cookie').map(header => header.value)).toEqual([
            '__Host-wf_session=; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=0',
            '__Host-wf_csrf=; Path=/; Secure; SameSite=Lax; Max-Age=0',
            'wf_session=; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=0',
            'wf_csrf=; Path=/; Secure; SameSite=Lax; Max-Age=0',
          ])
          await browserExpect(page).toHaveURL(/\/admin\/login(?:\?|$)/u)
          const managementNames = new Set(['wf_session', 'wf_csrf', '__Host-wf_session', '__Host-wf_csrf'])
          expect((await page.context().cookies()).filter(cookie => managementNames.has(cookie.name))).toEqual([])
        } finally { await browser.close() }

        expect(await factor(member)).toEqual([])
        expect(await liveSessions(member)).toEqual([])
        expect((await read('/api/v1/me', optional.auth)).status).toBe(401)
        expect((await remove(optional.fresh(), pending)).status).toBe(401)
        expect(await removals()).toEqual([{ tenant_id: null, actor: { type: 'user', id: member }, subject_type: 'session',
          subject_id: expect.stringMatching(/^ses_/u), data: { method: 'totp', revokedSessions: 2 } }])
        expect(await factor(operator)).toHaveLength(1)
        const nextLogin = await login('member@example.test')
        expect(await nextLogin.json()).toEqual({ mfaRequired: false })
        expect(await (await inspect(readIdentityCookies(nextLogin))).json()).toEqual({ enrolled: false, available: true, removable: false })
      } finally { await server.stop() }
    })
  } finally { await rm(directory, { recursive: true, force: true }) }
}, 25_000)

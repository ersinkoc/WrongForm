import { createHash } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chromium } from '@playwright/test'
import { createIdentityMagicLinks, createIdentitySessions, createRateLimiter, createWrongformKernel, newId, runCoreMigrations } from '@wrongform/kernel'
import { createHttpApp, createMagicLinkRoutes, createSessionAuthenticator, startServer } from '@wrongform/server'
import { expect, test, vi } from 'vitest'
import { identityDatabase, installAuthPlugins, magicInstallation, readIdentityCookies } from './identity-test-fixture.js'
import { PostgresJobQueue } from './pg-boss.js'
import { withTestDatabase } from './test-database.js'

const masterKey = new Uint8Array(32).fill(9)
const publicUrl = 'https://wrongform.example.test'
const requestPath = '/api/v1/auth/magic-link'

function prepareConfirmation(nonce: string | undefined, cookies: readonly string[]) {
  const cookie = cookies.find(value => value.startsWith('__Host-wf_magic_confirm='))?.split(';', 1)[0]
  if (!nonce || !cookie) throw new Error('Missing magic link confirmation')
  return { cookie, body: new URLSearchParams({ proof: nonce }) }
}

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')('queues requests, confirms browser sign-in and consumes each digest atomically', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'wrongform-magic-login-'))
  try {
    await installAuthPlugins(directory, [magicInstallation])
    await withTestDatabase(async ({ pool, url }) => {
      await runCoreMigrations(pool)
      const regular = newId('usr')
      const admin = newId('usr')
      await pool.query(`
        INSERT INTO core.users (id, email, name, locale, status, is_platform_admin) VALUES
          ($1, 'Person@EXAMPLE.test', 'Person', 'tr', 'active', false),
          ($2, 'admin@example.test', 'Admin', 'en', 'active', true),
          ($3, 'disabled@example.test', 'Disabled', 'en', 'disabled', false)
      `, [regular, admin, newId('usr')])
      const db = identityDatabase(pool)
      const queue = new PostgresJobQueue(url, () => {})
      await queue.start()
      const sessions = createIdentitySessions(db, { masterKey })
      const sent: { to: string; link: URL }[] = []
      try {
        const kernel = await createWrongformKernel({
          directory, database: db, jobQueue: queue, plugins: [magicInstallation],
          corePackages: new Map([[magicInstallation.id, magicInstallation.package]]),
          enabledPluginIds: () => new Set(), hookLogger: { warn() {}, error() {} },
          magicLinks: createIdentityMagicLinks(db, sessions, { publicUrl }),
          platformNotify: { async send(message) {
            expect(message.template).toBe('magic-link')
            expect(typeof message.data.url).toBe('string')
            expect(typeof message.to).toBe('string')
            if (typeof message.data.url !== 'string' || typeof message.to !== 'string') throw new Error('Invalid delivery')
            const link = new URL(message.data.url)
            expect(link.origin).toBe(publicUrl)
            expect(link.pathname).toBe(requestPath + '/review')
            sent.push({ to: message.to, link })
            return {}
          } },
        })
        await kernel.jobs.startWorker(() => {})
        let installationOrigin = new URL(publicUrl)
        const app = createHttpApp({
          version: '1.0.0', readiness: { postgres: () => true, migrations: () => true, criticalPlugins: () => true },
          rateLimiter: createRateLimiter(db, { secret: masterKey }),
          security: { requests: kernel.requests, authenticate: createSessionAuthenticator({ sessions, async resolvePermissions() { return null } }) },
          routes: [...createMagicLinkRoutes(kernel, undefined, async () => installationOrigin), {
            method: 'get', path: '/admin/', operationId: 'checkMagicSession', summary: 'Management session fixture', authentication: 'required',
            responses: { 200: { description: 'Accepted' } }, handler: () => Response.json({ actor: kernel.requests.require().actor }),
          }],
        })
        const server = await startServer({ mode: 'api', http: { app, hostname: '127.0.0.1', port: 0 }, kernel, async closeInfrastructure() {} })
        try {
          const origin = `http://127.0.0.1:${server.address?.port ?? expect.unreachable('Expected a listening server')}`
          installationOrigin = new URL(origin)
          installationOrigin.protocol = 'https:'
          async function requestLink(email: string, destination?: 'platform') {
            const response = await fetch(origin + requestPath, {
              method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email, destination }),
            })
            expect(response.status).toBe(202)
            expect(await response.text()).toBe('')
            expect(response.headers.getSetCookie()).toEqual([])
          }
          const invalidDestination = await fetch(origin + requestPath, {
            method: 'POST', headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ email: 'admin@example.test', destination: 'https://other.example.test' }),
          })
          expect(invalidDestination.status).toBe(422)
          for (const email of [' Person@Example.test ', 'missing@example.test', 'disabled@example.test']) await requestLink(email)
          await requestLink('admin@example.test', 'platform')
          await vi.waitFor(async () => {
            expect(await pool.query(`SELECT name, count(*)::int AS count FROM pgboss.job
              WHERE name IN ('auth-magic-link.send', 'auth-magic-link.send-platform') AND state = 'completed' GROUP BY name ORDER BY name`))
              .toEqual([{ name: 'auth-magic-link.send', count: 3 }, { name: 'auth-magic-link.send-platform', count: 1 }])
          }, { timeout: 12_000, interval: 100 })
          expect(sent.map(delivery => delivery.to).sort()).toEqual(['Person@EXAMPLE.test', 'admin@example.test'].sort())
          const memberLink = sent.find(delivery => delivery.to.startsWith('Person'))?.link ?? expect.unreachable('Expected a member link')
          const adminLink = sent.find(delivery => delivery.to.startsWith('admin'))?.link ?? expect.unreachable('Expected an admin link')
          const token = memberLink.hash.slice(1)
          const adminToken = adminLink.hash.slice(1)
          const hash = createHash('sha256').update(token).digest('hex')
          const [stored] = await pool.query(`
            SELECT token_hash, consumed_at, extract(epoch FROM expires_at - clock_timestamp())::float8 AS ttl,
              extract(epoch FROM expires_at - issued_at)::float8 AS lifetime
            FROM core.magic_login_tokens WHERE token_hash = $1
          `, [hash])
          expect(stored).toMatchObject({ token_hash: hash, consumed_at: null, ttl: expect.any(Number), lifetime: 600 })
          expect(stored?.ttl).toBeGreaterThan(580)
          expect(stored?.ttl).toBeLessThanOrEqual(600)
          expect(JSON.stringify(await pool.query(`SELECT data FROM pgboss.job WHERE name = 'auth-magic-link.send'`))).not.toContain(token)

          const preview = await fetch(origin + memberLink.pathname)
          expect(preview.status).toBe(200)
          expect(preview.headers.get('cache-control')).toBe('no-store')
          expect(preview.headers.getSetCookie()).toEqual([])
          expect(await preview.text()).not.toContain(token)
          const prepare = (credential: string, source = origin) => fetch(origin + requestPath + '/prepare', {
            method: 'POST', headers: { Origin: source }, body: new URLSearchParams({ token: credential }),
          })
          expect((await prepare(token, 'https://other.example.test')).status).toBe(403)
          const proxied = await prepare(token, installationOrigin.origin)
          expect(proxied.status).toBe(200)
          expect(proxied.headers.get('set-cookie')).not.toContain(token)
          async function confirmationFor(credential: string) {
            const prepared = await prepare(credential)
            expect(prepared.status).toBe(200)
            const { proof } = await prepared.json() as { proof: string }
            expect(prepared.headers.getSetCookie()).toEqual([expect.stringContaining('; Max-Age=600; Path=/; Secure; HttpOnly; SameSite=Strict')])
            return prepareConfirmation(proof, prepared.headers.getSetCookie())
          }
          const memberConfirmation = await confirmationFor(token)
          expect(await pool.query('SELECT consumed_at FROM core.magic_login_tokens WHERE token_hash = $1', [hash]))
            .toEqual([{ consumed_at: null }])
          expect(await pool.query('SELECT count(*)::int AS count FROM core.sessions WHERE user_id = $1', [regular])).toEqual([{ count: 0 }])

          const browser = await chromium.launch()
          try {
            const page = await browser.newPage({ locale: 'tr-TR' })
            const preparation = page.waitForResponse(response => response.url() === origin + requestPath + '/prepare')
            const review = await page.goto(origin + memberLink.pathname + memberLink.hash)
            expect(review?.url()).toBe(origin + memberLink.pathname)
            expect((await preparation).status()).toBe(200)
            expect(await pool.query('SELECT consumed_at FROM core.magic_login_tokens WHERE token_hash = $1', [hash]))
              .toEqual([{ consumed_at: null }])
            const [confirmation] = await Promise.all([
              page.waitForResponse(response => response.url() === origin + requestPath + '/confirm'),
              page.getByRole('button', { name: 'Giriş yap', exact: true }).click(),
            ])
            expect(confirmation.status()).toBe(303)
            expect(new URLSearchParams(confirmation.request().postData() ?? '').get('token')).toBe(token)
            await page.waitForURL(origin + '/admin/')
            expect(await page.locator('body').innerText()).toContain(regular)
          } finally { await browser.close() }

          function confirm(credential: string, confirmation: ReturnType<typeof prepareConfirmation>, legacy = false, source = origin) {
            const body = new URLSearchParams(confirmation.body)
            if (!legacy) body.set('token', credential)
            return fetch(origin + requestPath + (legacy ? '/' + credential : '/confirm'), {
              method: 'POST', headers: { Origin: source, cookie: confirmation.cookie }, body, redirect: 'manual',
            })
          }
          expect((await confirm(token, memberConfirmation)).status).toBe(401)
          expect((await confirm(adminToken, memberConfirmation)).status).toBe(403)
          const confirmation = await confirmationFor(adminToken)
          expect((await confirm(adminToken, confirmation, false, 'https://other.example.test')).status).toBe(403)
          const attempts = await Promise.all([confirm(adminToken, confirmation), confirm(adminToken, confirmation)])
          expect(attempts.map(attempt => attempt.status).sort()).toEqual([303, 401])
          const admitted = attempts.find(attempt => attempt.status === 303) ?? expect.unreachable('Expected a single session')
          const challenge = new URL(admitted.headers.get('location') ?? '', origin)
          expect(challenge.pathname).toBe('/admin/login')
          expect(challenge.searchParams.get('challengeId')).toMatch(/^ses_/u)
          expect(challenge.searchParams.get('returnTo')).toBe('/admin/platform')
          const pending = readIdentityCookies(admitted)
          expect((await fetch(origin + '/admin/', { headers: { cookie: pending.cookie } })).status).toBe(401)
          expect(await pool.query('SELECT count(*)::int AS count FROM core.sessions WHERE user_id = $1', [admin])).toEqual([{ count: 1 }])

          await requestLink('person@example.test')
          await vi.waitFor(() => expect(sent).toHaveLength(3), { timeout: 6_000, interval: 100 })
          const unusedLink = sent.find(delivery => delivery.to.startsWith('Person') && delivery.link !== memberLink)?.link
            ?? expect.unreachable('Expected another member link')
          const unusedToken = unusedLink.hash.slice(1)
          const unusedHash = createHash('sha256').update(unusedToken).digest('hex')
          const unusedPage = await fetch(origin + requestPath + '/' + unusedToken)
          const nonce = /name="proof" value="([A-Za-z0-9+/=]+)"/u.exec(await unusedPage.text())?.[1]
          const unusedConfirmation = prepareConfirmation(nonce, unusedPage.headers.getSetCookie())
          const confirmLegacy = () => confirm(unusedToken, unusedConfirmation, true)
          await pool.query(`ALTER TABLE core.audit_log ADD CONSTRAINT audit_fixture_failure CHECK (action <> 'auth.login.accepted') NOT VALID`)
          expect((await confirmLegacy()).status).toBe(500)
          expect(await pool.query('SELECT count(*)::int AS count FROM core.sessions WHERE user_id = $1', [regular])).toEqual([{ count: 1 }])
          expect(await pool.query('SELECT consumed_at FROM core.magic_login_tokens WHERE token_hash = $1', [unusedHash]))
            .toEqual([{ consumed_at: null }])
          await pool.query('ALTER TABLE core.audit_log DROP CONSTRAINT audit_fixture_failure')
          await pool.query(`UPDATE core.users SET status = 'disabled' WHERE id = $1`, [regular])
          expect((await confirmLegacy()).status).toBe(401)
          await pool.query(`UPDATE core.users SET status = 'active' WHERE id = $1`, [regular])
          await pool.query(`UPDATE core.magic_login_tokens SET expires_at = clock_timestamp() - interval '1 second' WHERE token_hash = $1`, [unusedHash])
          expect((await confirmLegacy()).status).toBe(401)
          expect(await pool.query('SELECT consumed_at FROM core.magic_login_tokens WHERE token_hash = $1', [unusedHash]))
            .toEqual([{ consumed_at: null }])
          const audit = await pool.query('SELECT seq::int, actor, action, data FROM core.audit_log ORDER BY seq')
          expect(audit.map(record => record.seq)).toEqual([1, 2, 3, 4, 5, 6])
          expect(audit.filter(record => record.action === 'auth.login.accepted')).toMatchObject([
            { actor: { type: 'user', id: regular }, data: { method: 'magic-link', mfaPending: false } },
            { actor: { type: 'user', id: admin }, data: { method: 'magic-link', mfaPending: true } },
          ])
          expect(audit.filter(record => record.action === 'auth.login.failed')).toEqual(
            [2, 4, 5, 6].map(seq => ({ seq, actor: { type: 'system', id: null }, action: 'auth.login.failed', data: { method: 'magic-link' } })),
          )
          expect(JSON.stringify(audit)).not.toContain(token)
          expect(JSON.stringify(audit)).not.toContain(hash)

          // A rolling deployment might still write the former 15-minute deadline.
          await pool.query(`
            UPDATE core.magic_login_tokens
            SET issued_at = clock_timestamp() - interval '11 minutes', expires_at = clock_timestamp() + interval '4 minutes'
            WHERE token_hash = $1
          `, [unusedHash])
          expect((await confirmLegacy()).status).toBe(401)

          // Pre-migration links have the original deadline and no issuance stamp.
          await pool.query('UPDATE core.magic_login_tokens SET issued_at = NULL WHERE token_hash = $1', [unusedHash])
          expect((await confirmLegacy()).status).toBe(401)
          expect(await pool.query('SELECT consumed_at FROM core.magic_login_tokens WHERE token_hash = $1', [unusedHash]))
            .toEqual([{ consumed_at: null }])
          expect(await pool.query('SELECT count(*)::int AS count FROM core.sessions WHERE user_id = $1', [regular])).toEqual([{ count: 1 }])

          await pool.query(`UPDATE core.magic_login_tokens SET expires_at = clock_timestamp() + interval '6 minutes' WHERE token_hash = $1`, [unusedHash])
          expect((await confirmLegacy()).status).toBe(303)
          expect((await confirmLegacy()).status).toBe(401)
        } finally { await server.stop() }
      } finally { await queue.close() }
    })
  } finally { await rm(directory, { recursive: true, force: true }) }
}, 30_000)

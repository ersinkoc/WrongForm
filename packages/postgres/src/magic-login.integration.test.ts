import { createHash } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chromium, expect as browserExpect } from '@playwright/test'
import type { Page } from '@playwright/test'
import { createIdentityMagicLinks, createIdentitySessions, createRateLimiter, createWrongformKernel, newId, runCoreMigrations } from '@wrongform/kernel'
import { createHttpApp, createMagicLinkRoutes, createSessionAuthenticator, createSessionManagementRoutes, startServer } from '@wrongform/server'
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

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')('confirms independent email sign-ins and scopes the resulting organizations and sessions', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'wrongform-magic-login-'))
  try {
    await installAuthPlugins(directory, [magicInstallation])
    await withTestDatabase(async ({ pool, url }) => {
      await runCoreMigrations(pool)
      const regular = newId('usr')
      const admin = newId('usr')
      const other = newId('usr')
      const ownTenant = newId('tnt')
      const otherTenant = newId('tnt')
      const otherEmail = 'other@example.test'
      await pool.query(`
        INSERT INTO core.users (id, email, name, locale, status, is_platform_admin) VALUES
          ($1, 'Person@EXAMPLE.test', 'Person', 'tr', 'active', false),
          ($2, 'admin@example.test', 'Admin', 'en', 'active', true),
          ($3, 'disabled@example.test', 'Disabled', 'en', 'disabled', false),
          ($4, $5, 'Other person', 'en', 'active', false)
      `, [regular, admin, newId('usr'), other, otherEmail])
      await pool.query("INSERT INTO core.plans (id,name,limits) VALUES ('email-login','Email login','{}')")
      for (const [userId, tenantId, slug] of [[regular, ownTenant, 'north'], [other, otherTenant, 'south']] as const) {
        const roleId = newId('rol')
        await pool.query("INSERT INTO core.tenants (id,slug,name,plan_id,status) VALUES ($1,$2,$2,'email-login','active')", [tenantId, slug])
        await pool.query("INSERT INTO core.roles (id,tenant_id,key,name,permissions) VALUES ($1,$2,'reader','Reader',ARRAY['forms:read'])",
          [roleId, tenantId])
        await pool.query("INSERT INTO core.memberships (id,tenant_id,user_id,role_id,status) VALUES ($1,$2,$3,$4,'active')",
          [newId('mem'), tenantId, userId, roleId])
      }
      const db = identityDatabase(pool, ['tenancy'])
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
        const { resolvePermissions } = kernel.authorization ?? expect.unreachable('Expected the organization permission resolver')
        const app = createHttpApp({
          version: '1.0.0', readiness: { postgres: () => true, migrations: () => true, criticalPlugins: () => true },
          rateLimiter: createRateLimiter(db, { secret: masterKey }),
          security: { requests: kernel.requests, authenticate: createSessionAuthenticator({ sessions, async resolvePermissions() { return null } }) },
          routes: [...createMagicLinkRoutes(kernel, undefined, async () => installationOrigin),
            ...createSessionManagementRoutes({ sessions, resolvePermissions }), {
            method: 'get', path: '/admin/', operationId: 'checkMagicSession', summary: 'Management session fixture', authentication: 'required',
            responses: { 200: { description: 'Accepted' } }, handler: () => Response.json({ actor: kernel.requests.require().actor }),
          }],
        })
        const server = await startServer({ mode: 'api', http: { app, hostname: '127.0.0.1', port: 0 }, kernel, async closeInfrastructure() {} })
        try {
          const origin = `http://127.0.0.1:${server.address?.port ?? expect.unreachable('Expected a listening server')}`
          installationOrigin = new URL(origin)
          installationOrigin.protocol = 'https:'
          async function requestLink(email: string, destination?: 'platform', returnTo?: string) {
            const response = await fetch(origin + requestPath, {
              method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email, destination, returnTo }),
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
          const invalidReturnTo = await fetch(origin + requestPath, {
            method: 'POST', headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ email: 'admin@example.test', returnTo: '/admin/platform/jobs' }),
          })
          expect(invalidReturnTo.status).toBe(422)
          const memberReturnTo = '/admin/?organization=north#open'
          const platformReturnTo = '/admin/platform/jobs'
          await requestLink(' Person@Example.test ', undefined, memberReturnTo)
          await requestLink('missing@example.test', 'platform')
          await requestLink('disabled@example.test')
          await requestLink('admin@example.test', 'platform', platformReturnTo)
          await requestLink(otherEmail)
          await vi.waitFor(async () => {
            expect(await pool.query(`SELECT name, count(*)::int AS count FROM pgboss.job
              WHERE name IN ('auth-magic-link.send', 'auth-magic-link.send-continuation', 'auth-magic-link.send-platform')
                AND state = 'completed' GROUP BY name ORDER BY name`))
              .toEqual([{ name: 'auth-magic-link.send', count: 2 }, { name: 'auth-magic-link.send-continuation', count: 2 },
                { name: 'auth-magic-link.send-platform', count: 1 }])
          }, { timeout: 12_000, interval: 100 })
          expect(sent.map(delivery => delivery.to).sort()).toEqual(['Person@EXAMPLE.test', 'admin@example.test', otherEmail].sort())
          const memberLink = sent.find(delivery => delivery.to.startsWith('Person'))?.link ?? expect.unreachable('Expected a member link')
          const adminLink = sent.find(delivery => delivery.to.startsWith('admin'))?.link ?? expect.unreachable('Expected an admin link')
          const otherLink = sent.find(delivery => delivery.to === otherEmail)?.link ?? expect.unreachable('Expected the other member link')
          const legacyToken = otherLink.hash.slice(1)
          const legacyPath = requestPath + '/' + legacyToken
          const token = memberLink.hash.slice(1)
          expect(memberLink.search).toBe('')
          expect(memberLink.hash).not.toContain('north')
          const adminToken = adminLink.hash.slice(1)
          const hash = createHash('sha256').update(token).digest('hex')
          const [stored] = await pool.query(`
            SELECT token_hash, consumed_at, return_to, extract(epoch FROM expires_at - clock_timestamp())::float8 AS ttl,
              extract(epoch FROM expires_at - issued_at)::float8 AS lifetime
            FROM core.magic_login_tokens WHERE token_hash = $1
          `, [hash])
          expect(stored).toMatchObject({ token_hash: hash, consumed_at: null, return_to: memberReturnTo, ttl: expect.any(Number), lifetime: 600 })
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
          const malformed = await fetch(origin + requestPath + '/prepare', {
            method: 'POST', headers: { Origin: origin, 'Content-Type': 'application/x-www-form-urlencoded' }, body: 'token=%',
          })
          expect(malformed.status).toBe(400)
          expect(await malformed.json()).toMatchObject({ code: 'http.invalid_form' })
          expect(malformed.headers.getSetCookie()).toEqual([])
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

          async function selectOrganization(page: Page, userId: string, tenantId: string, foreign: string) {
            const profile = () => page.request.get(origin + '/api/v1/me')
            const account = await profile()
            expect(account.status()).toBe(200)
            expect(await account.json()).toMatchObject({ user: { id: userId }, activeTenantId: null, memberships: [{ tenantId }] })
            const csrf = (await page.context().cookies(origin)).find(cookie => cookie.name === '__Host-wf_csrf')?.value
              ?? expect.unreachable('Expected a browser session request proof')
            const switchTo = (target: string) => page.request.post(origin + '/api/v1/session/switch-tenant', {
              headers: { Origin: origin, 'X-WF-CSRF': csrf }, data: { tenantId: target },
            })
            expect((await switchTo(foreign)).status()).toBe(403)
            expect((await switchTo(tenantId)).status()).toBe(204)
            expect(await (await profile()).json()).toMatchObject({ user: { id: userId }, activeTenantId: tenantId, memberships: [{ tenantId }] })
          }
          const legacyPreview = await fetch(origin + legacyPath)
          expect(legacyPreview.status).toBe(200)
          const legacyProof = /name="proof" value="([A-Za-z0-9+/=]+)"/u.exec(await legacyPreview.text())?.[1]
          const legacyConfirmation = prepareConfirmation(legacyProof, legacyPreview.headers.getSetCookie())
          expect((await confirm(legacyToken, memberConfirmation, true)).status).toBe(403)
          expect((await confirm(token, legacyConfirmation)).status).toBe(403)
          expect(await pool.query('SELECT count(*)::int AS count FROM core.sessions WHERE user_id = ANY($1::text[])', [[regular, other]]))
            .toEqual([{ count: 0 }])

          const browser = await chromium.launch()
          try {
            const page = await browser.newPage({ locale: 'tr-TR' })
            const second = await browser.newPage({ locale: 'en-US' })
            const legacy = await second.goto(origin + legacyPath)
            expect(legacy?.status()).toBe(200)
            expect((await second.request.get(origin + '/api/v1/me')).status()).toBe(401)
            let releaseFirst!: () => void
            let releaseLatest!: () => void
            const first = new Promise<void>(resolve => { releaseFirst = resolve })
            const latest = new Promise<void>(resolve => { releaseLatest = resolve })
            const reviewUrl = origin + memberLink.pathname
            const prepareUrl = origin + requestPath + '/prepare'
            const requests: string[] = []
            await page.route(prepareUrl, async route => {
              const credential = new URLSearchParams(route.request().postData() ?? '').get('token') ?? ''
              requests.push(credential)
              await (credential === adminToken ? first : latest)
              await route.continue()
            })
            const signIn = page.getByRole('button', { name: 'Giriş yap', exact: true })
            try {
              const initialRequest = page.waitForRequest(request => request.url() === prepareUrl)
              const review = await page.goto(reviewUrl + adminLink.hash)
              expect(review?.url()).toBe(reviewUrl)
              await initialRequest
              await page.goto(reviewUrl + memberLink.hash)
              const currentRequest = page.waitForRequest(request => request.url() === prepareUrl, { timeout: 5000 })
              releaseFirst()
              await currentRequest
              await vi.waitFor(() => expect(requests).toEqual([adminToken, token]))
              await browserExpect(signIn).toBeHidden()
              await browserExpect(page.locator('input[name="token"]')).toHaveValue('')
              releaseLatest()
              await browserExpect(signIn).toBeVisible()
              await browserExpect(page.locator('input[name="token"]')).toHaveValue(token)

              await page.goto(reviewUrl + '#')
              await browserExpect(signIn).toBeHidden()
              await browserExpect(page.locator('input[name="token"]')).toHaveValue('')
              await page.goto(reviewUrl + memberLink.hash)
              await browserExpect(signIn).toBeVisible()
            } finally { releaseFirst(); releaseLatest() }
            expect(await pool.query('SELECT consumed_at FROM core.magic_login_tokens WHERE token_hash = $1', [hash]))
              .toEqual([{ consumed_at: null }])
            expect(await pool.query('SELECT count(*)::int AS count FROM core.sessions WHERE user_id = ANY($1::text[])', [[regular, admin]]))
              .toEqual([{ count: 0 }])
            const [confirmation] = await Promise.all([
              page.waitForResponse(response => response.url() === origin + requestPath + '/confirm'),
              signIn.click(),
            ])
            expect(confirmation.status()).toBe(303)
            expect(new URLSearchParams(confirmation.request().postData() ?? '').get('token')).toBe(token)
            await page.waitForURL(origin + memberReturnTo)
            expect(await page.locator('body').innerText()).toContain(regular)
            await selectOrganization(page, regular, ownTenant, otherTenant)
            expect((await second.request.get(origin + '/api/v1/me')).status()).toBe(401)
            const legacyRedeemed = second.waitForResponse(item => item.url() === origin + legacyPath && item.request().method() === 'POST')
            await second.getByRole('button', { name: 'Sign in', exact: true }).click()
            expect((await legacyRedeemed).status()).toBe(303)
            await second.waitForURL(origin + '/admin/')
            await selectOrganization(second, other, otherTenant, ownTenant)
            expect(await (await page.request.get(origin + '/api/v1/me')).json()).toMatchObject({
              user: { id: regular }, activeTenantId: ownTenant,
            })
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
          expect(challenge.searchParams.get('returnTo')).toBe(platformReturnTo)
          const pending = readIdentityCookies(admitted)
          expect((await fetch(origin + '/admin/', { headers: { cookie: pending.cookie } })).status).toBe(401)
          expect(await pool.query('SELECT count(*)::int AS count FROM core.sessions WHERE user_id = $1', [admin])).toEqual([{ count: 1 }])

          await requestLink('person@example.test')
          await vi.waitFor(() => expect(sent).toHaveLength(4), { timeout: 6_000, interval: 100 })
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
          expect(audit.map(record => record.seq)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9])
          expect(audit.filter(record => record.action === 'auth.login.accepted')).toMatchObject([
            { actor: { type: 'user', id: regular }, data: { method: 'magic-link', mfaPending: false } },
            { actor: { type: 'user', id: other }, data: { method: 'magic-link', mfaPending: false } },
            { actor: { type: 'user', id: admin }, data: { method: 'magic-link', mfaPending: true } },
          ])
          expect(audit.filter(record => record.action === 'auth.session.tenant_selected')).toMatchObject([
            { actor: { type: 'user', id: regular }, data: { tenantId: ownTenant } },
            { actor: { type: 'user', id: other }, data: { tenantId: otherTenant } },
          ])
          expect(audit.filter(record => record.action === 'auth.login.failed')).toEqual(
            [5, 7, 8, 9].map(seq => ({ seq, actor: { type: 'system', id: null }, action: 'auth.login.failed', data: { method: 'magic-link' } })),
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

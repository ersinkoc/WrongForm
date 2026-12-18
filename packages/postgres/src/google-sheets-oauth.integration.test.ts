import { randomBytes } from 'node:crypto'
import { v } from '@oxog/vld'
import { createIdentitySessions, createRateLimiter, createWrongformKernel, newId, runCoreMigrations, SecretKeyRing } from '@wrongform/kernel'
import { createGoogleSheetsRoutes, createHttpApp, createSessionAuthenticator, sessionCookies } from '@wrongform/server'
import { expect, test } from 'vitest'
import { seedRealtimeForm } from './draft-realtime-test-fixture.js'
import { withTestDatabase } from './test-database.js'

const origin = 'https://sheets-fixture.example.test'
const path = '/api/v1/tenant/google-sheets'
const spreadsheetId = 'fixture-sheet'
const scope = 'https://www.googleapis.com/auth/drive.file'

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')('binds Google Sheets consent to its manager and browser, then rotates the encrypted grant',
  { timeout: 35_000 }, async () => {
    await withTestDatabase(async ({ pool }) => {
      await runCoreMigrations(pool)
      const masterKey = randomBytes(32)
      const { database, tenantId, roleId, cookie, csrfToken } = await seedRealtimeForm(pool, masterKey)
      await pool.query("UPDATE core.roles SET permissions = permissions || ARRAY['tenant:manage'] WHERE tenant_id = $1 AND id = $2", [tenantId, roleId])
      const secretKeys = new SecretKeyRing(1, [{ version: 1, key: masterKey }])
      const kernel = await createWrongformKernel({ directory: process.cwd(), database, secretKeys, plugins: [], hookLogger: { warn() {}, error() {} } })
      try {
        const secrets = kernel.secrets ?? expect.unreachable('Expected the tenant secret store')
        const authorization = kernel.authorization ?? expect.unreachable('Expected the tenant authorizer')
        let exchanges = 0
        const settings = { kernel, secrets, secretKeys, publicOrigin: origin }
        const routes = createGoogleSheetsRoutes({ ...settings, credentials: {
          clientId: 'fixture-client', clientSecret: 'fixture-client-secret', net: {
            async fetch(input, init) {
              const url = new URL(String(input))
              if (url.hostname === 'oauth2.googleapis.com') {
                const body = new URLSearchParams(String(init?.body))
                const initial = body.get('grant_type') === 'authorization_code'
                if (initial) {
                  exchanges++
                  expect(body.get('code_verifier')).toMatch(/^[A-Za-z0-9_-]{43}$/u)
                } else expect(body.get('refresh_token')).toBe('fixture-original-refresh')
                return Response.json({ access_token: 'fixture-access', token_type: 'Bearer', expires_in: 3600, scope,
                  refresh_token: initial ? 'fixture-original-refresh' : 'fixture-rotated-refresh' })
              }
              if (url.pathname === '/v4/spreadsheets/unavailable-sheet') return new Response(null, { status: 403 })
              expect(url.origin + url.pathname).toBe('https://sheets.googleapis.com/v4/spreadsheets/' + spreadsheetId)
              expect(new Headers(init?.headers).get('authorization')).toBe('Bearer fixture-access')
              return Response.json({ spreadsheetId, properties: { title: 'Fixture' },
                sheets: [{ properties: { sheetId: 1, title: 'Responses', sheetType: 'GRID', gridProperties: { rowCount: 20, columnCount: 5 } } }] })
            },
          } } })
        const sessions = createIdentitySessions(database, { masterKey })
        const [{ user_id: userId } = {}] = await pool.query('SELECT user_id FROM core.memberships WHERE tenant_id = $1', [tenantId])
        if (typeof userId !== 'string') expect.unreachable('Expected the organization manager')
        const otherSession = await sessions.issue(userId, { mfaSatisfied: false })
        await sessions.switchTenant(otherSession, tenantId)
        const otherTenant = newId('tnt')
        const otherRole = newId('rol')
        await pool.query("INSERT INTO core.tenants (id, slug, name, status, plan_id) VALUES ($1, 'other-test', 'Other', 'active', 'realtime-test')", [otherTenant])
        await pool.query("INSERT INTO core.roles (id, tenant_id, key, name, permissions) VALUES ($1, $2, 'manager', 'Manager', ARRAY['tenant:manage'])", [otherRole, otherTenant])
        await pool.query("INSERT INTO core.memberships (id, tenant_id, user_id, role_id, status) VALUES ($1, $2, $3, $4, 'active')", [newId('mem'), otherTenant, userId, otherRole])
        const withRoutes = (testRoutes: typeof routes) => createHttpApp({
          version: '1.0.0', readiness: { postgres: () => true, migrations: () => true, criticalPlugins: () => true },
          security: { requests: kernel.requests, authenticate: createSessionAuthenticator({ ...authorization, sessions }) },
          rateLimiter: createRateLimiter(database, { secret: masterKey }), routes: testRoutes,
        })
        const app = withRoutes(routes)
        const disabled = withRoutes(createGoogleSheetsRoutes(settings))
        expect((await disabled.fetch(new Request(origin + path, { headers: { Cookie: cookie } }))).status).toBe(404)
        const request = (suffix: string, browserCookie = cookie, init?: RequestInit) =>
          app.fetch(new Request(origin + path + suffix, { ...init, headers: { Cookie: browserCookie, ...init?.headers } }))

        const begin = async (target = spreadsheetId) => {
          const started = await request('/authorize', cookie, { method: 'POST',
            headers: { 'X-WF-CSRF': csrfToken, 'Content-Type': 'application/json' }, body: JSON.stringify({ spreadsheetId: target }) })
          expect(started.status).toBe(200)
          const { authorizationUrl } = v.object({ authorizationUrl: v.string() }).parse(await started.json())
          const state = new URL(authorizationUrl).searchParams.get('state')
          const proof = started.headers.get('set-cookie')?.split(';')[0]
          expect(proof).toMatch(/^__Host-wf_sheets_connect=/u)
          return { callback: '/oauth/callback?code=fixture-code&state=' + state, browser: cookie + '; ' + proof, proof }
        }
        expect((await request('', '')).status).toBe(401)
        expect((await request('/authorize', cookie, { method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ spreadsheetId }) })).status).toBe(403)
        const expired = await begin()
        await pool.query("UPDATE core.google_sheets_oauth_states SET expires_at = statement_timestamp() - interval '1 minute' WHERE tenant_id = $1", [tenantId])
        expect((await request(expired.callback, expired.browser)).status).toBe(422)

        const superseded = await begin()
        const current = await begin()
        expect((await request(superseded.callback, superseded.browser)).status).toBe(422)
        expect((await request(current.callback)).status).toBe(422)
        const otherCookie = sessionCookies(otherSession).map(value => value.split(';', 1)[0]).join('; ') + '; ' + current.proof
        expect((await request(current.callback, otherCookie)).status).toBe(422)
        const token = cookie.split(';', 1)[0]?.split('=')[1] ?? expect.unreachable('Expected a manager session cookie')
        const manager = { token, csrfToken }
        await sessions.switchTenant(manager, otherTenant)
        expect((await request(current.callback, current.browser)).status).toBe(422)
        expect(await (await request('')).json()).toEqual({ connected: false, spreadsheetId: null })
        await sessions.switchTenant(manager, tenantId)
        expect((await request(current.callback, current.browser, { method: 'HEAD' })).status).toBe(405)
        expect(exchanges).toBe(0)
        const responses = await Promise.all([request(current.callback, current.browser), request(current.callback, current.browser)])
        expect(responses.map(response => response.status).sort()).toEqual([303, 422])
        expect(exchanges).toBe(1)
        const redirect = responses.find(response => response.status === 303)
        expect(redirect?.headers.get('location')).toBe('/admin/settings/plugins')
        expect(await redirect?.text()).toBe('')
        expect(await (await request('')).json()).toEqual({ connected: true, spreadsheetId })
        expect(await (await request('/tabs')).json()).toEqual({ spreadsheetId, title: 'Fixture',
          tabs: [{ sheetId: 1, title: 'Responses', rowCount: 20, columnCount: 5 }] })

        const address = { tenantId, owner: 'sheets-google', name: 'connection' }
        expect(await secrets.get(address)).toContain('fixture-rotated-refresh')
        const encrypted = await pool.query(`
          SELECT position(convert_to('fixture-rotated-refresh', 'UTF8') IN ciphertext) = 0 AS encrypted
          FROM core.secrets WHERE tenant_id = $1 AND owner = 'sheets-google'
        `, [tenantId])
        expect(encrypted).toEqual([{ encrypted: true }])

        const cancelled = await begin()
        const denied = cancelled.callback.replace('code=fixture-code', 'error=access_denied')
        const denial = await request(denied, cancelled.browser)
        expect(denial.status).toBe(303)
        expect(denial.headers.get('location')).toBe('/admin/settings/plugins?sheets=cancelled')
        expect((await request(cancelled.callback, cancelled.browser)).status).toBe(422)
        expect(await (await request('')).json()).toEqual({ connected: true, spreadsheetId })

        const replacement = await begin('unavailable-sheet')
        const inaccessible = await request(replacement.callback, replacement.browser)
        expect(inaccessible.status).toBe(303)
        expect(inaccessible.headers.get('location')).toBe('/admin/settings/plugins?sheets=unavailable')
        expect(await (await request('')).json()).toEqual({ connected: true, spreadsheetId })
        expect(await secrets.get(address)).toContain('fixture-rotated-refresh')

        const revoked = await begin()
        await pool.query("UPDATE core.roles SET permissions = array_remove(permissions, 'tenant:manage') WHERE tenant_id = $1 AND id = $2", [tenantId, roleId])
        expect((await request(revoked.callback, revoked.browser)).status).toBe(403)
        expect((await request('')).status).toBe(403)
        expect((await request('/tabs')).status).toBe(403)
        expect(exchanges).toBe(2)
      } finally { await kernel.stop() }
    })
  })

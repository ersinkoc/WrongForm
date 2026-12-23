import { createHash } from 'node:crypto'
import { once } from 'node:events'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { v } from '@oxog/vld'
import { createIdentitySessions, hashPassword, newId, SecretKeyRing, SecretStore } from '@wrongform/kernel'
import { sessionCookies, startConfiguredServer } from '@wrongform/server'
import { expect, test, vi } from 'vitest'
import { authenticatorCode, freshAuthenticatorCounter, identityDatabase, installAuthPlugins, magicInstallation, passwordInstallation, readIdentityCookies, totpInstallation } from './identity-test-fixture.js'
import { PostgresJobQueue, postgresOutboxSubscriber } from './pg-boss.js'
import { writeNotificationFixture } from './plugin-test-fixture.js'
import { withTestDatabase } from './test-database.js'

const notification = v.strictObject({
  message: v.strictObject({ to: v.email(), locale: v.string(), template: v.string(), data: v.record(v.unknown()) }),
  config: v.strictObject({ from: v.email() }),
  tenantId: v.literal(null),
})

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')('starts the configured API and a separate worker with the composed application routes', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'wrongform-configured-server-'))
  try {
    await installAuthPlugins(directory, [passwordInstallation, totpInstallation, magicInstallation])
    const { installation, trace } = await writeNotificationFixture(directory)
    const plugins = [passwordInstallation, totpInstallation, installation]
    const pluginsWithMagic = [...plugins, magicInstallation]
    const readNotifications = async () => (await readFile(trace, 'utf8')).trim().split('\n')
      .map(line => notification.parse(JSON.parse(line)))
    await writeFile(join(directory, 'index.html'), '<!doctype html><html><head><!-- wrongform:import-map --></head><body><main>Configured admin</main></body></html>')
    await withTestDatabase(async ({ pool, url }) => {
      const exports = new Map<string, string[]>()
      await using collector = createServer((request, response) => {
        const path = request.url ?? ''
        let body = ''
        request.setEncoding('utf8')
        request.on('data', (chunk: string) => { body += chunk })
        request.on('end', () => {
          const records = exports.get(path) ?? []
          records.push(body)
          exports.set(path, records)
          response.end('{}')
        })
      }).listen(0, '127.0.0.1')
      await once(collector, 'listening')
      const collectorAddress = collector.address()
      if (!collectorAddress || typeof collectorAddress === 'string') expect.unreachable('Missing collector TCP address')
      const masterKey = Buffer.alloc(32, 44)
      const database = identityDatabase(pool, ['migrations', 'outbox', 'jobs', 'tenancy', 'plugins'])
      const apiQueue = new PostgresJobQueue(url, () => {})
      const workerQueue = new PostgresJobQueue(url, () => {})
      const setupKey = Buffer.alloc(32, 17).toString('base64url')
      const config = { publicUrl: 'https://configured.example.test', database: { url, platformUrl: url },
        storage: { default: 'local' }, masterKey: masterKey.toString('base64'), plugins,
        telemetry: { otlpEndpoint: `http://127.0.0.1:${collectorAddress.port}` } }
      const name = `${installation.id}/email`
      const secrets = new SecretStore(database, new SecretKeyRing(1, [{ version: 1, key: masterKey }]))
      const address = { tenantId: null, owner: installation.id, name: 'installation-settings' } as const
      const notificationChannel = { name, async resolveConfig() {
        const value = await secrets.get(address)
        return value === null ? undefined : JSON.parse(value) as unknown
      } }
      const firstSettings = { from: 'worker@example.test' }
      const updatedSettings = { from: 'updated-worker@example.test' }
      const updateSettings = (settings: { readonly from: string }) => secrets.put(address, JSON.stringify(settings))
      const closeApi = vi.fn(() => apiQueue.close())
      const closeWorker = vi.fn(() => workerQueue.close())
      const options = { directory, database, installationPool: pool, subscribe: postgresOutboxSubscriber(url),
        corePackages: new Map(pluginsWithMagic.map(plugin => [plugin.id, plugin.package])), hookLogger: { warn() {}, error() {} } }
      const http = { hostname: '127.0.0.1', port: 0, adminDirectory: directory, setupKeyDigest: createHash('sha256').update(setupKey).digest(),
        browserDirectory: fileURLToPath(new URL('../../../apps/server/dist/browser-assets/', import.meta.url)) }
      const api = await startConfiguredServer({ ...options, config: { ...config, mode: 'api' }, http,
        queue: apiQueue, closeInfrastructure: closeApi, platformNotificationChannel: notificationChannel })
      try {
        await pool.query('GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA pgboss TO wrongform_platform')
        const worker = await startConfiguredServer({ ...options, config: { ...config, mode: 'worker' },
          queue: workerQueue, closeInfrastructure: closeWorker, platformNotificationChannel: notificationChannel })
        try {
          expect(worker.address).toBeNull()
          const base = `http://127.0.0.1:${api.address?.port ?? expect.unreachable('Missing API listener')}`
          const request = (path: string, init?: RequestInit) => fetch(base + path, init)
          const providers = '/api/v1/auth/providers'
          const live = await request('/healthz')
          expect(live.status).toBe(200)
          expect(live.headers.get('cache-control')).toBe('no-store')
          expect(await live.json()).toEqual({ status: 'ok' })
          expect(await (await request('/readyz')).json()).toEqual({ status: 'ready' })
          expect(await pool.query('SELECT locale, count(*)::int AS count FROM core.templates WHERE tenant_id IS NULL GROUP BY locale ORDER BY locale'))
            .toEqual([{ locale: 'en', count: 10 }, { locale: 'tr', count: 10 }])
          const advertised = await request(providers)
          expect(advertised.status).toBe(200)
          expect(advertised.headers.get('cache-control')).toBe('no-store')
          expect(await advertised.json()).toEqual({ providers: ['password'] })
          expect((await request(providers + '?tenant=INVALID')).status).toBe(422)
          const adminPage = await request('/admin/settings/members', { headers: { accept: 'text/html' } })
          expect(adminPage.status).toBe(200)
          expect(await adminPage.text()).toMatch(/type="importmap".*Configured admin/su)
          expect(await (await request('/api/v1/openapi.json')).json()).toMatchObject({ paths: {
            '/api/platform/v1/jobs': expect.any(Object), '/api/v1/tenant/usage': expect.any(Object),
            '/api/v1/api-keys': expect.any(Object), '/api/v1/workspaces': expect.any(Object), '/api/v1/plugins': expect.any(Object),
            '/api/v1/templates': expect.any(Object), '/api/v1/templates/{id}': expect.any(Object),
          } })

          const body = (payload: object, headers: Record<string, string> = {}): RequestInit => ({ method: 'POST',
            headers: { ...headers, 'content-type': 'application/json' }, body: JSON.stringify(payload) })
          const owner = newId('usr')
          const password = 'configured test password'
          const adminEmail = 'admin@example.test'
          expect((await request('/api/v1/setup', body({ email: adminEmail, name: 'Admin', password,
            publicUrl: 'https://installed.example.test' }, { 'X-WF-Setup-Key': setupKey }))).status).toBe(204)
          const [admin] = await pool.query('SELECT id FROM core.users WHERE email = $1', [adminEmail])
          if (typeof admin?.id !== 'string') expect.unreachable('Missing installation administrator')
          await pool.query(`INSERT INTO core.users (id, name, email, password_hash) VALUES
            ($1, 'Owner', 'owner@example.test', $2)`, [owner, await hashPassword(password)])
          const sessions = createIdentitySessions(database, { masterKey })
          const platform = await sessions.issue(admin.id, { mfaSatisfied: true })
          const platformHeaders = { cookie: sessionCookies(platform).map(cookie => cookie.split(';', 1)[0]).join('; '), 'x-wf-csrf': platform.csrfToken }
          expect((await request('/api/platform/v1/health', { headers: platformHeaders })).status).toBe(200)
          const plans = { members: 4, forms: null, submissionsPerMonth: null, storageBytes: null, aiTokensPerMonth: null, customDomains: null }
          expect((await request('/api/platform/v1/plans', body({ id: 'demo', name: 'Demo', limits: plans }, platformHeaders))).status).toBe(201)
          const created = await request('/api/platform/v1/tenants', body({ slug: 'demo', name: 'Demo', planId: 'demo', ownerUserId: owner }, platformHeaders))
          expect(created.status).toBe(201)
          const [tenant] = await pool.query(`SELECT id FROM core.tenants WHERE slug = 'demo'`)
          const login = await request('/api/v1/auth/login', body({ email: 'owner@example.test', password }))
          expect(login.status).toBe(200)
          const primary = readIdentityCookies(login)
          const primaryHeaders = { cookie: primary.cookie, 'x-wf-csrf': primary.csrf }
          const withoutFactor = await request('/api/v1/session/switch-tenant', body({ tenantId: tenant?.id }, primaryHeaders))
          expect(withoutFactor.status).toBe(403)
          expect(await withoutFactor.json()).toMatchObject({ code: 'auth.tenant_mfa_required' })
          const enrollment = await request('/api/v1/me/totp', { method: 'POST', headers: primaryHeaders })
          expect(enrollment.status).toBe(200)
          const { secret } = v.object({ secret: v.string() }).parse(await enrollment.json())
          const enrolled = await request('/api/v1/auth/mfa/totp/confirm',
            body({ code: authenticatorCode(secret, await freshAuthenticatorCounter()) }, primaryHeaders))
          expect(enrolled.status).toBe(200)
          const { cookie, csrf } = readIdentityCookies(enrolled)
          const tenantHeaders = { cookie, 'x-wf-csrf': csrf }
          expect((await request('/api/v1/session/switch-tenant', body({ tenantId: tenant?.id }, tenantHeaders))).status).toBe(204)
          expect(await (await request('/api/v1/tenant/usage', { headers: tenantHeaders })).json()).toMatchObject({ limits: plans, usage: { members: 1 } })
          expect(await (await request('/api/v1/plugins', { headers: tenantHeaders })).json()).toMatchObject({ items: [
            { id: 'auth-password', configuredEnabled: false }, { id: 'auth-totp', configuredEnabled: false },
            { id: installation.id, configuredEnabled: false },
          ] })
          const mfaPolicy = await request('/api/v1/tenant/mfa-policy', { headers: tenantHeaders })
          expect(await mfaPolicy.clone().json()).toMatchObject({ requirement: { requiredForRoles: ['owner', 'admin'] } })
          const relaxed = await request('/api/v1/tenant/mfa-policy', { method: 'PUT',
            headers: { ...tenantHeaders, 'content-type': 'application/json', 'if-match': mfaPolicy.headers.get('etag') ?? '' },
            body: JSON.stringify({ requirement: 'optional', methods: ['totp', 'passkey'] }) })
          expect(relaxed.status, await relaxed.clone().text()).toBe(200)
          const [viewer] = await pool.query(`SELECT id FROM core.roles WHERE tenant_id = $1 AND key = 'viewer'`, [String(tenant?.id)])
          const invite = body({ email: 'invitee@example.test', roleId: viewer?.id }, { ...tenantHeaders, 'idempotency-key': 'first-invite' })
          expect((await request('/api/v1/members', invite)).status).toBe(503)
          expect(await pool.query("SELECT id FROM core.users WHERE email = 'invitee@example.test'")).toEqual([])
          await updateSettings(firstSettings)
          const accepted = await request('/api/v1/members', invite)
          expect(accepted.status).toBe(201)
          const invitation: unknown = await accepted.json()
          await vi.waitFor(async () => expect(await readNotifications()).toEqual([{
            message: { to: 'invitee@example.test', locale: 'en', template: 'invite',
              data: { url: expect.stringMatching(/^https:\/\/installed\.example\.test\/admin\/invitations\/accept#/u), tenantName: 'Demo' } },
            config: firstSettings, tenantId: null,
          }]), { timeout: 7_000, interval: 50 })
          await updateSettings({ from: 'invalid-address' })
          const replayed = await request('/api/v1/members', invite)
          expect(replayed.status).toBe(201)
          expect(await replayed.json()).toEqual(invitation)
          await updateSettings(firstSettings)
          expect(await (await request('/api/v1/tenant/usage', { headers: tenantHeaders })).json()).toMatchObject({ usage: { members: 2 } })

          const [removed] = await pool.query(`DELETE FROM core.schema_migrations WHERE owner = 'core' AND name = '0014_tenant_invitations.sql' RETURNING checksum`)
          if (typeof removed?.checksum !== 'string') expect.unreachable('Missing migration fixture')
          try {
            const unready = await request('/api/platform/v1/health', { headers: platformHeaders })
            expect(unready.status).toBe(503)
            expect(await unready.json()).toEqual({ status: 'not_ready', checks: { postgres: 'ready', migrations: 'not_ready', criticalPlugins: 'ready' } })
          } finally {
            await pool.query(`INSERT INTO core.schema_migrations (owner, name, checksum) VALUES ('core', '0014_tenant_invitations.sql', $1)`, [removed.checksum])
          }

          await worker.stop()
          const noNotifyQueue = new PostgresJobQueue(url, () => {})
          const noNotify = await startConfiguredServer({ ...options, config, http,
            queue: noNotifyQueue, closeInfrastructure: () => noNotifyQueue.close() })
          try {
            const endpoint = `http://127.0.0.1:${noNotify.address?.port ?? expect.unreachable('Missing API listener')}/api/v1`
            const unavailableOwner = await fetch(new URL('/api/platform/v1/tenants', endpoint), body({
              slug: 'unavailable-owner', name: 'Unavailable owner', planId: 'demo', ownerEmail: 'pending@example.test',
            }, platformHeaders))
            expect(unavailableOwner.status).toBe(503)
            expect(await unavailableOwner.json()).toMatchObject({ code: 'plugin.unavailable' })
            expect(await pool.query("SELECT id FROM core.tenants WHERE slug = 'unavailable-owner'")).toEqual([])
            expect(await pool.query("SELECT id FROM core.users WHERE email = 'pending@example.test'")).toEqual([])
            const unavailable = await fetch(`${endpoint}/members`, body({ email: 'another@example.test', roleId: viewer?.id }, tenantHeaders))
            expect(unavailable.status).toBe(503)
            expect(await unavailable.json()).toMatchObject({ code: 'plugin.unavailable' })
            const link = (await readNotifications())[0]?.message.data.url
            if (typeof link !== 'string') expect.unreachable('Missing delivered link')
            const token = new URL(link).hash.slice(1)
            expect((await fetch(`${endpoint}/invitations/accept`, { method: 'POST', headers: { authorization: `Bearer ${token}` } })).status).toBe(204)

            expect((await request('/api/v1/members', body({ email: 'another@example.test', roleId: viewer?.id }, tenantHeaders))).status).toBe(201)
            await vi.waitFor(async () => {
              expect(await pool.query(`
                SELECT d.status, d.attempt FROM core.memberships m
                JOIN core.event_deliveries d ON d.tenant_id = m.tenant_id AND d.event_id = m.invite_delivery->>'eventId'
                WHERE m.tenant_id = $1 AND m.invite_delivery IS NOT NULL
              `, [String(tenant?.id)])).toEqual([{ status: 'retry_wait', attempt: 2 }])
            }, { timeout: 5_000, interval: 50 })
          } finally { await noNotify.stop() }

          const restartedWorkerQueue = new PostgresJobQueue(url, () => {})
          const restartedWorker = await startConfiguredServer({ ...options, config: { ...config, mode: 'worker', plugins: pluginsWithMagic },
            queue: restartedWorkerQueue, closeInfrastructure: () => restartedWorkerQueue.close(), platformNotificationChannel: notificationChannel })
          try {
            const restartedApiQueue = new PostgresJobQueue(url, () => {})
            const restartedApi = await startConfiguredServer({ ...options, config: { ...config, mode: 'api', plugins: pluginsWithMagic },
              http, queue: restartedApiQueue, closeInfrastructure: () => restartedApiQueue.close(), platformNotificationChannel: notificationChannel })
            try {
              const endpoint = `http://127.0.0.1:${restartedApi.address?.port ?? expect.unreachable('Missing restarted API listener')}`
              await updateSettings({ from: 'invalid-address' })
              expect(await (await fetch(endpoint + providers)).json()).toEqual({ providers: ['password'] })
              expect((await fetch(endpoint + '/api/v1/auth/magic-link', body({ email: 'owner@example.test' }))).status).toBe(503)
              await updateSettings(updatedSettings)
              for (const slug of ['demo', 'unregistered-tenant']) {
                expect(await (await fetch(`${endpoint}${providers}?tenant=${slug}`)).json())
                  .toEqual({ providers: ['password', 'magic-link'] })
              }
              expect((await fetch(endpoint + '/api/v1/auth/magic-link', body({ email: 'owner@example.test' }))).status).toBe(202)
              await vi.waitFor(async () => expect(await readNotifications()).toContainEqual({
                message: { to: 'owner@example.test', locale: 'en', template: 'magic-link',
                  data: { url: expect.stringMatching(/^https:\/\/installed\.example\.test\/api\/v1\/auth\/magic-link\//u) } },
                config: updatedSettings, tenantId: null,
              }), { timeout: 7_000, interval: 50 })
            } finally { await restartedApi.stop() }
          } finally { await restartedWorker.stop() }
        } finally { await Promise.all([worker.stop(), worker.stop()]) }
        expect(closeWorker).toHaveBeenCalledOnce()
      } finally { await api.stop() }
      expect(closeApi).toHaveBeenCalledOnce()
      const traces = exports.get('/v1/traces')?.join('')
      expect(traces).toContain('"name":"wf.http.getReadiness"')
      expect(traces).toContain('"name":"wf.http.requestMagicLink"')
      expect(exports.get('/v1/metrics')?.join('')).toContain('"name":"http.server.request.duration"')
      expect(traces).not.toContain('owner@example.test')
      expect(traces).not.toContain(setupKey)

      const failedQueue = new PostgresJobQueue(url, () => {})
      const closeFailed = vi.fn(() => failedQueue.close())
      await expect(startConfiguredServer({ ...options, config: { ...config, mode: 'api' },
        http: { ...http, adminDirectory: join(directory, 'absent') }, queue: failedQueue, closeInfrastructure: closeFailed,
      })).rejects.toMatchObject({ code: 'http.invalid_admin_spa' })
      expect(closeFailed).toHaveBeenCalledOnce()
    })
  } finally { await rm(directory, { recursive: true, force: true }) }
}, 30_000)

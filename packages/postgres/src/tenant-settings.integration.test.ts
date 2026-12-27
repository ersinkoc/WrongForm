import { v } from '@oxog/vld'
import {
  createApiKeyToken, createIdentitySessions, createRateLimiter, createWrongformKernel, newId, runCoreMigrations, SecretKeyRing, systemRolePermissions,
} from '@wrongform/kernel'
import {
  createHttpApp, createPlatformAuthenticator, createPlatformTenancyRoutes, createTenantAuthenticator, createTenantInvitationRoutes,
  createTenantSettingsRoutes, sessionCookies, startServer,
} from '@wrongform/server'
import { expect, test } from 'vitest'
import { identityDatabase } from './identity-test-fixture.js'
import { withTestDatabase } from './test-database.js'

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')('serves tenant settings and usage with the shared revision and invitation quota', async () => {
  await withTestDatabase(async ({ pool }) => {
    await runCoreMigrations(pool)
    const primary = newId('tnt')
    const foreign = newId('tnt')
    const owner = newId('usr')
    const admin = newId('usr')
    const viewer = newId('usr')
    const platform = newId('usr')
    const roles = { owner: newId('rol'), admin: newId('rol'), viewer: newId('rol'), foreignOwner: newId('rol') }
    const legacy = { ai: { provider: 'fixture', model: 'shared' }, branding: { logoFileId: 'fil_legacy' }, future: { feature: true } }
    await pool.query(`INSERT INTO core.plans (id, name, limits) VALUES ('starter', 'Starter', '{"members":5,"forms":12}'), ('large', 'Large', '{}')`)
    await pool.query(`INSERT INTO core.tenants (id, slug, name, status, plan_id, settings) VALUES
      ($1, 'primary', 'Primary', 'active', 'starter', jsonb_set($3::jsonb, '{future,precise}', '9007199254740993')),
      ($2, 'foreign', 'Foreign', 'active', 'large', '{}')`, [primary, foreign, legacy])
    for (const [id, name, isPlatformAdmin] of [[owner, 'owner', false], [admin, 'admin', false], [viewer, 'viewer', false], [platform, 'platform', true]] as const) {
      await pool.query('INSERT INTO core.users (id, name, email, is_platform_admin) VALUES ($1, $2, $3, $4)', [id, name, `${name}@example.test`, isPlatformAdmin])
    }
    for (const [scope, userId, roleId, role] of [
      [primary, owner, roles.owner, 'owner'], [primary, admin, roles.admin, 'admin'],
      [primary, viewer, roles.viewer, 'viewer'], [foreign, owner, roles.foreignOwner, 'owner'],
    ] as const) {
      await pool.query(`INSERT INTO core.roles (id, tenant_id, key, name, permissions, is_system) VALUES ($1, $2, $3, $3, $4, true)`,
        [roleId, scope, role, systemRolePermissions[role]])
      await pool.query(`INSERT INTO core.memberships (id, tenant_id, user_id, role_id, status) VALUES ($1, $2, $3, $4, 'active')`,
        [newId('mem'), scope, userId, roleId])
    }
    for (const [name, status, interval] of [
      ['pending', 'invited', '1 hour'], ['expired', 'invited', '-1 hour'], ['removed', 'removed', '1 hour'],
    ] as const) {
      const userId = newId('usr')
      await pool.query('INSERT INTO core.users (id, name, email) VALUES ($1, $2, $3)', [userId, name, `${name}@example.test`])
      await pool.query(`INSERT INTO core.memberships (id, tenant_id, user_id, role_id, status, invite_token_hash, invite_expires_at)
        VALUES ($1, $2, $3, $4, $5, CASE WHEN $5 = 'invited' THEN repeat('d', 64) END,
          CASE WHEN $5 = 'invited' THEN statement_timestamp() + $6::interval END)`, [newId('mem'), primary, userId, roles.viewer, status, interval])
    }
    const apiKey = createApiKeyToken(primary)
    await pool.query(`INSERT INTO core.api_keys (id, tenant_id, name, prefix, token_hash, scopes, created_by)
      VALUES ($1, $2, 'Read tenant', $3, $4, ARRAY['tenant:read'], $5)`, [newId('key'), primary, apiKey.prefix, apiKey.digest, owner])

    const database = identityDatabase(pool, ['tenancy'])
    const key = new Uint8Array(32).fill(29)
    const secretKeys = new SecretKeyRing(1, [{ version: 1, key }])
    const sessions = createIdentitySessions(database, { masterKey: key })
    const kernel = await createWrongformKernel({ directory: process.cwd(), database, plugins: [], enabledPluginIds: () => new Set(),
      hookLogger: { warn() {}, error() {} } })
    const { resolvePermissions } = kernel.authorization ?? expect.unreachable('Missing permission resolver')
    const [ownerSession, foreignSession, adminSession, viewerSession, platformSession] = await Promise.all([
      sessions.issue(owner, { mfaSatisfied: false }), sessions.issue(owner, { mfaSatisfied: false }),
      sessions.issue(admin, { mfaSatisfied: false }), sessions.issue(viewer, { mfaSatisfied: false }), sessions.issue(platform, { mfaSatisfied: true }),
    ])
    await Promise.all([
      sessions.switchTenant(ownerSession, primary), sessions.switchTenant(foreignSession, foreign),
      sessions.switchTenant(adminSession, primary), sessions.switchTenant(viewerSession, primary),
    ])
    const app = createHttpApp({
      version: '1.0.0', readiness: { postgres: () => true, migrations: () => true, criticalPlugins: () => true },
      security: { requests: kernel.requests, authenticate: createTenantAuthenticator({ database, sessions, resolvePermissions }),
        authenticatePlatform: createPlatformAuthenticator({ sessions }) },
      rateLimiter: createRateLimiter(database, { secret: key }),
      routes: [...createTenantSettingsRoutes({ kernel }), ...createPlatformTenancyRoutes({ database, kernel }), ...createTenantInvitationRoutes({ kernel, secretKeys })],
    })
    const server = await startServer({ mode: 'api', http: { app, hostname: '127.0.0.1', port: 0 }, kernel, async closeInfrastructure() {} })
    const origin = `http://127.0.0.1:${server.address?.port ?? expect.unreachable('Missing listener')}`
    const path = '/api/v1/tenant'
    const usage = `${path}/usage`
    const platformPath = `/api/platform/v1/tenants/${primary}`
    function request(url: string, { body, session = ownerSession, method = 'GET', etag, csrf = true, bearer }: {
      body?: object; session?: typeof ownerSession; method?: string; etag?: string; csrf?: boolean; bearer?: string
    } = {}) {
      return fetch(origin + url, { method, headers: {
        ...(bearer ? { authorization: `Bearer ${bearer}` } : {
          cookie: sessionCookies(session).map(cookie => cookie.split(';', 1)[0]).join('; '), ...(csrf && { 'x-wf-csrf': session.csrfToken }),
        }),
        ...(body && { 'content-type': 'application/json' }), ...(etag && { 'if-match': etag }),
      }, ...(body && { body: JSON.stringify(body) }) })
    }
    function revision(response: Response) { return response.headers.get('etag') ?? expect.unreachable('Missing tenant ETag') }
    const patch = (etag: string, body: object) => request(path, { method: 'PATCH', etag, body })

    try {
      const initial = await request(path)
      const initialTag = revision(initial)
      expect(initial.headers.get('cache-control')).toBe('no-store')
      expect(await initial.json()).toEqual({ id: primary, slug: 'primary', name: 'Primary', planId: 'starter', status: 'active',
        createdAt: expect.any(String), updatedAt: expect.any(String),
        settings: { locale: 'en', timezone: 'UTC', branding: { primary: null, primaryContrast: null } } })
      expect(revision(await request(platformPath, { session: platformSession }))).toBe(initialTag)
      expect((await request(path, { session: adminSession })).status).toBe(200)
      expect((await request(path, { session: viewerSession })).status).toBe(403)
      expect((await request(usage, { session: viewerSession })).status).toBe(403)
      expect((await request(path, { method: 'PATCH', etag: initialTag, body: { name: 'Denied' }, session: adminSession })).status).toBe(403)
      expect((await request(path, { method: 'PATCH', etag: initialTag, body: { name: 'Denied' }, csrf: false })).status).toBe(403)
      expect((await request(path, { method: 'PATCH', etag: initialTag, body: { name: 'Denied' }, bearer: apiKey.token })).status).toBe(403)
      expect((await request(path, { method: 'PATCH', body: { name: 'Missing tag' } })).status).toBe(422)
      for (const body of [{}, { settings: {} }, { settings: { branding: {} } }, { planId: 'large' }, { status: 'suspended' },
        { settings: { ui: 'blocked' } }, { settings: { timezone: '+03:00' } }, { settings: { timezone: 'Europe/Unknown' } },
        { settings: { branding: { primary: 'var(--color)' } } }, { settings: { locale: 'not_a_locale' } }]) {
        expect((await patch(initialTag, body)).status).toBe(422)
      }
      const usageResult = await request(usage, { bearer: apiKey.token })
      expect(usageResult.headers.get('cache-control')).toBe('no-store')
      expect(await usageResult.json()).toEqual({ planId: 'starter', planName: expect.any(String),
        limits: { forms: 12, members: 5, submissionsPerMonth: null, storageBytes: null, aiTokensPerMonth: null, customDomains: null },
        usage: { forms: 0, members: 4, submissionsPerMonth: 0, storageBytes: 0, aiTokensPerMonth: null, customDomains: null },
        storage: { retainedBytes: '0', reservedBytes: '0' } })
      expect(await (await request(usage, { session: foreignSession })).json()).toMatchObject({ planId: 'large', limits: { members: null }, usage: { members: 1 } })

      const versions = await Promise.all([
        patch(initialTag, { name: 'Tenant update' }),
        request(platformPath, { session: platformSession, method: 'PATCH', body: { name: 'Platform update' }, etag: initialTag }),
      ])
      expect(versions.map(response => response.status).sort()).toEqual([200, 409])
      const freshest = revision(await request(path))
      const changed = await patch(freshest, { settings: { locale: 'tr-TR', timezone: 'Europe/Istanbul', branding: { primary: '#123ABC' } } })
      expect(changed.status).toBe(200)
      const changedTag = revision(changed)
      expect(changedTag).not.toBe(freshest)
      expect(await changed.json()).toMatchObject({ settings: { locale: 'tr-TR', timezone: 'Europe/Istanbul', branding: { primary: '#123abc', primaryContrast: null } } })
      const beforeEvents = await pool.query(`SELECT type FROM core.outbox WHERE tenant_id = $1 AND type = 'tenant.updated'`, [primary])
      expect(revision(await patch(changedTag, { settings: { branding: { primary: '#123ABC' } } }))).toBe(changedTag)
      expect(await pool.query(`SELECT type FROM core.outbox WHERE tenant_id = $1 AND type = 'tenant.updated'`, [primary])).toEqual(beforeEvents)
      const overlay = await patch(changedTag, { settings: { branding: { primaryContrast: '#fff' } } })
      expect(await overlay.json()).toMatchObject({ settings: { locale: 'tr-TR', branding: { primary: '#123abc', primaryContrast: '#fff' } } })
      const resetColor = await patch(revision(overlay), { settings: { branding: { primary: null } } })
      expect(await resetColor.json()).toMatchObject({ settings: { branding: { primary: null, primaryContrast: '#fff' } } })
      const stableTag = revision(resetColor)
      const expectedSettings = { ...legacy, locale: 'tr-TR', timezone: 'Europe/Istanbul', branding: { ...legacy.branding, primary: null, primaryContrast: '#fff' } }
      const readStored = () => pool.query(`SELECT settings #- '{future,precise}' AS settings,
        settings #>> '{future,precise}' AS precise FROM core.tenants WHERE id = $1`, [primary])
      expect(await readStored()).toEqual([{ settings: expectedSettings, precise: '9007199254740993' }])
      expect(await (await request(path, { session: foreignSession })).json()).toMatchObject({ id: foreign, name: 'Foreign' })

      await pool.query(`ALTER TABLE core.outbox ADD CONSTRAINT fixture_settings_failure CHECK (type <> 'tenant.updated') NOT VALID`)
      expect((await patch(stableTag, { settings: { timezone: 'Europe/Tallinn' } })).status).toBe(500)
      expect(revision(await request(path))).toBe(stableTag)
      expect(await readStored()).toEqual([{ settings: expectedSettings, precise: '9007199254740993' }])
      await pool.query('ALTER TABLE core.outbox DROP CONSTRAINT fixture_settings_failure')

      const invite = (email: string) => request('/api/v1/members', { method: 'POST', body: { email, roleId: roles.viewer } })
      expect((await invite('one@example.test')).status).toBe(201)
      expect((await invite('two@example.test')).status).toBe(402)
      expect(await (await request(usage)).json()).toMatchObject({ usage: { members: 5 } })
      await pool.query(`UPDATE core.plans SET limits = '{"members":2}' WHERE id = 'starter'`)
      expect(await (await request(usage)).json()).toMatchObject({ limits: { members: 2 }, usage: { members: 5 } })
      const suspended = await request(platformPath, { session: platformSession, method: 'PATCH', body: { status: 'suspended' }, etag: stableTag })
      expect(suspended.status).toBe(200)
      for (const response of await Promise.all([request(path), request(usage), patch(stableTag, { name: 'Unavailable' })])) {
        expect(response.status).toBe(403)
        expect(v.object({ code: v.literal('tenant.suspended') }).safeParse(await response.json()).success).toBe(true)
      }
    } finally { await server.stop() }
  })
}, 25_000)

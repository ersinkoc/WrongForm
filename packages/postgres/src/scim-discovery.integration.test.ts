import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createRateLimiter, createWrongformKernel, issueScimCredential, revokeScimCredential, runCoreMigrations } from '@wrongform/kernel'
import { createHttpApp, createScimDiscoveryRoutes } from '@wrongform/server'
import { expect, test } from 'vitest'
import { seedRealtimeForm } from './draft-realtime-test-fixture.js'
import { installAuthPlugins, scimInstallation } from './identity-test-fixture.js'
import { withTestDatabase } from './test-database.js'

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')('loads the SCIM discovery plugin and authenticates a distinct scoped credential', async () => {
  await withTestDatabase(async ({ pool }) => {
    await runCoreMigrations(pool)
    const masterKey = Buffer.alloc(32, 54)
    const { database, tenantId, cookie } = await seedRealtimeForm(pool, masterKey)
    const [user] = await pool.query("SELECT id FROM core.users WHERE email = 'editor@example.test'")
    const actorId = typeof user?.id === 'string' ? user.id : expect.unreachable('Expected an account')
    const credential = await database.withTenant(tenantId, tx => issueScimCredential(tx, { tenantId, actorId, expiresAt: null, name: 'Directory' }))
    const directory = await mkdtemp(join(tmpdir(), 'wf-scim-discovery-'))
    try {
      await installAuthPlugins(directory, [scimInstallation])
      const kernel = await createWrongformKernel({ directory, database, plugins: [scimInstallation],
        corePackages: new Map([[scimInstallation.id, scimInstallation.package]]), hookLogger: { warn() {}, error() {} } })
      try {
        expect(kernel.plugins.status(scimInstallation.id)?.state).toBe('ready')
        const publicUrl = 'https://forms.example.test'
        const app = createHttpApp({
          version: '1.0.0', readiness: { postgres: () => true, migrations: () => true, criticalPlugins: () => true },
          rateLimiter: createRateLimiter(database, { secret: masterKey }),
          security: { requests: kernel.requests, publicUrl },
          routes: createScimDiscoveryRoutes({ publicUrl, database, kernel }),
        })
        const base = publicUrl + '/api/v1/plugins/auth-scim/v2'
        const read = (path: string, token?: string) => app.fetch(new Request(base + path, {
          headers: { cookie, ...(token && { authorization: `Bearer ${token}` }) },
        }))
        const denied = await read('/ServiceProviderConfig')
        expect(denied.status).toBe(401)
        expect(denied.headers.get('www-authenticate')).toMatch(/^Bearer/u)
        expect(await denied.json()).toMatchObject({ schemas: ['urn:ietf:params:scim:api:messages:2.0:Error'], status: '401' })
        expect((await read('/ServiceProviderConfig', credential.token.replace('wf_scim_', 'wf_live_'))).status).toBe(401)
        const config = await read('/ServiceProviderConfig', credential.token)
        expect(config.status, await config.clone().text()).toBe(200)
        expect(config.headers.get('content-type')).toBe('application/scim+json')
        expect(config.headers.get('cache-control')).toBe('no-store')
        expect(await config.json()).toMatchObject({ authenticationSchemes: [{ type: 'oauthbearertoken' }],
          meta: { location: base + '/ServiceProviderConfig' } })
        for (const resource of ['/ResourceTypes', '/Schemas']) {
          const discovery = await read(resource, credential.token)
          expect(discovery.status, await discovery.clone().text()).toBe(200)
          expect(await discovery.json()).toMatchObject({ Resources: [], totalResults: 0 })
        }
        expect((await read('/ResourceTypes/User', credential.token)).status).toBe(404)
        await database.withTenant(tenantId, tx => revokeScimCredential(tx, { tenantId, actorId }, credential.id))
        expect((await read('/ServiceProviderConfig', credential.token)).status).toBe(401)
      } finally { await kernel.stop() }
    } finally { await rm(directory, { recursive: true, force: true }) }
  })
})

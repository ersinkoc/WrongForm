import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createIdentitySessions, createWrongformKernel, defaultTenantSecurityPolicy, newId, runCoreMigrations, SecretKeyRing, SecretStore } from '@wrongform/kernel'
import { createHttpApp, createSessionAuthenticator, createTenantSsoSettingsRoutes } from '@wrongform/server'
import { expect, test } from 'vitest'
import { seedRealtimeForm } from './draft-realtime-test-fixture.js'
import { installAuthPlugins, oidcInstallation } from './identity-test-fixture.js'
import { withTestDatabase } from './test-database.js'

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')('requires a ready provider, verified domain, and safe session when enabling the organization SSO policy', async () => {
  await withTestDatabase(async ({ pool }) => {
    await runCoreMigrations(pool)
    const masterKey = Buffer.alloc(32, 54)
    const { database, tenantId, cookie, csrfToken, roleId } = await seedRealtimeForm(pool, masterKey)
    const directory = await mkdtemp(join(tmpdir(), 'wf-sso-settings-'))
    try {
      await installAuthPlugins(directory, [oidcInstallation])
      const kernel = await createWrongformKernel({ directory, database, plugins: [oidcInstallation],
        corePackages: new Map([[oidcInstallation.id, oidcInstallation.package]]), hookLogger: { warn() {}, error() {} } })
      try {
        expect(kernel.plugins.status(oidcInstallation.id)?.state).toBe('ready')
        const sessions = createIdentitySessions(database, { masterKey })
        const { resolvePermissions } = kernel.authorization ?? expect.unreachable('Expected authorization')
        const publicUrl = 'https://forms.example.test'
        const app = createHttpApp({
          version: '1.0.0', readiness: { postgres: () => true, migrations: () => true, criticalPlugins: () => true },
          security: { requests: kernel.requests, authenticate: createSessionAuthenticator({ sessions, resolvePermissions }) },
          routes: createTenantSsoSettingsRoutes({ kernel, sessions, publicUrl, platformTtlHours: 12 }),
        })
        await pool.query("UPDATE core.roles SET permissions = array_append(permissions, 'tenant:manage') WHERE tenant_id = $1 AND id = $2",
          [tenantId, roleId])
        const url = publicUrl + '/api/v1/tenant/sso-policy'
        const current = () => app.fetch(new Request(url, { headers: { cookie } }), '192.0.2.19')
        const write = (required: boolean, version: string) => app.fetch(new Request(url, {
          method: 'PUT', headers: { cookie, 'if-match': version, 'x-wf-csrf': csrfToken, 'content-type': 'application/json' },
          body: JSON.stringify({ required }),
        }), '192.0.2.19')
        const revision = async () => (await current()).headers.get('etag') ?? expect.unreachable('Expected a policy revision')
        const missing = await current()
        expect(await missing.json()).toEqual({ required: false, hasVerifiedDomain: false, hasProvider: false })
        expect((await write(true, await revision())).status).toBe(422)

        const provider = newId('oid')
        const mapping = { source: 'group', attribute: 'groups', rules: [], defaultRoleKey: 'viewer', syncOnLogin: true }
        await pool.query(`
          INSERT INTO core.oidc_providers (id,tenant_id,name,issuer,client_id,scopes,trusted_origins,claim_mapping,enabled)
          VALUES ($1,$2,'Work account','https://identity.example.test/','fixture',ARRAY['email'],'{}',$3::jsonb,true)
        `, [provider, tenantId, mapping])
        expect(await (await current()).json()).toMatchObject({ hasProvider: false })
        const keys = new SecretKeyRing(1, [{ version: 1, key: masterKey }])
        await new SecretStore(database, keys).put({ tenantId, owner: 'auth-oidc', name: provider }, 'fixture-oidc-secret')
        expect((await write(true, await revision())).status).toBe(422)
        const domain = newId('dom')
        await pool.query(`
          INSERT INTO core.tenant_domains (id,tenant_id,hostname,verification_token_hash,verified_at)
          VALUES ($1,$2,'example.test',$3,statement_timestamp())
        `, [domain, tenantId, 'a'.repeat(64)])
        const blocked = await write(true, await revision())
        expect(blocked.status).toBe(422)
        expect(await blocked.json()).toMatchObject({ code: 'validation.tenant_sso_activation_signin_required' })

        await pool.query("UPDATE core.tenant_domains SET hostname = 'directory.example.test' WHERE tenant_id = $1 AND id = $2", [tenantId, domain])
        await pool.query('UPDATE core.tenants SET security_policy = $2::jsonb WHERE id = $1',
          [tenantId, { ...defaultTenantSecurityPolicy(12), mfa: 'required', allowedMfaMethods: ['passkey'] }])
        const incompatible = await write(true, await revision())
        expect(incompatible.status).toBe(422)
        expect(await incompatible.json()).toMatchObject({ code: 'validation.tenant_mfa_sso_method' })
        await pool.query('UPDATE core.tenants SET security_policy = $2::jsonb WHERE id = $1',
          [tenantId, { ...defaultTenantSecurityPolicy(12), ipAllowlist: ['192.0.2.0/24'] }])
        const tag = await revision()
        const enabled = await write(true, tag)
        expect(enabled.status, await enabled.clone().text()).toBe(200)
        expect(await enabled.json()).toEqual({ required: true, hasVerifiedDomain: true, hasProvider: true })
        expect((await write(false, tag)).status).toBe(409)
        expect((await write(false, await revision())).status).toBe(200)
        const [policy] = await pool.query('SELECT security_policy FROM core.tenants WHERE id = $1', [tenantId])
        expect(policy?.security_policy).toMatchObject({ enforceSso: false, ipAllowlist: ['192.0.2.0/24'] })
      } finally { await kernel.stop() }
    } finally { await rm(directory, { recursive: true, force: true }) }
  })
})

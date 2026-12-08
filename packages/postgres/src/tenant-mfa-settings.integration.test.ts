import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createIdentitySessions, createIdentityTotp, createWrongformKernel, defaultTenantSecurityPolicy, runCoreMigrations, SecretKeyRing } from '@wrongform/kernel'
import { createHttpApp, createSessionAuthenticator, createTenantMfaSettingsRoutes, createTenantSessionPolicy } from '@wrongform/server'
import { expect, test } from 'vitest'
import { seedRealtimeForm } from './draft-realtime-test-fixture.js'
import { installAuthPlugins, totpInstallation } from './identity-test-fixture.js'
import { withTestDatabase } from './test-database.js'

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')('saves organization MFA with supported methods and safeguards the current administrator', async () => {
  await withTestDatabase(async ({ pool }) => {
    await runCoreMigrations(pool)
    const masterKey = Buffer.alloc(32, 54)
    const { database, tenantId, cookie, csrfToken, roleId } = await seedRealtimeForm(pool, masterKey)
    const directory = await mkdtemp(join(tmpdir(), 'wf-mfa-settings-'))
    try {
      await installAuthPlugins(directory, [totpInstallation])
      const secretKeys = new SecretKeyRing(1, [{ version: 1, key: masterKey }])
      const kernel = await createWrongformKernel({ directory, database, plugins: [totpInstallation],
        totp: createIdentityTotp(database, { masterKey, secretKeys }),
        corePackages: new Map([[totpInstallation.id, totpInstallation.package]]), hookLogger: { warn() {}, error() {} } })
      try {
        expect(kernel.plugins.status(totpInstallation.id)?.state).toBe('ready')
        const sessions = createIdentitySessions(database, { masterKey })
        const tenantSso = createTenantSessionPolicy(database)
        const { resolvePermissions } = kernel.authorization ?? expect.unreachable('Expected authorization')
        const publicUrl = 'https://forms.example.test'
        const app = createHttpApp({
          version: '1.0.0', readiness: { postgres: () => true, migrations: () => true, criticalPlugins: () => true },
          security: { requests: kernel.requests, authenticate: createSessionAuthenticator({ sessions, resolvePermissions, tenantSso }) },
          routes: createTenantMfaSettingsRoutes({ kernel, sessions, publicUrl, platformTtlHours: 12 }),
        })
        const url = publicUrl + '/api/v1/tenant/mfa-policy'
        const current = () => app.fetch(new Request(url, { headers: { cookie } }), '192.0.2.19')
        const roles = () => app.fetch(new Request(publicUrl + '/api/v1/tenant/mfa-role-options', { headers: { cookie } }), '192.0.2.19')
        const write = (value: object, version: string) => app.fetch(new Request(url, {
          method: 'PUT', headers: { cookie, 'if-match': version, 'x-wf-csrf': csrfToken, 'content-type': 'application/json' },
          body: JSON.stringify(value),
        }), '192.0.2.19')
        const revision = (result: Response) => result.headers.get('etag') ?? expect.unreachable('Expected a policy revision')
        expect((await current()).status).toBe(403)
        expect((await roles()).status).toBe(403)
        await pool.query("UPDATE core.roles SET permissions = array_append(permissions, 'tenant:manage') WHERE tenant_id = $1 AND id = $2", [tenantId, roleId])
        expect(await (await roles()).json()).toEqual({ items: [{ id: roleId, key: 'editor', name: 'Editor' }], nextCursor: null })
        const initial = await current()
        expect(await initial.json()).toEqual({ requirement: 'optional', methods: ['totp', 'passkey'], availableMethods: ['totp'] })
        const initialTag = revision(initial)
        const calls = [
          [{ requirement: 'required', methods: ['passkey'] }, 'validation.tenant_mfa_provider_required'],
          [{ requirement: { requiredForRoles: ['missing'] }, methods: ['totp'] }, 'validation.tenant_mfa_role'],
          [{ requirement: { requiredForRoles: ['editor'] }, methods: ['totp'] }, 'validation.tenant_mfa_activation_signin_required'],
        ] as const
        for (const [value, code] of calls) {
          const denied = await write(value, initialTag)
          expect(denied.status, await denied.clone().text()).toBe(422)
          expect(await denied.json()).toMatchObject({ code })
        }
        await pool.query("UPDATE core.sessions SET mfa_verified_at = statement_timestamp(), mfa_method = 'totp' WHERE active_tenant_id = $1", [tenantId])
        await pool.query('UPDATE core.tenants SET security_policy = $2::jsonb WHERE id = $1',
          [tenantId, { ...defaultTenantSecurityPolicy(12), enforceSso: true, ipAllowlist: ['192.0.2.0/24'], apiKeyMaxDays: 60 }])
        const tag = revision(await current())
        const incompatible = await write({ requirement: 'required', methods: ['passkey'] }, tag)
        expect(await incompatible.json()).toMatchObject({ code: 'validation.tenant_mfa_sso_method' })
        const enabled = await write({ requirement: { requiredForRoles: ['editor'] }, methods: ['totp'] }, tag)
        expect(enabled.status, await enabled.clone().text()).toBe(200)
        expect(await enabled.json()).toMatchObject({ requirement: { requiredForRoles: ['editor'] }, methods: ['totp'] })
        expect((await write({ requirement: 'optional', methods: ['totp'] }, tag)).status).toBe(409)
        expect((await current()).status).toBe(200)
        const [policy] = await pool.query('SELECT security_policy FROM core.tenants WHERE id = $1', [tenantId])
        expect(policy?.security_policy).toMatchObject({ enforceSso: true, ipAllowlist: ['192.0.2.0/24'], apiKeyMaxDays: 60 })
      } finally { await kernel.stop() }
    } finally { await rm(directory, { recursive: true, force: true }) }
  })
})

import { v } from '@oxog/vld'
import { claimScimCredential, createIdentitySessions, createWrongformKernel, newId, runCoreMigrations, SecretKeyRing } from '@wrongform/kernel'
import { createHttpApp, createScimCredentialSettingsRoutes, createSessionAuthenticator, sessionCookies } from '@wrongform/server'
import { expect, test } from 'vitest'
import { seedRealtimeForm } from './draft-realtime-test-fixture.js'
import { withTestDatabase } from './test-database.js'

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')('manages directory credentials through an authorized organization session', async () => {
  await withTestDatabase(async ({ pool }) => {
    await runCoreMigrations(pool)
    const masterKey = Buffer.alloc(32, 63)
    const { database, tenantId, cookie, csrfToken, roleId } = await seedRealtimeForm(pool, masterKey)
    const [user] = await pool.query("SELECT id FROM core.users WHERE email = 'editor@example.test'")
    const userId = typeof user?.id === 'string' ? user.id : expect.unreachable('Expected an account')
    const sessions = createIdentitySessions(database, { masterKey })
    const keys = new SecretKeyRing(1, [{ version: 1, key: masterKey }])
    const kernel = await createWrongformKernel({ directory: process.cwd(), database, plugins: [], hookLogger: { warn() {}, error() {} } })
    try {
      const { resolvePermissions } = kernel.authorization ?? expect.unreachable('Expected authorization')
      const origin = 'https://forms.example.test'
      const app = createHttpApp({
        version: '1.0.0', readiness: { postgres: () => true, migrations: () => true, criticalPlugins: () => true },
        security: { requests: kernel.requests, authenticate: createSessionAuthenticator({ sessions, resolvePermissions }) },
        routes: createScimCredentialSettingsRoutes(kernel, keys),
      })
      const url = origin + '/api/v1/tenant/scim-credentials'
      const listing = (session = cookie) => app.fetch(new Request(url, { headers: { cookie: session } }))
      const create = (name = 'Corporate directory', csrf = csrfToken, extra?: { createdBy: string }) => app.fetch(new Request(url, {
        method: 'POST', headers: { cookie, 'x-wf-csrf': csrf, 'content-type': 'application/json', 'idempotency-key': 'directory-credential-1' },
        body: JSON.stringify({ name, ...extra }),
      }))
      expect((await listing()).status).toBe(403)
      expect((await create()).status).toBe(403)
      await pool.query("UPDATE core.roles SET permissions = array_append(permissions, 'tenant:manage') WHERE tenant_id = $1 AND id = $2", [tenantId, roleId])
      expect((await create('Corporate directory', 'invalid')).status).toBe(403)
      expect((await create('Corporate directory', csrfToken, { createdBy: newId('usr') })).status).toBe(422)
      const created = await create()
      expect(created.status, await created.clone().text()).toBe(201)
      expect(created.headers.get('cache-control')).toBe('no-store')
      const { credential, token } = v.strictObject({
        credential: v.object({ id: v.string() }).passthrough(), token: v.string(),
      }).parse(await created.json())
      expect(token).toMatch(/^wf_scim_/u)
      expect(credential).toEqual({
        id: credential.id, name: 'Corporate directory', prefix: expect.any(String), createdBy: userId,
        createdAt: expect.any(String), expiresAt: null, lastUsedAt: null, revokedAt: null,
      })
      expect(await (await create()).json()).toEqual({ credential, token })
      expect((await create('Conflicting request')).status).toBe(409)
      const page = await (await listing()).json()
      expect(page).toEqual({ items: [credential], nextCursor: null })
      expect(JSON.stringify(page)).not.toContain(token)
      const audit = await pool.query("SELECT data FROM core.audit_log WHERE tenant_id = $1 AND action = 'scim.credential_created'", [tenantId])
      expect(audit).toEqual([{ data: {} }])
      const [replay] = await pool.query("SELECT response FROM core.tenant_creation_requests WHERE tenant_id = $1 AND operation = 'scim.credential.create'", [tenantId])
      expect(replay?.response).toMatchObject({ credential, wrapped: { ciphertext: expect.any(String), keyVersion: 1 } })
      expect(JSON.stringify(replay)).not.toContain(token)

      const otherTenant = newId('tnt')
      const otherRole = newId('rol')
      await pool.query("INSERT INTO core.tenants (id,slug,name,status,plan_id) VALUES ($1,'other-directory','Other directory','active','realtime-test')", [otherTenant])
      await pool.query("INSERT INTO core.roles (id,tenant_id,key,name,permissions) VALUES ($1,$2,'owner','Owner',ARRAY['tenant:manage'])", [otherRole, otherTenant])
      await pool.query("INSERT INTO core.memberships (id,tenant_id,user_id,role_id,status) VALUES ($1,$2,$3,$4,'active')", [newId('mem'), otherTenant, userId, otherRole])
      const other = await sessions.issue(userId, { mfaSatisfied: false })
      await sessions.switchTenant(other, otherTenant)
      const otherCookie = sessionCookies(other).map(value => value.split(';', 1)[0]).join('; ')
      expect(await (await listing(otherCookie)).json()).toEqual({ items: [], nextCursor: null })
      const revoke = (session: string, csrf: string) => app.fetch(new Request(`${url}/${credential.id}`, {
        method: 'DELETE', headers: { cookie: session, 'x-wf-csrf': csrf },
      }))
      const claim = () => database.withTenant(tenantId, tx => claimScimCredential(tx, token))
      expect((await revoke(otherCookie, other.csrfToken)).status).toBe(204)
      expect(await claim()).toEqual({ id: credential.id, tenantId })
      expect((await revoke(cookie, csrfToken)).status).toBe(204)
      expect(await claim()).toBeNull()
      expect(await (await listing()).json()).toMatchObject({
        items: [{ id: credential.id, lastUsedAt: expect.any(String), revokedAt: expect.any(String) }],
      })
    } finally { await kernel.stop() }
  })
})

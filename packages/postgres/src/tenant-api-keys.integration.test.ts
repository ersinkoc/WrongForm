import { createHash } from 'node:crypto'
import { v } from '@oxog/vld'
import { createIdentitySessions, createWrongformKernel, newId, runCoreMigrations, SecretKeyRing, systemRolePermissions } from '@wrongform/kernel'
import { createHttpApp, createTenantApiKeyPolicyRoutes, createTenantApiKeyRoutes, createTenantAuthenticator, createTenantRoleRoutes, sessionCookies, startServer } from '@wrongform/server'
import { expect, test } from 'vitest'
import { identityDatabase } from './identity-test-fixture.js'
import { withTestDatabase } from './test-database.js'

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')('issues tenant keys, protects their replay and resolves the current effective scopes', async () => {
  await withTestDatabase(async ({ pool }) => {
    await runCoreMigrations(pool)
    const owner = newId('usr')
    const limited = newId('usr')
    const first = newId('tnt')
    const second = newId('tnt')
    const ownerRole = newId('rol')
    await pool.query(`INSERT INTO core.users (id, name, email) VALUES
      ($1, 'Owner', 'owner@example.test'), ($2, 'Limited', 'limited@example.test')`, [owner, limited])
    await pool.query(`INSERT INTO core.plans (id, name, limits) VALUES ('starter', 'Starter', '{}')`)
    for (const [scope, slug] of [[first, 'first'], [second, 'second']] as const) {
      await pool.query(`INSERT INTO core.tenants (id, slug, name, status, plan_id) VALUES ($1, $2, $2, 'active', 'starter')`, [scope, slug])
      for (const [user, role, key, permissions] of [
        [owner, scope === first ? ownerRole : newId('rol'), 'owner', systemRolePermissions.owner],
        [limited, newId('rol'), 'limited', ['apikeys:manage', 'forms:read']],
      ] as const) {
        await pool.query('INSERT INTO core.roles (id, tenant_id, key, name, permissions) VALUES ($1, $2, $3, $3, $4)', [role, scope, key, permissions])
        await pool.query(`INSERT INTO core.memberships (id, tenant_id, user_id, role_id, status)
          VALUES ($1, $2, $3, $4, 'active')`, [newId('mem'), scope, user, role])
      }
    }
    const database = identityDatabase(pool)
    const kernel = await createWrongformKernel({
      directory: process.cwd(), database, plugins: [], enabledPluginIds: () => new Set(), hookLogger: { warn() {}, error() {} },
    })
    const { resolvePermissions } = kernel.authorization ?? expect.unreachable('Missing permission resolver')
    const masterKey = new Uint8Array(32).fill(25)
    const secretKeys = new SecretKeyRing(1, [{ version: 1, key: masterKey }])
    const sessions = createIdentitySessions(database, { masterKey })
    async function signIn(userId: string, tenantId: string) {
      const session = await sessions.issue(userId, { mfaSatisfied: false })
      await sessions.switchTenant(session, tenantId)
      return session
    }
    const [primary, foreign, limitedSession] = await Promise.all([signIn(owner, first), signIn(owner, second), signIn(limited, first)])
    const app = createHttpApp({
      version: '1.0.0', readiness: { postgres: () => true, migrations: () => true, criticalPlugins: () => true },
      security: { requests: kernel.requests, authenticate: createTenantAuthenticator({ database, sessions, resolvePermissions }) },
      routes: [...createTenantApiKeyRoutes({ kernel, secretKeys }), ...createTenantApiKeyPolicyRoutes(kernel, 12), ...createTenantRoleRoutes({ kernel }), {
        path: '/api/v1/fixture-key', method: 'post', operationId: 'checkKeyScope', summary: 'Read verified API key scope',
        authentication: 'required', responses: { 200: { description: 'Verified scope' } },
        handler() {
          const { actor, permissions, tenantId } = kernel.requests.require()
          return Response.json({ actor, tenantId, scopes: [...permissions.tenant].sort(), workspaces: permissions.workspaces.size })
        },
      }],
    })
    const server = await startServer({ mode: 'api', http: { app, hostname: '127.0.0.1', port: 0 }, kernel, async closeInfrastructure() {} })
    const base = `http://127.0.0.1:${server.address?.port ?? expect.unreachable('Missing listener')}/api/v1`
    function request(path: string, { method = 'GET', body, session, bearer, replayKey, etag }: {
      method?: string; body?: object; session?: typeof primary; bearer?: string; replayKey?: string; etag?: string
    } = {}) {
      return fetch(base + path, {
        method, headers: {
          ...(session && { cookie: sessionCookies(session).map(cookie => cookie.split(';', 1)[0]).join('; '), 'x-wf-csrf': session.csrfToken }),
          ...(bearer && { authorization: `Bearer ${bearer}` }), ...(body && { 'content-type': 'application/json' }),
          ...(replayKey && { 'idempotency-key': replayKey }), ...(etag && { 'if-match': etag }),
        },
        ...(body && { body: JSON.stringify(body) }),
      })
    }
    try {
      const keysPath = '/api-keys'
      const payload = { name: 'Integration', scopes: ['apikeys:manage', 'forms:read', 'forms:edit', 'roles:manage'] }
      expect((await request(keysPath, { method: 'POST', body: payload, session: limitedSession })).status).toBe(403)
      expect((await request(keysPath, { method: 'POST', body: { ...payload, expiresAt: '2000-01-01T00:00:00Z' }, session: primary })).status).toBe(422)
      expect((await request(keysPath, { method: 'POST', body: { ...payload, createdBy: limited }, session: primary })).status).toBe(422)
      const issue = () => request(keysPath, { method: 'POST', body: payload, session: primary, replayKey: 'create-fixture-key' })
      const created = await Promise.all([issue(), issue()])
      expect(created.map(response => response.status)).toEqual([201, 201])
      const [result, replay]: unknown[] = await Promise.all(created.map(response => response.json()))
      expect(replay).toEqual(result)
      if (!result || typeof result !== 'object' || !('token' in result) || typeof result.token !== 'string' ||
          !('key' in result) || !result.key || typeof result.key !== 'object' || !('id' in result.key) || typeof result.key.id !== 'string') {
        expect.unreachable('Missing issued key')
      }
      const { token, key: { id } } = result
      const keyId = id
      expect(token).toMatch(/^wf_live_[A-Za-z0-9_-]{43}\.tnt_/u)
      expect(result).toEqual({
        key: {
          id: keyId, name: payload.name, prefix: token.slice(0, 12), scopes: [...payload.scopes].sort(), createdBy: owner,
          createdAt: expect.any(String), expiresAt: null, lastUsedAt: null, revokedAt: null,
        },
        token,
      })
      expect(await pool.query('SELECT token_hash, prefix FROM core.api_keys WHERE tenant_id = $1 AND id = $2', [first, keyId]))
        .toEqual([{ token_hash: createHash('sha256').update(token).digest('hex'), prefix: token.slice(0, 12) }])
      const stored = await pool.query(`SELECT response FROM core.tenant_creation_requests WHERE tenant_id = $1 AND operation = 'apikey.create'`, [first])
      expect(stored).toMatchObject([{ response: { wrapped: { keyVersion: 1, ciphertext: expect.any(String) } } }])
      expect(JSON.stringify(stored)).not.toContain(token)
      const list = await request(keysPath, { session: primary })
      expect(await list.json()).toEqual({ items: [result.key], nextCursor: null })
      expect(await (await request(keysPath, { session: foreign })).json()).toEqual({ items: [], nextCursor: null })

      const policyPath = '/tenant/api-key-policy'
      const setCap = (maxDays: number | null, etag: string) => request(policyPath, { method: 'PUT', session: primary, body: { maxDays }, etag })
      expect((await request(policyPath, { session: limitedSession })).status).toBe(403)
      expect((await request(policyPath, { bearer: token })).status).toBe(403)
      const beforeCap = await request(policyPath, { session: primary })
      expect(await beforeCap.json()).toEqual({ maxDays: null })
      const beforeTag = beforeCap.headers.get('etag') ?? expect.unreachable('Expected a policy revision')
      await pool.query("UPDATE core.api_keys SET created_at = statement_timestamp() - interval '3 days' WHERE id = $1", [keyId])
      const capped = await setCap(2, beforeTag)
      expect(capped.status, await capped.clone().text()).toBe(200)
      expect(await capped.json()).toEqual({ maxDays: 2 })
      const currentTag = capped.headers.get('etag') ?? expect.unreachable('Expected a new policy revision')
      expect((await setCap(null, beforeTag)).status).toBe(409)
      expect((await request('/fixture-key', { method: 'POST', bearer: token })).status).toBe(401)
      const expiry = new Date(Date.now() + 3 * 86_400_000).toISOString()
      const tooLong = await request(keysPath, { method: 'POST', body: { ...payload, expiresAt: expiry }, session: primary })
      expect(tooLong.status).toBe(422)
      const issued = await request(keysPath, { method: 'POST', body: { ...payload, name: 'Bounded', scopes: ['forms:read'] }, session: primary })
      expect(issued.status, await issued.clone().text()).toBe(201)
      const bounded = v.object({ key: v.object({ createdAt: v.string(), expiresAt: v.string() }), token: v.string() }).parse(await issued.json())
      const lifetime = Date.parse(bounded.key.expiresAt) - Date.parse(bounded.key.createdAt)
      expect(lifetime).toBe(2 * 86_400_000)
      expect((await request('/fixture-key', { method: 'POST', bearer: bounded.token })).status).toBe(200)
      expect((await setCap(null, currentTag)).status).toBe(200)
      expect((await request('/fixture-key', { method: 'POST', bearer: token })).status).toBe(401)
      await pool.query('UPDATE core.api_keys SET created_at = statement_timestamp(), expires_at = NULL WHERE id = $1', [keyId])

      const verify = (bearer = token, session?: typeof primary) =>
        request('/fixture-key', { method: 'POST', bearer, ...(session && { session }) })
      const accepted = await verify()
      expect(accepted.status).toBe(200)
      expect(await accepted.json()).toEqual({ actor: { kind: 'apiKey', id: keyId }, tenantId: first, scopes: [...payload.scopes].sort(), workspaces: 0 })
      expect((await verify(token.replace(first, second))).status).toBe(401)
      expect((await verify('invalid', primary)).status).toBe(401)
      expect((await request(keysPath, { bearer: token })).status).toBe(403)
      expect((await request('/roles', { bearer: token })).status).toBe(200)
      expect(await pool.query('SELECT last_used_at FROM core.api_keys WHERE id = $1', [keyId])).toEqual([{ last_used_at: expect.any(Date) }])
      await pool.query(`UPDATE core.roles SET permissions = array_remove(array_remove(permissions, 'forms:edit'), 'roles:manage') WHERE id = $1`, [ownerRole])
      expect(await (await verify()).json()).toMatchObject({ scopes: ['apikeys:manage', 'forms:read'] })
      expect((await request('/roles', { bearer: token })).status).toBe(403)
      await pool.query(`UPDATE core.tenants SET status = 'suspended' WHERE id = $1`, [first])
      const suspended = await verify()
      expect(suspended.status).toBe(403)
      expect(await suspended.json()).toMatchObject({ code: 'tenant.suspended' })
      await pool.query(`UPDATE core.tenants SET status = 'active' WHERE id = $1`, [first])
      await pool.query(`UPDATE core.users SET status = 'disabled' WHERE id = $1`, [owner])
      expect((await verify()).status).toBe(401)
      await pool.query(`UPDATE core.users SET status = 'active' WHERE id = $1`, [owner])
      expect((await request(keysPath, { session: primary })).status).toBe(401)
      expect((await request(keysPath, { session: foreign })).status).toBe(401)
      const [reactivated, reactivatedForeign] = await Promise.all([signIn(owner, first), signIn(owner, second)])
      await pool.query(`UPDATE core.api_keys SET expires_at = clock_timestamp() - interval '1 second' WHERE id = $1`, [keyId])
      expect((await verify()).status).toBe(401)
      await pool.query('UPDATE core.api_keys SET expires_at = NULL WHERE id = $1', [keyId])
      expect((await request(`${keysPath}/${keyId}`, { method: 'DELETE', session: reactivatedForeign })).status).toBe(404)
      await pool.query(`ALTER TABLE core.outbox ADD CONSTRAINT fixture_api_key_failure CHECK (type <> 'apikey.revoked')`)
      expect((await request(`${keysPath}/${keyId}`, { method: 'DELETE', session: reactivated })).status).toBe(500)
      expect((await verify()).status).toBe(200)
      await pool.query('ALTER TABLE core.outbox DROP CONSTRAINT fixture_api_key_failure')
      expect((await request(`${keysPath}/${keyId}`, { method: 'DELETE', session: reactivated })).status).toBe(204)
      expect((await request(`${keysPath}/${keyId}`, { method: 'DELETE', session: reactivated })).status).toBe(204)
      expect((await verify()).status).toBe(401)
      expect(await pool.query(`SELECT type, payload->'data' AS data FROM core.outbox
        WHERE tenant_id = $1 AND type LIKE 'apikey.%' AND payload->'subject'->>'id' = $2 ORDER BY type`, [first, keyId]))
        .toEqual(['apikey.created', 'apikey.revoked'].map(type => ({ type, data: { prefix: token.slice(0, 12) } })))
    } finally { await server.stop() }
  })
}, 25_000)

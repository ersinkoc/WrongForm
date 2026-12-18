import { v } from '@oxog/vld'
import {
  createApiKeyToken, createIdentitySessions, createRateLimiter, createWrongformKernel, EventDeliveries, EventProcessor, invitationDigest,
  newId, OutboxDispatcher, runCoreMigrations, SecretKeyRing, startEventWorker, systemRolePermissions,
} from '@wrongform/kernel'
import {
  createHttpApp, createTenantAuthenticator, createTenantInvitationRoutes, createTenantMemberRoutes,
  registerTenantInvitationDelivery, sessionCookies, startServer,
} from '@wrongform/server'
import { expect, test, vi } from 'vitest'
import { identityDatabase } from './identity-test-fixture.js'
import { PostgresJobQueue, postgresOutboxSubscriber } from './pg-boss.js'
import { withTestDatabase } from './test-database.js'

const resultSchema = v.strictObject({ id: v.string(), roleId: v.string(), status: v.literal('invited'), expiresAt: v.string() })
const wait = { timeout: 10_000, interval: 50 }

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')('delivers and consumes independent invitations in both organizations through pg-boss', async () => {
  await withTestDatabase(async ({ pool, url }) => {
    await runCoreMigrations(pool)
    const tenantId = newId('tnt')
    const otherTenant = newId('tnt')
    const owner = newId('usr')
    const manager = newId('usr')
    const ownerRole = newId('rol')
    const viewerRole = newId('rol')
    const foreignOwnerRole = newId('rol')
    const foreignViewerRole = newId('rol')
    const managerRole = newId('rol')
    await pool.query(`INSERT INTO core.users (id, name, email) VALUES
      ($1, 'Owner', 'owner@example.test'), ($2, 'Manager', 'manager@example.test')`, [owner, manager])
    await pool.query(`INSERT INTO core.plans (id, name, limits) VALUES ('small', 'South', '{"members": 2}'), ('large', 'North', '{}')`)
    await pool.query(`INSERT INTO core.tenants (id, slug, name, status, plan_id) VALUES
      ($1, 'south', 'South', 'active', 'small'), ($2, 'north', 'North', 'active', 'large')`, [tenantId, otherTenant])
    for (const [scope, id, key, permissions] of [
      [tenantId, ownerRole, 'owner', systemRolePermissions.owner], [tenantId, viewerRole, 'viewer', systemRolePermissions.viewer],
      [otherTenant, foreignOwnerRole, 'owner', systemRolePermissions.owner], [otherTenant, foreignViewerRole, 'viewer', systemRolePermissions.viewer],
      [otherTenant, managerRole, 'manager', [...systemRolePermissions.viewer, 'members:manage']],
    ] as const) {
      await pool.query('INSERT INTO core.roles (id, tenant_id, key, name, permissions) VALUES ($1, $2, $3, $3, $4)', [id, scope, key, permissions])
    }
    for (const [scope, user, role] of [[tenantId, owner, ownerRole], [otherTenant, owner, foreignOwnerRole], [otherTenant, manager, managerRole]] as const) {
      await pool.query(`INSERT INTO core.memberships (id, tenant_id, user_id, role_id, status) VALUES ($1, $2, $3, $4, 'active')`,
        [newId('mem'), scope, user, role])
    }
    const db = identityDatabase(pool, ['outbox'])
    const masterKey = new Uint8Array(32).fill(21)
    const secretKeys = new SecretKeyRing(1, [{ version: 1, key: masterKey }])
    const sessions = createIdentitySessions(db, { masterKey })
    const kernel = await createWrongformKernel({ directory: process.cwd(), database: db, plugins: [], enabledPluginIds: () => new Set(),
      hookLogger: { warn() {}, error() {} } })
    const { resolvePermissions } = kernel.authorization ?? expect.unreachable('Missing permission resolver')
    async function signIn(user: string, scope: string) {
      const session = await sessions.issue(user, { mfaSatisfied: false })
      await sessions.switchTenant(session, scope)
      return session
    }
    const [south, north, limited] = await Promise.all([signIn(owner, tenantId), signIn(owner, otherTenant), signIn(manager, otherTenant)])
    const sent = new Map<string, URL[]>()
    const retryAddress = 'retry@example.test'
    let firstAttempt = true
    const { consumers, outbox, local } = kernel.events
    const subscriber = registerTenantInvitationDelivery({ consumers, secretKeys, publicUrl: 'https://wrongform.example.test', notify: { async send(message) {
      expect(message.template).toBe('invite')
      expect(typeof message.to).toBe('string')
      expect(typeof message.data.url).toBe('string')
      if (typeof message.to !== 'string' || typeof message.data.url !== 'string') throw new Error('Invalid delivery')
      if (message.to === retryAddress && firstAttempt) {
        firstAttempt = false
        throw new Error('Temporary notification fixture failure')
      }
      const links = sent.get(message.to) ?? []
      links.push(new URL(message.data.url))
      sent.set(message.to, links)
      return {}
    } } })
    const app = createHttpApp({
      version: '1.0.0', readiness: { postgres: () => true, migrations: () => true, criticalPlugins: () => true },
      security: { requests: kernel.requests, authenticate: createTenantAuthenticator({ database: db, sessions, resolvePermissions }) },
      rateLimiter: createRateLimiter(db, { secret: masterKey }),
      routes: [...createTenantInvitationRoutes({ kernel, secretKeys }), ...createTenantMemberRoutes({ kernel })],
    })
    const server = await startServer({ mode: 'api', http: { app, hostname: '127.0.0.1', port: 0 }, kernel, async closeInfrastructure() {} })
    const base = `http://127.0.0.1:${server.address?.port ?? expect.unreachable('Missing listener')}/api/v1`
    const auth = (session: typeof south, csrf = true) => ({ cookie: sessionCookies(session).map(cookie => cookie.split(';', 1)[0]).join('; '),
      ...(csrf && { 'x-wf-csrf': session.csrfToken }) })
    function invite(email: string, { roleId = viewerRole, session = south, key, csrf = true }: {
      roleId?: string; session?: typeof south; key?: string; csrf?: boolean
    } = {}) {
      return fetch(`${base}/members`, { method: 'POST', headers: { ...auth(session, csrf), 'content-type': 'application/json',
        ...(key && { 'idempotency-key': key }) }, body: JSON.stringify({ email, roleId }) })
    }
    const accept = (token: string) => fetch(`${base}/invitations/accept`, { method: 'POST', headers: { authorization: `Bearer ${token}` } })
    const acceptLegacy = (token: string) => fetch(`${base}/invitations/${token}/accept`, { method: 'POST' })
    const queue = new PostgresJobQueue(url, () => {})
    let stopWorker: (() => Promise<void>) | undefined
    try {
      expect((await invite('manager-attempt@example.test', { session: limited, roleId: foreignOwnerRole })).status).toBe(403)
      expect((await invite('foreign-attempt@example.test', { roleId: foreignViewerRole })).status).toBe(404)
      expect((await invite('csrf-attempt@example.test', { csrf: false })).status).toBe(403)
      const [first, second] = await Promise.all([
        invite(' first@EXAMPLE.test ', { key: 'invite-first' }), invite('second@example.test', { key: 'invite-second' }),
      ])
      expect([first.status, second.status].sort()).toEqual([201, 402])
      const [email, key, successful] = first.ok ? ['first@example.test', 'invite-first', first] as const : ['second@example.test', 'invite-second', second] as const
      const initial = resultSchema.parse(await successful.json())
      expect(await (await invite(email, { key })).json()).toEqual(initial)
      expect((await invite('other@example.test', { key })).status).toBe(409)
      const rotatedResponse = await invite(email)
      expect(rotatedResponse.status).toBe(201)
      expect(resultSchema.parse(await rotatedResponse.json()).id).toBe(initial.id)
      const [pending] = await pool.query(`SELECT invite_token_hash, invite_delivery FROM core.memberships WHERE id = $1`, [initial.id])
      expect(pending).toMatchObject({ invite_token_hash: expect.stringMatching(/^[a-f0-9]{64}$/u),
        invite_delivery: { eventId: expect.any(String), keyVersion: 1, ciphertext: expect.any(String) } })
      expect(await pool.query(`SELECT email::text AS email FROM core.users WHERE id NOT IN ($1, $2)`, [owner, manager])).toEqual([{ email }])
      const snapshot = await fetch(`${base}/members/${initial.id}`, { headers: auth(south) })
      const etag = snapshot.headers.get('etag')

      await queue.start()
      await queue.ensureQueue(`evt.${subscriber.id}`)
      // The test queue migrates with the setup connection. Worker transactions use the platform role.
      await pool.query('GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA pgboss TO wrongform_platform')
      const dispatcher = new OutboxDispatcher(db, consumers, queue, local)
      expect(await dispatcher.runOnce()).toBe(2)
      const processor = new EventProcessor(outbox ?? expect.unreachable('Missing outbox'), consumers)
      let retryTimeOffset = 0
      const deliveries = new EventDeliveries(db, processor, queue, () => new Date(Date.now() + retryTimeOffset))
      stopWorker = await startEventWorker({ consumers, dispatcher, deliveries, queue, subscribe: postgresOutboxSubscriber(url), report() {} })
      await vi.waitFor(async () => {
        expect(await pool.query('SELECT state FROM pgboss.job WHERE name = $1 ORDER BY state', [`evt.${subscriber.id}`]))
          .toEqual([{ state: 'completed' }, { state: 'completed' }])
      }, wait)
      expect(sent.get(email)).toHaveLength(1)
      const link = sent.get(email)?.[0] ?? expect.unreachable('Missing invitation link')
      expect(link.origin + link.pathname).toBe('https://wrongform.example.test/admin/invitations/accept')
      const token = link.hash.slice(1)
      expect(pending?.invite_token_hash).toBe(invitationDigest(token, email))
      expect(JSON.stringify(pending)).not.toContain(token)
      expect(JSON.stringify(await pool.query('SELECT payload FROM core.outbox'))).not.toContain(email)
      expect(JSON.stringify(await pool.query('SELECT data FROM pgboss.job WHERE name = $1', [`evt.${subscriber.id}`]))).not.toContain(token)
      expect((await fetch(`${base}/members/${initial.id}`, { headers: auth(south) })).headers.get('etag')).toBe(etag)
      expect((await accept(token.replace(tenantId, otherTenant))).status).toBe(404)
      const noProof = await fetch(`${base}/invitations/accept`, { method: 'POST', headers: auth(south) })
      expect(await noProof.json()).toMatchObject({ code: 'invitation.not_found' })
      const ambiguous = await fetch(`${base}/invitations/accept`, {
        method: 'POST', headers: [['authorization', `Bearer ${token}`], ['authorization', `Bearer ${token}`]],
      })
      expect(await ambiguous.json()).toMatchObject({ code: 'invitation.not_found' })
      expect((await fetch(`${base}/invitations/${token}/accept`)).status).toBe(404)
      await pool.query(`UPDATE core.tenants SET status = 'suspended' WHERE id = $1`, [tenantId])
      expect(await (await accept(token)).json()).toMatchObject({ code: 'tenant.suspended' })
      await pool.query(`UPDATE core.tenants SET status = 'active' WHERE id = $1`, [tenantId])
      await pool.query(`UPDATE core.plans SET limits = '{"members":1}' WHERE id = 'small'`)
      expect((await accept(token)).status).toBe(402)
      await pool.query(`UPDATE core.plans SET limits = '{"members":2}' WHERE id = 'small'`)

      await pool.query(`ALTER TABLE core.outbox ADD CONSTRAINT fixture_join_failure CHECK (type <> 'member.joined') NOT VALID`)
      expect((await accept(token)).status).toBe(500)
      expect(await pool.query(`SELECT status, invite_token_hash FROM core.memberships WHERE id = $1`, [initial.id]))
        .toEqual([{ status: 'invited', invite_token_hash: invitationDigest(token, email) }])
      await pool.query(`ALTER TABLE core.outbox DROP CONSTRAINT fixture_join_failure`)
      const invitationBudget = () => pool.query(`
        SELECT key, SUM(count)::integer AS used FROM core.rate_limit_buckets WHERE key LIKE 'invitation-ip:%' GROUP BY key
      `)
      const [budgetBefore] = await invitationBudget()
      const redemptions = await Promise.all([accept(token), acceptLegacy(token)])
      expect(redemptions.map(response => response.status).sort()).toEqual([204, 404])
      expect(await invitationBudget()).toEqual([{ key: budgetBefore?.key, used: Number(budgetBefore?.used) + 2 }])
      expect(redemptions.flatMap(response => response.headers.getSetCookie())).toEqual([])
      expect(await pool.query(`SELECT status, invite_token_hash, invite_delivery FROM core.memberships WHERE id = $1`, [initial.id]))
        .toEqual([{ status: 'active', invite_token_hash: null, invite_delivery: null }])
      expect(await pool.query(`SELECT s.id FROM core.sessions s
        JOIN core.memberships m ON m.user_id = s.user_id WHERE m.tenant_id = $1 AND m.id = $2`, [tenantId, initial.id])).toEqual([])
      expect((await fetch(`${base}/members/${initial.id}`)).status).toBe(401)
      expect((await invite(email)).status).toBe(409)
      expect(await pool.query(`SELECT type FROM core.outbox WHERE tenant_id = $1 AND type = 'member.joined'`, [tenantId])).toEqual([{ type: 'member.joined' }])

      const vacant = await invite(email, { roleId: foreignViewerRole, session: north })
      expect(vacant.status).toBe(201)
      const tenantInvite = resultSchema.parse(await vacant.json())
      await vi.waitFor(() => expect(sent.get(email)).toHaveLength(2), wait)
      const tenantToken = sent.get(email)?.[1]?.hash.slice(1) ?? expect.unreachable('Missing tenant invitation')
      await pool.query(`UPDATE core.memberships SET invite_expires_at = statement_timestamp() - interval '1 second' WHERE id = $1`, [tenantInvite.id])
      expect((await accept(tenantToken)).status).toBe(404)
      const renewed = await invite(email, { roleId: foreignViewerRole, session: north })
      expect(renewed.status).toBe(201)
      await vi.waitFor(() => expect(sent.get(email)).toHaveLength(3), wait)
      const newToken = sent.get(email)?.[2]?.hash.slice(1) ?? expect.unreachable('Missing renewed invitation')
      expect((await accept(tenantToken)).status).toBe(404)
      await pool.query(`UPDATE core.users SET email = 'updated@example.test' WHERE email OPERATOR(core.=) $1::core.citext`, [email])
      expect((await accept(newToken)).status).toBe(404)
      const detail = await fetch(`${base}/members/${tenantInvite.id}`, { headers: auth(north) })
      const removed = await fetch(`${base}/members/${tenantInvite.id}`, { method: 'DELETE', headers: {
        ...auth(north), 'if-match': detail.headers.get('etag') ?? '',
      } })
      expect(removed.status).toBe(204)
      expect((await accept(newToken)).status).toBe(404)

      const apiKey = createApiKeyToken(otherTenant)
      await pool.query(`INSERT INTO core.api_keys (id, tenant_id, name, prefix, token_hash, scopes, created_by)
        VALUES ($1, $2, 'Member test', $3, $4, $5, $6)`,
      [newId('key'), otherTenant, apiKey.prefix, apiKey.digest, [...systemRolePermissions.viewer, 'members:manage'], manager])
      const apiInvite = await fetch(`${base}/members`, { method: 'POST', headers: {
        authorization: `Bearer ${apiKey.token}`, 'content-type': 'application/json',
      }, body: JSON.stringify({ email: retryAddress, roleId: foreignViewerRole }) })
      expect(apiInvite.status).toBe(201)
      const { id: retryMember } = resultSchema.parse(await apiInvite.json())
      await vi.waitFor(async () => {
        expect(await pool.query(`
          SELECT d.status, m.invite_delivery IS NOT NULL AS wrapped FROM core.memberships m
          JOIN core.event_deliveries d ON d.tenant_id = m.tenant_id AND d.event_id = m.invite_delivery->>'eventId'
          WHERE m.tenant_id = $1 AND m.id = $2
        `, [otherTenant, retryMember])).toEqual([{ status: 'retry_wait', wrapped: true }])
      }, wait)
      retryTimeOffset = 6_000
      await vi.waitFor(() => expect(sent.get(retryAddress)).toHaveLength(1), wait)

      const retryToken = sent.get(retryAddress)?.[0]?.hash.slice(1) ?? expect.unreachable('Missing delivered north invitation')
      expect((await accept(retryToken.replace(otherTenant, tenantId))).status).toBe(404)
      expect(await pool.query('SELECT status, role_id FROM core.memberships WHERE tenant_id = $1 AND id = $2', [otherTenant, retryMember]))
        .toEqual([{ status: 'invited', role_id: foreignViewerRole }])
      const acceptedNorth = await acceptLegacy(retryToken)
      expect(acceptedNorth.status).toBe(204)
      expect(acceptedNorth.headers.getSetCookie()).toEqual([])
      expect((await accept(retryToken)).status).toBe(404)
      expect(await pool.query('SELECT status, role_id, invite_token_hash FROM core.memberships WHERE tenant_id = $1 AND id = $2',
        [otherTenant, retryMember])).toEqual([{ status: 'active', role_id: foreignViewerRole, invite_token_hash: null }])
      expect(await pool.query('SELECT status, role_id FROM core.memberships WHERE tenant_id = $1 AND id = $2', [tenantId, initial.id]))
        .toEqual([{ status: 'active', role_id: viewerRole }])
      expect(await pool.query(`SELECT s.id FROM core.sessions s
        JOIN core.memberships m ON m.user_id = s.user_id WHERE m.tenant_id = $1 AND m.id = $2`, [otherTenant, retryMember])).toEqual([])
      for (const [scope, id] of [[tenantId, initial.id], [otherTenant, retryMember]] as const) {
        expect(await pool.query("SELECT payload #>> '{subject,id}' AS id FROM core.outbox WHERE tenant_id = $1 AND type = 'member.joined'",
          [scope])).toEqual([{ id }])
      }

      for (let remaining = 40; remaining > 0; remaining--) await accept('invalid')
      expect((await accept('invalid')).status).toBe(429)
    } finally {
      try { await stopWorker?.() } finally {
        try { await server.stop() } finally { await queue.close() }
      }
    }
  })
}, 35_000)

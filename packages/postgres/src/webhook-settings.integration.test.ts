import { v } from '@oxog/vld'
import { createApiKeyToken, createIdentitySessions, createWrongformKernel, emptySchema, newId, runCoreMigrations, SecretKeyRing } from '@wrongform/kernel'
import { createHttpApp, createTenantAuthenticator, createTenantWebhookRoutes, sessionCookies, startServer } from '@wrongform/server'
import { expect, test } from 'vitest'
import { identityDatabase } from './identity-test-fixture.js'
import { withTestDatabase } from './test-database.js'

const created = v.object({ webhook: v.object({ id: v.string(), status: v.string() }), secret: v.string() })
const collection = v.object({ items: v.array(v.object({ id: v.string() })), nextCursor: v.string().nullable() })

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')('keeps webhook revisions, signing secrets and form scope within the current tenant', async () => {
  await withTestDatabase(async ({ pool }) => {
    await runCoreMigrations(pool)
    const owner = newId('usr')
    const reader = newId('usr')
    const [primary, foreign] = [newId('tnt'), newId('tnt')]
    const [formId, foreignForm] = [newId('frm'), newId('frm')]
    await pool.query("INSERT INTO core.users (id, name, email) VALUES ($1,'Owner','owner@example.test'),($2,'Reader','reader@example.test')", [owner, reader])
    await pool.query("INSERT INTO core.plans (id, name, limits) VALUES ('starter','Starter','{}')")
    for (const [tenantId, slug, form] of [[primary, 'primary', formId], [foreign, 'foreign', foreignForm]] as const) {
      const workspace = newId('ws')
      await pool.query("INSERT INTO core.tenants (id,slug,name,plan_id,status) VALUES ($1,$2,$2,'starter','active')", [tenantId, slug])
      await pool.query('INSERT INTO core.workspaces (id,tenant_id,name) VALUES ($1,$2,$3)', [workspace, tenantId, slug])
      await pool.query(`INSERT INTO core.forms (id,tenant_id,workspace_id,title,slug,status,draft_schema,created_by)
        VALUES ($1,$2,$3,$4,$4,'draft',$5,$6)`, [form, tenantId, workspace, slug, emptySchema('en'), owner])
      for (const [user, role, permissions] of [[owner, 'owner', ['webhooks:manage']], [reader, 'reader', ['forms:read']]] as const) {
        const roleId = newId('rol')
        await pool.query('INSERT INTO core.roles (id,tenant_id,key,name,permissions) VALUES ($1,$2,$3,$3,$4)', [roleId, tenantId, role, permissions])
        await pool.query("INSERT INTO core.memberships (id,tenant_id,user_id,role_id,status) VALUES ($1,$2,$3,$4,'active')", [newId('mem'), tenantId, user, roleId])
      }
    }

    const database = identityDatabase(pool)
    const masterKey = Buffer.alloc(32, 29)
    const secretKeys = new SecretKeyRing(1, [{ version: 1, key: masterKey }])
    const kernel = await createWrongformKernel({ directory: process.cwd(), database, plugins: [], secretKeys, hookLogger: { warn() {}, error() {} } })
    const { resolvePermissions } = kernel.authorization ?? expect.unreachable('Missing permission resolver')
    const sessions = createIdentitySessions(database, { masterKey })
    async function signIn(user: string, tenant: string) {
      const session = await sessions.issue(user, { mfaSatisfied: false })
      await sessions.switchTenant(session, tenant)
      return session
    }
    const [ownerSession, foreignSession, readerSession] = await Promise.all([
      signIn(owner, primary), signIn(owner, foreign), signIn(reader, primary),
    ])
    const app = createHttpApp({
      version: '1.0.0', readiness: { postgres: () => true, migrations: () => true, criticalPlugins: () => true },
      security: { requests: kernel.requests, authenticate: createTenantAuthenticator({ database, sessions, resolvePermissions }) },
      routes: createTenantWebhookRoutes(kernel),
    })
    const server = await startServer({ mode: 'api', http: { app, hostname: '127.0.0.1', port: 0 }, kernel, async closeInfrastructure() {} })
    const path = `http://127.0.0.1:${server.address?.port ?? expect.unreachable('Missing listener')}/api/v1/webhooks`
    function request(url: string, method = 'GET', body?: object, headers?: Record<string, string>, session = ownerSession) {
      return fetch(url, {
        method, headers: { cookie: sessionCookies(session).map(value => value.split(';', 1)[0]).join('; '),
          'x-wf-csrf': session.csrfToken, ...(body && { 'Content-Type': 'application/json' }), ...headers },
        ...(body && { body: JSON.stringify(body) }),
      })
    }
    const etag = (response: Response) => response.headers.get('etag') ?? expect.unreachable('Missing webhook revision')

    try {
      const initial = { name: 'Form automation', url: 'https://receiver.example.test/events', events: ['submission.created'], formIds: [formId] }
      expect((await request(path, 'GET', undefined, undefined, readerSession)).status).toBe(403)
      expect((await request(path, 'POST', { ...initial, formIds: [foreignForm] })).status).toBe(422)
      expect((await request(path, 'POST', { ...initial, url: 'http://receiver.example.test/events' })).status).toBe(422)
      const denied = await request(path, 'POST', { ...initial, url: 'https://receiver.example.test:8443/events' })
      expect(denied.status).toBe(422)
      expect(await denied.json()).toMatchObject({ code: 'validation.webhook_port' })
      const create = () => request(path, 'POST', initial, { 'Idempotency-Key': 'fixture-webhook' })
      const [first, retry] = await Promise.all([create(), create()])
      expect([first.status, retry.status]).toEqual([201, 201])
      expect(first.headers.get('cache-control')).toBe('no-store')
      const issued = created.parse(await first.json())
      expect(issued.webhook.status).toBe('paused')
      expect(issued.secret).toMatch(/^[a-zA-Z0-9_-]{43}$/u)
      expect(created.parse(await retry.json())).toEqual(issued)
      const changed = await request(path, 'POST', { ...initial, name: 'Another endpoint' }, { 'Idempotency-Key': 'fixture-webhook' })
      expect(changed.status).toBe(409)
      const target = path + '/' + issued.webhook.id
      expect((await request(target, 'GET', undefined, undefined, foreignSession)).status).toBe(404)
      expect(await (await request(target)).text()).not.toContain(issued.secret)
      async function integrationKey(tenantId: string, userId: string, scopes: readonly string[]) {
        const { token, prefix, digest } = createApiKeyToken(tenantId)
        await pool.query(`INSERT INTO core.api_keys (id,tenant_id,name,prefix,token_hash,scopes,created_by)
          VALUES ($1,$2,'Workflow integration',$3,$4,$5,$6)`, [newId('key'), tenantId, prefix, digest, scopes, userId])
        return token
      }
      const [registered, unrelated, restricted] = await Promise.all([
        integrationKey(primary, owner, ['webhooks:manage']),
        integrationKey(foreign, owner, ['webhooks:manage']),
        integrationKey(primary, reader, ['forms:read']),
      ])
      const readRegistration = (token: string) => fetch(target, { headers: { authorization: `Bearer ${token}` } })
      const permitted = await readRegistration(registered)
      expect(permitted.status).toBe(200)
      expect(await permitted.json()).toMatchObject({ id: issued.webhook.id, url: initial.url, status: 'paused' })
      expect((await readRegistration(unrelated)).status).toBe(404)
      expect((await readRegistration(restricted)).status).toBe(403)
      expect(JSON.stringify(await pool.query("SELECT response FROM core.tenant_creation_requests WHERE tenant_id = $1 AND operation = 'webhook.create'",
        [primary]))).not.toContain(issued.secret)
      const store = kernel.secrets ?? expect.unreachable('Missing tenant secret store')
      expect(await store.get({ tenantId: primary, owner: 'webhooks', name: issued.webhook.id })).toBe(issued.secret)
      expect(await store.get({ tenantId: foreign, owner: 'webhooks', name: issued.webhook.id })).toBeNull()
      expect(await database.withTenant(foreign, tx => tx.query('SELECT id FROM core.webhooks WHERE id = $1', [issued.webhook.id]))).toEqual([])

      const headers = { 'If-Match': etag(first) }
      const active = await request(target, 'PATCH', { status: 'active' }, headers)
      expect(active.status).toBe(200)
      expect(await active.json()).toMatchObject({ status: 'active' })
      expect((await request(target, 'PATCH', { name: 'Stale name' }, headers)).status).toBe(409)
      expect((await request(target, 'PATCH', { url: 'https://receiver.example.test:8443/events' }, { 'If-Match': etag(active) })).status).toBe(422)
      const archived = await request(target, 'DELETE', undefined, { 'If-Match': etag(active) })
      expect(archived.status).toBe(204)
      expect(collection.parse(await (await request(path)).json()).items).toEqual([])
      const archive = collection.parse(await (await request(path + '?archived=true')).json())
      expect(archive.items.map(item => item.id)).toEqual([issued.webhook.id])
      const current = await request(target)
      expect(await current.json()).toMatchObject({ status: 'archived' })
      expect((await request(target, 'PATCH', { status: 'active' }, { 'If-Match': etag(current) })).status).toBe(409)
      const restored = await request(target, 'PATCH', { status: 'paused' }, { 'If-Match': etag(current) })
      expect(restored.status).toBe(200)
      expect(await restored.json()).toMatchObject({ status: 'paused' })
      expect(await pool.query("SELECT type FROM core.outbox WHERE tenant_id = $1 AND type LIKE 'webhook.%' ORDER BY occurred_at",
        [primary])).toEqual(['webhook.created', 'webhook.updated', 'webhook.archived', 'webhook.updated'].map(type => ({ type })))
      await pool.query("UPDATE core.webhooks SET url = 'https://receiver.example.test:8443/events' WHERE id = $1", [issued.webhook.id])
      const refused = await request(target, 'PATCH', { status: 'active' }, { 'If-Match': etag(await request(target)) })
      expect(refused.status).toBe(422)
      expect(await refused.json()).toMatchObject({ code: 'validation.webhook_port' })
      expect((await request(target, 'PATCH', { name: 'Renamed' }, { 'If-Match': etag(await request(target)) })).status).toBe(200)
    } finally { await server.stop() }
  })
}, 25_000)

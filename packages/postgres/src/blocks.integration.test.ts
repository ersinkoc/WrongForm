import { createIdentitySessions, createWrongformKernel, newId, runCoreMigrations } from '@wrongform/kernel'
import { createBlockRoutes, createBuilderCatalogRoutes, createHttpApp, createSessionAuthenticator, sessionCookies, startServer } from '@wrongform/server'
import { v } from '@oxog/vld'
import { expect, test } from 'vitest'
import { identityDatabase } from './identity-test-fixture.js'
import { withTestDatabase } from './test-database.js'

const blockSchema = v.object({ id: v.string(), currentVersion: v.number() })

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')('versions and archives reusable blocks inside their tenant', async () => {
  await withTestDatabase(async ({ pool }) => {
    await runCoreMigrations(pool)
    const tenant = newId('tnt')
    const other = newId('tnt')
    const owner = newId('usr')
    const reader = newId('usr')
    const ownerRole = newId('rol')
    const readerRole = newId('rol')
    const otherRole = newId('rol')
    await pool.query("INSERT INTO core.plans (id, name, limits) VALUES ('starter', 'Starter', '{}')")
    await pool.query(`INSERT INTO core.tenants (id, slug, name, status, plan_id)
      VALUES ($1, 'block-library', 'Library', 'active', 'starter'), ($2, 'other-library', 'Other', 'active', 'starter')`, [tenant, other])
    await pool.query(`INSERT INTO core.users (id, name, email, locale)
      VALUES ($1, 'Owner', 'block-owner@example.test', 'en'), ($2, 'Reader', 'block-reader@example.test', 'en')`, [owner, reader])
    await pool.query(`INSERT INTO core.roles (id, tenant_id, key, name, permissions) VALUES
      ($1, $4, 'owner', 'Owner', ARRAY['forms:read','blocks:manage']),
      ($2, $4, 'reader', 'Reader', ARRAY['forms:read']),
      ($3, $5, 'owner', 'Owner', ARRAY['forms:read','blocks:manage'])`, [ownerRole, readerRole, otherRole, tenant, other])
    await pool.query(`INSERT INTO core.memberships (id, tenant_id, user_id, role_id, status) VALUES
      ($1, $4, $6, $8, 'active'), ($2, $4, $7, $9, 'active'), ($3, $5, $6, $10, 'active')`,
    [newId('mem'), newId('mem'), newId('mem'), tenant, other, owner, reader, ownerRole, readerRole, otherRole])

    const database = identityDatabase(pool)
    const kernel = await createWrongformKernel({ directory: process.cwd(), database, plugins: [], enabledPluginIds: () => new Set(), hookLogger: { warn() {}, error() {} } })
    const { resolvePermissions } = kernel.authorization ?? expect.unreachable('Missing authorizer')
    const sessions = createIdentitySessions(database, { masterKey: new Uint8Array(32).fill(53) })
    const ownerSession = await sessions.issue(owner, { mfaSatisfied: false })
    const readerSession = await sessions.issue(reader, { mfaSatisfied: false })
    const otherSession = await sessions.issue(owner, { mfaSatisfied: false })
    await sessions.switchTenant(ownerSession, tenant)
    await sessions.switchTenant(readerSession, tenant)
    await sessions.switchTenant(otherSession, other)
    const app = createHttpApp({
      version: '1.0.0', readiness: { postgres: () => true, migrations: () => true, criticalPlugins: () => true },
      security: { requests: kernel.requests, authenticate: createSessionAuthenticator({ sessions, resolvePermissions }) },
      routes: [...createBlockRoutes(kernel), ...createBuilderCatalogRoutes(kernel)],
    })
    const server = await startServer({ mode: 'api', http: { app, hostname: '127.0.0.1', port: 0 }, kernel, async closeInfrastructure() {} })
    const origin = `http://127.0.0.1:${server.address?.port ?? expect.unreachable('Missing listener')}/api/v1`
    const request = (path: string, { session = ownerSession, method = 'GET', body, etag, key }: {
      session?: typeof ownerSession; method?: string; body?: object; etag?: string; key?: string
    } = {}) => fetch(origin + path, { method, headers: {
      cookie: sessionCookies(session).map(cookie => cookie.split(';', 1)[0]).join('; '), 'x-wf-csrf': session.csrfToken,
      ...(body && { 'content-type': 'application/json' }), ...(etag && { 'if-match': etag }), ...(key && { 'idempotency-key': key }),
    }, ...(body && { body: JSON.stringify(body) }) })
    const field = newId('nd')
    const node = { id: field, kind: 'field', type: 'core-fields/text', typeVersion: 1, props: {}, layout: { span: 12 }, key: 'name', label: { en: 'Name' } }
    const fragment = { rootIds: [field], nodes: { [field]: node } }
    const payload = { name: ' Contact ', fragment }
    const create = (body: object, key?: string) => request('/blocks', { method: 'POST', body, ...(key && { key }) })

    try {
      expect((await request('/blocks', { session: readerSession })).status).toBe(403)
      expect((await request('/blocks', { session: readerSession, method: 'POST', body: payload })).status).toBe(403)
      for (const invalid of [
        { rootIds: [], nodes: {} },
        { rootIds: [field], nodes: {} },
        { ...fragment, nodes: { [field]: { ...node, blockRef: { blockId: newId('blk'), version: 1, detached: false } } } },
      ]) {
        expect((await create({ ...payload, fragment: invalid })).status).toBe(422)
      }
      const responses = await Promise.all([create(payload, 'contact'), create(payload, 'contact')])
      const [first, repeated] = responses
      expect(first.status, first.ok ? undefined : await first.clone().text()).toBe(201)
      const created = blockSchema.parse(await first.json())
      expect(blockSchema.parse(await repeated.json())).toEqual(created)
      expect(created.currentVersion).toBe(1)
      const etag = first.headers.get('etag') ?? expect.unreachable('Missing ETag')
      const path = `/blocks/${created.id}`
      expect((await create({ ...payload, name: 'Different' }, 'contact')).status).toBe(409)
      expect((await request(path, { session: otherSession })).status).toBe(404)
      expect((await request(path, { session: otherSession, method: 'PATCH', etag, body: { name: 'Foreign' } })).status).toBe(404)
      expect(await (await request('/blocks', { session: otherSession })).json()).toEqual({ items: [], nextCursor: null })
      expect(await database.withTenant(other, sql => sql.query('SELECT block_id FROM core.block_versions WHERE block_id = $1', [created.id]))).toEqual([])

      const spare = await create({ ...payload, name: 'Secondary' })
      expect(spare.status).toBe(201)
      const spareId = blockSchema.parse(await spare.json()).id
      const ids = [spareId, created.id].sort()
      const listPage = v.object({ items: v.array(blockSchema), nextCursor: v.string().nullable() })
      const firstPage = listPage.parse(await (await request('/blocks?limit=1')).json())
      expect(firstPage.items.map(item => item.id)).toEqual(ids.slice(0, 1))
      const after = firstPage.nextCursor ?? expect.unreachable('Missing cursor')
      const secondPage = listPage.parse(await (await request(`/blocks?limit=1&cursor=${encodeURIComponent(after)}`)).json())
      expect(secondPage.items.map(item => item.id)).toEqual(ids.slice(1))
      expect(secondPage.nextCursor).toBeNull()

      const newer = { ...fragment, nodes: { [field]: { ...node, label: { en: 'Full name' } } } }
      const updates = await Promise.all(['Contact details', 'Customer details'].map(name => request(path, { method: 'PATCH', etag, body: { name, fragment: newer } })))
      expect(updates.map(update => update.status).sort()).toEqual([200, 409])
      const current = updates.find(update => update.ok) ?? expect.unreachable('No accepted update')
      expect(await current.json()).toMatchObject({ currentVersion: 2, archivedAt: null })
      const currentTag = current.headers.get('etag') ?? expect.unreachable('Missing updated ETag')
      expect(currentTag).not.toBe(etag)
      expect((await request(path, { method: 'PATCH', etag: currentTag, body: { fragment: { rootIds: [field], nodes: {} } } })).status).toBe(422)
      expect((await request(`${path}?version=3`)).status).toBe(404)
      const previous = await request(`${path}?version=1`)
      expect(previous.headers.get('etag')).not.toBe(currentTag)
      expect(await previous.json()).toMatchObject({ version: 1, currentVersion: 2, fragment })
      expect(await (await request(path)).json()).toMatchObject({ version: 2, currentVersion: 2, fragment: newer })
      expect(await (await request('/registry', { session: readerSession })).json()).toMatchObject({ blocks: expect.arrayContaining([expect.objectContaining({ id: created.id, version: 2, fragment: newer })]) })

      expect((await request(path, { method: 'DELETE', etag })).status).toBe(409)
      expect((await request(path, { method: 'DELETE', etag: currentTag })).status).toBe(204)
      expect((await request(path, { method: 'PATCH', etag: currentTag, body: { name: 'Archived' } })).status).toBe(409)
      const archived = await request(path)
      const archivedTag = archived.headers.get('etag') ?? expect.unreachable('Missing archived ETag')
      expect((await request(path, { method: 'PATCH', etag: archivedTag, body: { name: 'Archived' } })).status).toBe(409)
      expect(await (await request(`${path}?version=1`)).json()).toMatchObject({ version: 1, archivedAt: expect.any(String), fragment })
      expect(listPage.parse(await (await request('/blocks')).json()).items.map(item => item.id)).not.toContain(created.id)
      expect(await (await request('/registry')).json()).toMatchObject({ blocks: [expect.objectContaining({ id: spareId })] })
      expect(await pool.query('SELECT version FROM core.block_versions WHERE tenant_id = $1 AND block_id = $2 ORDER BY version', [tenant, created.id])).toEqual([{ version: 1 }, { version: 2 }])
    } finally { await server.stop() }
  })
}, 30_000)

import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { v } from '@oxog/vld'
import { createIdentitySessions, createWrongformKernel, EventProcessor, newId, SecretKeyRing } from '@wrongform/kernel'
import { createHttpApp, createTenantAuthenticator, createTenantPluginRoutes, sessionCookies, startServer } from '@wrongform/server'
import { expect, test } from 'vitest'
import { identityDatabase } from './identity-test-fixture.js'
import { withTestDatabase } from './test-database.js'

const foundation = 'fixture-base'
const middle = 'fixture-middle'
const consumer = 'fixture-worker'
const installations = [foundation, middle, consumer].map(id => ({ id, package: `@fixture/${id}`, version: '1.0.0', trust: 'platform' as const }))
const configuration = v.strictObject({ host: v.string().min(1), limit: v.number().int().positive().default(1) })
const secretValue = 'tenant-fixture-value'

async function writeDistribution(directory: string) {
  const lock = Object.fromEntries(await Promise.all(installations.map(async ({ id, ...entry }) => {
    const dir = join(directory, 'node_modules', entry.package)
    const hasSettings = id === consumer
    const permissions = hasSettings ? ['http:routes', 'secrets'] : []
    const label = { en: 'Fixture' }
    const config = hasSettings ? {
      config: configuration.toJSONSchema(), configScope: 'both', contributes: ['httpRoutes'],
      secrets: [{ name: 'provider-key', scope: 'tenant', label }, { name: 'fleet-key', scope: 'platform', label }],
    } : {}
    const code = hasSettings ? `import { v } from ${JSON.stringify(import.meta.resolve('@oxog/vld'))};
      export const configSchema = v.strictObject({ host: v.string().min(1), limit: v.number().int().positive().default(1) });
      export default ({http, config, secrets}) => http.route('GET', '/evidence', async (_, {tenantId}) => {
        const current = await config.forTenant(tenantId);
        const secret = await secrets.get('provider-key');
        return Response.json({ limit: current.limit, secretSet: secret === ${JSON.stringify(secretValue)} });
      }, {auth: 'admin'});` : 'export default () => {};'
    await mkdir(join(dir, 'dist'), { recursive: true })
    await writeFile(join(dir, 'package.json'), JSON.stringify({ name: entry.package, version: entry.version, type: 'module' }))
    await writeFile(join(dir, 'dist', 'server.js'), code)
    await writeFile(join(dir, 'dist', 'plugin.json'), JSON.stringify({ id, version: entry.version, trust: entry.trust,
      engine: '*', license: 'MIT', author: 'Fixture', displayName: label, description: label, permissions,
      dependsOn: id === middle ? { [foundation]: '*' } : hasSettings ? { [middle]: '*' } : {},
      entries: { server: './server.js' }, integrity: { server: `sha256-${createHash('sha256').update(code).digest('base64')}` }, ...config,
    }))
    return [id, { ...entry, permissions }]
  })))
  await writeFile(join(directory, 'wrongform.plugins.lock.json'), JSON.stringify({ version: 1, plugins: lock }))
}

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')('manages tenant plugin dependencies, settings and encrypted secrets through live HTTP', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'wrongform-tenant-plugins-'))
  try {
    await writeDistribution(directory)
    await withTestDatabase(async ({ pool }) => {
      const database = identityDatabase(pool, ['plugins'])
      const key = new Uint8Array(32).fill(22)
      const secretKeys = new SecretKeyRing(1, [{ version: 1, key }])
      const kernel = await createWrongformKernel({ directory, database, installationPool: pool, secretKeys, plugins: installations,
        platformPluginConfig: { [consumer]: { host: 'platform.fixture' } }, hookLogger: { warn() {}, error() {} } })
      const primary = newId('tnt')
      const foreign = newId('tnt')
      const owner = newId('usr')
      const reader = newId('usr')
      await pool.query(`INSERT INTO core.plans (id, name, limits) VALUES ('demo', 'Demo', '{}')`)
      await pool.query(`INSERT INTO core.tenants (id, slug, name, status, plan_id) VALUES
        ($1, 'one', 'One', 'active', 'demo'), ($2, 'two', 'Two', 'active', 'demo')`, [primary, foreign])
      await pool.query(`INSERT INTO core.users (id, name, email) VALUES ($1, 'Owner', 'owner@example.test'), ($2, 'Reader', 'reader@example.test')`, [owner, reader])
      for (const [tenantId, userId, permissions] of [
        [primary, owner, ['plugins:read', 'plugins:manage']], [foreign, owner, ['plugins:read', 'plugins:manage']],
        [primary, reader, ['plugins:read']],
      ] as const) {
        const role = newId('rol')
        await pool.query(`INSERT INTO core.roles (id, tenant_id, key, name, permissions) VALUES ($1, $2, $1, $1, $3)`, [role, tenantId, permissions])
        await pool.query(`INSERT INTO core.memberships (id, tenant_id, user_id, role_id, status) VALUES ($1, $2, $3, $4, 'active')`,
          [newId('mem'), tenantId, userId, role])
      }
      const sessions = createIdentitySessions(database, { masterKey: key })
      const select = async (userId: string, tenantId: string) => {
        const session = await sessions.issue(userId, { mfaSatisfied: false })
        await sessions.switchTenant(session, tenantId)
        return { cookie: sessionCookies(session).map(cookie => cookie.split(';', 1)[0]).join('; '), 'x-wf-csrf': session.csrfToken }
      }
      const [primaryHeaders, foreignHeaders, readerHeaders] = await Promise.all([select(owner, primary), select(owner, foreign), select(reader, primary)])
      const { resolvePermissions } = kernel.authorization ?? expect.unreachable('Missing authorization')
      const app = createHttpApp({ version: '1.0.0', readiness: { postgres: () => true, migrations: () => true, criticalPlugins: () => true },
        security: { requests: kernel.requests, authenticate: createTenantAuthenticator({ database, sessions, resolvePermissions }) },
        routes: createTenantPluginRoutes(kernel), pluginRoutes: kernel })
      const server = await startServer({ kernel, mode: 'api', http: { app, hostname: '127.0.0.1', port: 0 }, async closeInfrastructure() {} })
      try {
        const base = `http://127.0.0.1:${server.address?.port ?? expect.unreachable('Missing listener')}/api/v1/plugins`
        const request = (path = '', method = 'GET', body?: object, headers: Record<string, string> = primaryHeaders) => {
          const requestHeaders = new Headers(headers)
          if (body) requestHeaders.set('content-type', 'application/json')
          return fetch(base + path, { method, headers: requestHeaders, ...(body && { body: JSON.stringify(body) }) })
        }
        const patch = (id: string, body: object) => request(`/${id}`, 'PATCH', body)
        const put = (name: string, value = secretValue) => request(`/${consumer}/secrets/${name}`, 'PUT', { value })
        const evidence = `/${consumer}/evidence`
        const initial = await request()
        expect(initial.headers.get('cache-control')).toBe('no-store')
        expect(await initial.json()).toMatchObject({ items: [{ id: foundation }, { id: middle }, {
          id: consumer, enabled: false, configuredEnabled: false, config: {}, configSchema: configuration.toJSONSchema(),
          dependsOn: [middle], secrets: [{ name: 'provider-key', label: { en: 'Fixture' }, configured: false }],
        }], nextCursor: null })
        const first = v.object({ nextCursor: v.string() }).parse(await (await request('?limit=1')).json())
        expect(await (await request(`?cursor=${first.nextCursor}`)).json()).toMatchObject({ items: [{ id: middle }, { id: consumer }] })
        expect((await request()).status).toBe(200)
        expect((await request('', 'GET', undefined, readerHeaders)).status).toBe(200)
        expect((await request(`/${foundation}`, 'PATCH', { enabled: true }, readerHeaders)).status).toBe(403)
        expect((await request(`/${foundation}`, 'PATCH', { enabled: true }, { cookie: primaryHeaders.cookie })).status).toBe(403)
        expect((await request('', 'GET', undefined, {})).status).toBe(401)
        expect((await request(evidence)).status).toBe(404)
        expect((await patch(consumer, {})).status).toBe(422)
        expect((await patch(consumer, { enabled: true })).status).toBe(409)
        expect((await patch(consumer, { config: { limit: -1 } })).status).toBe(422)
        expect((await patch(consumer, { config: { limit: 3 } })).status).toBe(200)
        expect((await patch(foundation, { enabled: true })).status).toBe(200)
        expect((await patch(consumer, { enabled: true })).status).toBe(409)
        expect((await patch(middle, { enabled: true })).status).toBe(200)
        expect((await patch(consumer, { enabled: true })).status).toBe(200)
        expect(await (await patch(foundation, { enabled: false })).json()).toMatchObject({ code: 'conflict.plugin_in_use' })
        expect(await (await request(evidence)).json()).toEqual({ limit: 3, secretSet: false })
        expect((await put('fleet-key')).status).toBe(404)
        expect((await put('unknown')).status).toBe(404)

        await pool.query(`ALTER TABLE core.outbox ADD CONSTRAINT fixture_plugin_write_failure
          CHECK (type NOT IN ('plugin.secret_updated', 'plugin.config_updated', 'plugin.disabled')) NOT VALID`)
        expect((await put('provider-key')).status).toBe(500)
        expect((await patch(consumer, { config: {} })).status).toBe(500)
        expect((await patch(consumer, { enabled: false })).status).toBe(500)
        expect(await (await request(evidence)).json()).toEqual({ limit: 3, secretSet: false })
        await pool.query('ALTER TABLE core.outbox DROP CONSTRAINT fixture_plugin_write_failure')
        expect((await put('provider-key')).status).toBe(204)
        expect(await (await request(evidence)).json()).toEqual({ limit: 3, secretSet: true })
        expect((await patch(consumer, { config: {} })).status).toBe(200)
        expect(await (await request(evidence)).json()).toEqual({ limit: 1, secretSet: true })
        expect((await patch(consumer, { enabled: true, config: {} })).status).toBe(200)
        expect(await pool.query(`SELECT type, count(*)::int AS count FROM core.outbox WHERE tenant_id = $1 AND type LIKE 'plugin.%' GROUP BY type ORDER BY type`, [primary]))
          .toEqual([{ type: 'plugin.config_updated', count: 2 }, { type: 'plugin.enabled', count: 3 }, { type: 'plugin.secret_updated', count: 1 }])
        const raw = await (await request()).text()
        expect(raw).not.toContain(secretValue)
        expect(raw).not.toContain('platform.fixture')
        expect(JSON.parse(raw)).toMatchObject({ items: [{}, {}, { secrets: [{ name: 'provider-key', configured: true }] }] })
        expect(await pool.query(`SELECT position(convert_to($2, 'UTF8') in ciphertext) > 0 AS exposed
          FROM core.secrets WHERE tenant_id = $1 AND owner = 'fixture-worker' AND name = 'provider-key'`, [primary, secretValue])).toEqual([{ exposed: false }])
        expect(await (await request('', 'GET', undefined, foreignHeaders)).json()).toMatchObject({ items: [{ enabled: false }, { enabled: false },
          { enabled: false, config: {}, secrets: [{ configured: false }] }] })
        expect((await request(evidence, 'GET', undefined, foreignHeaders)).status).toBe(404)
        expect(await database.withTenant(foreign, tx => tx.query('SELECT * FROM core.effective_tenant_plugins($1)', [primary]))).toEqual([])
        await expect(database.withTenant(primary, tx => tx.query('SELECT * FROM core.plugin_installations'))).rejects.toThrow(/permission denied/u)

        const { outbox, consumers } = kernel.events
        if (!outbox) expect.unreachable('Missing outbox')
        const subscription = consumers.register({ id: consumer, trust: 'platform' }, 'tenant.updated', 'evidence', () => {})
        const processor = new EventProcessor(outbox, consumers)
        const event = await outbox.transaction({ tenantId: primary, actor: { kind: 'system' }, requestId: newId('req'), now: new Date() },
          tx => tx.emit('tenant.updated', { slug: 'one', planId: 'demo' }, { subject: { type: 'tenant', id: primary } }))
        expect(await processor.consume(subscription.id, event)).toBe('consumed')
        await pool.query(`UPDATE core.plugin_installations SET status = 'disabled' WHERE plugin_id = $1`, [foundation])
        expect((await request(evidence)).status).toBe(404)
        expect(await processor.consume(subscription.id, event)).toBe('inactive')
        expect(await (await request()).json()).toMatchObject({ items: [
          { id: foundation, status: 'disabled', configuredEnabled: true, enabled: false },
          { id: middle, configuredEnabled: true, enabled: false }, { id: consumer, configuredEnabled: true, enabled: false },
        ] })
        expect(await (await patch(foundation, { enabled: true })).json()).toMatchObject({ code: 'conflict.plugin_unavailable' })
        await pool.query(`UPDATE core.plugin_installations SET status = 'installed' WHERE plugin_id = $1`, [foundation])
        expect((await patch(consumer, { enabled: false })).status).toBe(200)
        const competing = await Promise.all([patch(consumer, { enabled: true }), patch(middle, { enabled: false })])
        expect(competing.map(result => result.status).sort()).toEqual([200, 409])
        expect((await request(evidence)).status).toBe(competing[0]?.status === 200 ? 200 : 404)
        await pool.query(`UPDATE core.plugin_installations SET candidate_digest = repeat('0', 64) WHERE plugin_id = $1`, [consumer])
        expect(await (await patch(consumer, { config: { limit: 5 } })).json()).toMatchObject({ code: 'conflict.plugin_unavailable' })
      } finally { await server.stop() }
    })
  } finally { await rm(directory, { recursive: true, force: true }) }
}, 30_000)

import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { createIdentitySessions, createWrongformKernel, newId } from '@wrongform/kernel'
import { createHttpApp, createPlatformAuthenticator, createPlatformPluginRoutes, sessionCookies, startServer } from '@wrongform/server'
import { expect, test } from 'vitest'
import { identityDatabase } from './identity-test-fixture.js'
import { withTestDatabase } from './test-database.js'

const pluginId = 'fixture-permissions'
const dependent = 'fixture-dependent'

async function release(directory: string, version: string, upgrade = false) {
  const permissions = upgrade ? ['storage:own'] : []
  const plugins = [{ id: pluginId, package: '@fixture/permissions', version, trust: 'platform' },
    { id: dependent, package: '@fixture/dependent', version, trust: 'platform' }] as const
  const trace = join(directory, 'trace.txt')
  for (const installation of plugins) {
    const provider = installation.id === pluginId
    const root = join(directory, 'node_modules', installation.package)
    const dist = join(root, 'dist')
    await mkdir(dist, { recursive: true })
    await writeFile(join(root, 'package.json'), JSON.stringify({ name: installation.package, version, type: 'module' }))
    const code = `import { appendFile } from 'node:fs/promises';\nawait appendFile(${JSON.stringify(trace)}, ${JSON.stringify(`${installation.id}\n`)});\nexport default () => {};\n`
    await writeFile(join(dist, 'server.js'), code)
    await writeFile(join(dist, 'plugin.json'), JSON.stringify({ id: installation.id, version, trust: 'platform', engine: '*', license: 'MIT', author: 'Fixture',
      displayName: { en: 'Fixture' }, description: { en: 'Fixture' }, entries: { server: './server.js' },
      integrity: { server: `sha256-${createHash('sha256').update(code).digest('base64')}` }, permissions: provider ? permissions : [],
      dependsOn: provider ? {} : { [pluginId]: '*' } }))
    if (provider && upgrade) {
      const migration = join(root, 'migrations', '0001_evidence.sql')
      await mkdir(dirname(migration), { recursive: true })
      await writeFile(migration, 'CREATE TABLE evidence (id integer PRIMARY KEY);')
    }
  }
  await writeFile(join(directory, 'wrongform.plugins.lock.json'), JSON.stringify({ version: 1,
    plugins: Object.fromEntries(plugins.map(({ id, ...installation }) => [id, { ...installation, permissions: id === pluginId ? permissions : [] }])),
  }))
  return { directory, plugins, trace }
}

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')('blocks upgraded plugin migrations and imports until the current release is approved through HTTP', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'wrongform-installations-'))
  try {
    const initial = await release(join(directory, 'initial'), '1.0.0')
    const upgrade = await release(join(directory, 'upgrade'), '1.1.0', true)
    await withTestDatabase(async ({ pool }) => {
      const database = identityDatabase(pool, ['plugins'])
      const boot = (distribution: Awaited<ReturnType<typeof release>>) => createWrongformKernel({ ...distribution, database, installationPool: pool,
        enabledPluginIds: () => new Set(), hookLogger: { warn() {}, error() {} } })
      const original = await boot(initial)
      try { expect(original.plugins.status(pluginId)).toEqual({ state: 'ready' }) } finally { await original.stop() }
      expect(await readFile(initial.trace, 'utf8')).toBe(`${pluginId}\n${dependent}\n`)
      const [previous] = await pool.query('SELECT candidate_digest FROM core.plugin_installations WHERE plugin_id = $1', [pluginId])
      const pending = await boot(upgrade)
      const platform = newId('usr')
      const ordinary = newId('usr')
      await pool.query(`INSERT INTO core.users (id, name, email, is_platform_admin) VALUES
        ($1, 'Admin', 'admin@example.test', true), ($2, 'User', 'user@example.test', false)`, [platform, ordinary])
      const sessions = createIdentitySessions(database, { masterKey: new Uint8Array(32).fill(26) })
      const [verified, unverified, tenantUser] = await Promise.all([
        sessions.issue(platform, { mfaSatisfied: true }), sessions.issue(platform, { mfaSatisfied: false }), sessions.issue(ordinary, { mfaSatisfied: false }),
      ])
      const app = createHttpApp({ version: '1.0.0', readiness: { postgres: () => true, migrations: () => true, criticalPlugins: () => true },
        security: { requests: pending.requests, authenticatePlatform: createPlatformAuthenticator({ sessions }) }, routes: createPlatformPluginRoutes(pending) })
      const server = await startServer({ mode: 'api', http: { app, hostname: '127.0.0.1', port: 0 }, kernel: pending, async closeInfrastructure() {} })
      try {
        await expect(readFile(upgrade.trace)).rejects.toMatchObject({ code: 'ENOENT' })
        expect(await pool.query(`SELECT to_regclass('plugin_fixture_permissions.evidence')::text AS migrated`)).toEqual([{ migrated: null }])
        const base = `http://127.0.0.1:${server.address?.port ?? expect.unreachable('Missing listener')}/api/platform/v1/plugins`
        function request(session = verified, candidate?: string, csrf = true) {
          return fetch(candidate ? `${base}/${pluginId}/approve-permissions` : base, {
            method: candidate ? 'POST' : 'GET', headers: {
              cookie: sessionCookies(session).map(cookie => cookie.split(';', 1)[0]).join('; '), ...(csrf && { 'x-wf-csrf': session.csrfToken }),
              ...(candidate && { 'content-type': 'application/json' }),
            }, ...(candidate && { body: JSON.stringify({ candidate }) }),
          })
        }
        expect((await request(unverified)).status).toBe(403)
        expect((await request(tenantUser)).status).toBe(403)
        const listed = await request()
        expect(listed.headers.get('cache-control')).toBe('no-store')
        expect(await listed.json()).toMatchObject({ items: [
          { id: dependent, status: 'disabled', error: 'plugin.dependency_disabled' },
          { id: pluginId, status: 'disabled', error: 'plugin.permissions_pending', requestedPermissions: ['storage:own'], approvedPermissions: [] },
        ], nextCursor: null })
        const [candidate] = await pool.query('SELECT candidate_digest FROM core.plugin_installations WHERE plugin_id = $1', [pluginId])
        if (typeof candidate?.candidate_digest !== 'string' || typeof previous?.candidate_digest !== 'string') expect.unreachable('Missing release digests')
        expect((await request(verified, previous.candidate_digest)).status).toBe(409)
        expect((await request(verified, candidate.candidate_digest, false)).status).toBe(403)
        await pool.query(`ALTER TABLE core.outbox ADD CONSTRAINT fixture_approval_failure CHECK (type <> 'plugin.permissions_approved') NOT VALID`)
        expect((await request(verified, candidate.candidate_digest)).status).toBe(500)
        expect(await pool.query('SELECT approved_permissions FROM core.plugin_installations WHERE plugin_id = $1', [pluginId])).toEqual([{ approved_permissions: [] }])
        await pool.query(`ALTER TABLE core.outbox DROP CONSTRAINT fixture_approval_failure`)
        const replies = await Promise.all([request(verified, candidate.candidate_digest), request(verified, candidate.candidate_digest)])
        expect(replies.map(reply => reply.status).sort()).toEqual([202, 409])
        expect(await replies.find(reply => reply.status === 202)?.json()).toEqual({ restartRequired: true })
        expect(await pool.query(`SELECT tenant_id, payload->'actor' AS actor FROM core.outbox WHERE type = 'plugin.permissions_approved'`))
          .toEqual([{ tenant_id: null, actor: { type: 'user', id: platform } }])
        await expect(readFile(upgrade.trace)).rejects.toMatchObject({ code: 'ENOENT' })
      } finally { await server.stop() }

      const approved = await boot(upgrade)
      try {
        expect(approved.plugins.status(pluginId)).toEqual({ state: 'ready' })
        expect(await readFile(upgrade.trace, 'utf8')).toBe(`${pluginId}\n${dependent}\n`)
        expect(await pool.query(`SELECT to_regclass('plugin_fixture_permissions.evidence')::text AS migrated`))
          .toEqual([{ migrated: 'plugin_fixture_permissions.evidence' }])
        expect(await pool.query('SELECT status, approved_permissions FROM core.plugin_installations WHERE plugin_id = $1', [pluginId]))
          .toEqual([{ status: 'installed', approved_permissions: ['storage:own'] }])
      } finally { await approved.stop() }
    })
  } finally { await rm(directory, { recursive: true, force: true }) }
}, 25_000)

import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { v } from '@oxog/vld'
import { createIdentitySessions, newId, systemRolePermissions } from '@wrongform/kernel'
import { sessionCookies, startConfiguredServer } from '@wrongform/server'
import { expect, test } from 'vitest'
import { identityDatabase } from './identity-test-fixture.js'
import { PostgresJobQueue, postgresOutboxSubscriber } from './pg-boss.js'
import { writeNotificationFixture } from './plugin-test-fixture.js'
import { withTestDatabase } from './test-database.js'

const roles = ['owner', 'admin', 'editor', 'reviewer', 'viewer'] as const
const scripts = '/scripts'
const smtp = '/notifications/smtp'
const keyCheck = '/response-encryption/check'
const keyInitialize = '/response-encryption/initialize'
const relay = 'smtps://fixture.example.test:465'
const script = { kind: 'function', name: 'increment', source: 'export default value => value + 1' }
const preview = { source: script.source, inputJson: '41', locale: 'en' }
const nextSource = 'export default value => value + 2'
const identity = v.object({ id: v.string() })
const page = v.object({ items: v.array(identity) })

function revision(response: Response) {
  return { 'If-Match': response.headers.get('etag') ?? expect.unreachable('Expected the current revision') }
}

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')('separates script and key ownership from SMTP administration for every default role', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'wrongform-tenant-configuration-roles-'))
  try {
    const { installation } = await writeNotificationFixture(directory, 'smtp')
    await writeFile(join(directory, 'index.html'), '<!doctype html><html><head><!-- wrongform:import-map --></head><body></body></html>')
    await withTestDatabase(async ({ pool, url }) => {
      const database = identityDatabase(pool, ['migrations', 'outbox', 'jobs', 'tenancy', 'plugins'])
      const masterKey = Buffer.alloc(32, 187)
      const queue = new PostgresJobQueue(url, () => {})
      const server = await startConfiguredServer({
        directory, database, installationPool: pool, queue, subscribe: postgresOutboxSubscriber(url),
        closeInfrastructure: () => queue.close(), hookLogger: { warn() {}, error() {} },
        corePackages: new Map([[installation.id, installation.package]]),
        config: { mode: 'api', publicUrl: 'http://127.0.0.1', database: { url, platformUrl: url },
          storage: { default: 'local' }, security: { tenantSmtpRelays: [relay] }, plugins: [installation], masterKey: masterKey.toString('base64') },
        http: { hostname: '127.0.0.1', port: 0, adminDirectory: directory,
          browserDirectory: fileURLToPath(new URL('../../../apps/server/dist/browser-assets/', import.meta.url)) },
      })
      try {
        await pool.query('GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA pgboss TO wrongform_platform')
        const base = `http://127.0.0.1:${server.address?.port ?? expect.unreachable('Expected a listening server')}/api/v1/tenant`
        const sessions = createIdentitySessions(database, { masterKey })
        await pool.query("INSERT INTO core.plans (id,name,limits) VALUES ('configuration-fixture','Configuration fixture','{}')")

        async function signIn(userId: string, tenantId: string) {
          const session = await sessions.issue(userId, { mfaSatisfied: true })
          await sessions.switchTenant(session, tenantId)
          const cookie = sessionCookies(session).map(value => value.split(';', 1)[0]).join('; ')
          return async (path: string, status: number, method = 'GET', body?: object, headers?: Record<string, string>) => {
            const response = await fetch(base + path, { method,
              headers: { cookie, 'X-WF-CSRF': session.csrfToken, ...(body && { 'Content-Type': 'application/json' }), ...headers },
              ...(body && { body: JSON.stringify(body) }),
            })
            expect(response.status, method + ' ' + path).toBe(status)
            return response
          }
        }

        async function seedOrganization(slug: string) {
          const tenantId = newId('tnt')
          await pool.query("INSERT INTO core.tenants (id,slug,name,plan_id,status) VALUES ($1,$2,$2,'configuration-fixture','active')", [tenantId, slug])
          const members = []
          for (const role of roles) {
            const userId = newId('usr')
            const roleId = newId('rol')
            await pool.query('INSERT INTO core.users (id,name,email) VALUES ($1,$2,$3)', [userId, role, `${role}@${slug}.example.test`])
            await pool.query('INSERT INTO core.roles (id,tenant_id,key,name,permissions,is_system) VALUES ($1,$2,$3,$3,$4,true)',
              [roleId, tenantId, role, systemRolePermissions[role]])
            await pool.query("INSERT INTO core.memberships (id,tenant_id,user_id,role_id,status) VALUES ($1,$2,$3,$4,'active')",
              [newId('mem'), tenantId, userId, roleId])
            members.push({ role, request: await signIn(userId, tenantId) })
          }
          const findOwner = members.find(member => member.role === 'owner') ?? expect.unreachable('Expected the owner')
          const created = await findOwner.request(scripts, 201, 'POST', script)
          const { id } = identity.parse(await created.json())
          const initialSmtp = await findOwner.request(smtp, 200)
          expect(await initialSmtp.json()).toMatchObject({ mode: 'platform', hasPassword: false })
          return { tenantId, slug, members, owner: findOwner.request, id, scriptPath: `${scripts}/${id}`, scriptRevision: revision(created),
            smtpRevision: revision(initialSmtp) }
        }

        const north = await seedOrganization('north-config')
        const south = await seedOrganization('south-config')
        for (const [current, foreign] of [[north, south], [south, north]] as const) {
          for (const { role, request } of current.members) {
            const owner = role === 'owner'
            const smtpManager = owner || role === 'admin'
            const localStatus = owner ? 200 : 403
            const foreignStatus = owner ? 404 : 403
            const library = await request(scripts, localStatus)
            const detail = await request(current.scriptPath, localStatus)
            const history = await request(current.scriptPath + '/versions', localStatus)
            const version = await request(current.scriptPath + '/versions/1', localStatus)
            const previewed = await request(scripts + '/preview', localStatus, 'POST', preview)
            await request(foreign.scriptPath, foreignStatus)
            await request(foreign.scriptPath + '/versions', foreignStatus)
            await request(foreign.scriptPath + '/versions/1', foreignStatus)
            await request(foreign.scriptPath + '/versions', foreignStatus, 'POST', { source: nextSource }, foreign.scriptRevision)
            await request(foreign.scriptPath + '/activation', foreignStatus, 'POST', { version: 1 }, foreign.scriptRevision)
            const key = await request(keyCheck, localStatus, 'POST')
            if (owner) {
              expect(page.parse(await library.json()).items).toEqual([{ id: current.id }])
              expect(await detail.json()).toMatchObject({ script: { id: current.id }, latest: { version: 1, source: script.source } })
              const historyBody: unknown = await history.json()
              expect(historyBody).toMatchObject({ items: [{ version: 1 }] })
              expect(JSON.stringify(historyBody)).not.toContain(script.source)
              expect(await version.json()).toMatchObject({ version: 1, source: script.source })
              expect(await previewed.json()).toEqual({ ok: true, outputJson: '42' })
              const appended = await request(current.scriptPath + '/versions', 201, 'POST', { source: nextSource }, revision(detail))
              const activated = await request(current.scriptPath + '/activation', 200, 'POST', { version: 2 }, revision(appended))
              expect(await activated.json()).toMatchObject({ activeVersion: 2, latestVersion: 2 })
              expect(await key.json()).toEqual({ status: 'uninitialized' })
              const initialized = await request(keyInitialize, 200, 'POST')
              expect(await initialized.json()).toEqual({ status: 'ready', version: 1 })
              expect(await (await request(keyCheck, 200, 'POST')).json()).toEqual({ status: 'ready', version: 1 })
            } else {
              await request(scripts, 403, 'POST', { ...script, name: 'denied' })
              await request(current.scriptPath + '/versions', 403, 'POST', { source: nextSource }, current.scriptRevision)
              await request(current.scriptPath + '/activation', 403, 'POST', { version: 1 }, current.scriptRevision)
              await request(keyInitialize, 403, 'POST')
            }
            const smtpStatus = smtpManager ? 200 : 403
            const settings = await request(smtp, smtpStatus)
            const input = { mode: 'tenant', relay, from: `${role}@${current.slug}.example.test`, username: role }
            const update = { ...input, password: 'synthetic smtp test password' }
            if (smtpManager) {
              await request(smtp, 409, 'PATCH', update, foreign.smtpRevision)
              const saved = await request(smtp, 200, 'PATCH', update, revision(settings))
              expect(await saved.json()).toEqual({ ...input, hasPassword: true })
              expect(await (await request(smtp, 200)).json()).toEqual({ ...input, hasPassword: true })
            } else {
              await request(smtp, 403, 'PATCH', update, current.smtpRevision)
            }
          }
          expect(await pool.query('SELECT version FROM core.encryption_keys WHERE tenant_id = $1', [current.tenantId])).toEqual([{ version: 1 }])
          if (current === north) expect(await (await foreign.owner(keyCheck, 200, 'POST')).json()).toEqual({ status: 'uninitialized' })
        }
      } finally { await server.stop() }
    })
  } finally { await rm(directory, { recursive: true, force: true }) }
}, 35_000)

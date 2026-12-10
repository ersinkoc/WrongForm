import { createHash } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { v } from '@oxog/vld'
import { createIdentitySessions, createWrongformKernel, emptySchema, newId, runCoreMigrations, SecretKeyRing, systemRolePermissions } from '@wrongform/kernel'
import { createHttpApp, createSessionAuthenticator, createTenantPluginRoutes, createTenantWebhookRoutes,
  createWebhookDeliveryRoutes, sessionCookies } from '@wrongform/server'
import { expect, test } from 'vitest'
import { identityDatabase } from './identity-test-fixture.js'
import { consumer, foundation, installations, middle, writeDistribution } from './plugin-test-fixture.js'
import { withTestDatabase } from './test-database.js'

const publicUrl = 'https://wrongform.test'
const target = 'https://receiver.example.test/events'
const roles = ['owner', 'admin', 'editor', 'reviewer', 'viewer'] as const
const plugin = '/plugins/' + consumer
const pluginSecret = plugin + '/secrets/provider-key'
const webhook = v.object({ webhook: v.object({ id: v.string() }), secret: v.string() })
const page = v.object({ items: v.array(v.object({ id: v.string() })) })

function revision(response: Response) {
  return { 'If-Match': response.headers.get('etag') ?? expect.unreachable('Expected the current revision') }
}

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')('restricts webhook and tenant plugin administration to owners and admins in both organizations', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'wrongform-integration-roles-'))
  try {
    await writeDistribution(directory)
    await withTestDatabase(async ({ pool }) => {
      await runCoreMigrations(pool)
      const database = identityDatabase(pool, ['plugins'])
      const masterKey = Buffer.alloc(32, 178)
      const secretKeys = new SecretKeyRing(1, [{ version: 1, key: masterKey }])
      const kernel = await createWrongformKernel({ directory, database, installationPool: pool, plugins: installations,
        secretKeys, platformPluginConfig: { [consumer]: { host: 'platform.fixture' } }, hookLogger: { warn() {}, error() {} } })
      try {
        const { resolvePermissions } = kernel.authorization ?? expect.unreachable('Expected PostgreSQL authorization')
        const sessions = createIdentitySessions(database, { masterKey })
        const app = createHttpApp({
          version: '1.0.0', readiness: { postgres: () => true, migrations: () => true, criticalPlugins: () => true },
          security: { requests: kernel.requests, authenticate: createSessionAuthenticator({ sessions, resolvePermissions }) },
          routes: [...createTenantWebhookRoutes(kernel), ...createWebhookDeliveryRoutes(kernel), ...createTenantPluginRoutes(kernel)],
        })
        await pool.query("INSERT INTO core.plans (id, name, limits) VALUES ('integration-fixture', 'Integration fixture', '{}')")
        const users = await Promise.all(roles.map(async key => {
          const id = newId('usr')
          await pool.query('INSERT INTO core.users (id,name,email) VALUES ($1,$2,$3)', [id, key, key + '@example.test'])
          return { id, key }
        }))
        const owner = users.find(user => user.key === 'owner') ?? expect.unreachable('Expected the owner')

        async function signIn(userId: string, tenantId: string) {
          const session = await sessions.issue(userId, { mfaSatisfied: false })
          await sessions.switchTenant(session, tenantId)
          const cookie = sessionCookies(session).map(value => value.split(';', 1)[0]).join('; ')
          return async (path: string, status: number, method = 'GET', body?: object, headers?: Record<string, string>) => {
            const response = await app.fetch(new Request(publicUrl + '/api/v1' + path, { method,
              headers: { cookie, 'X-WF-CSRF': session.csrfToken, ...(body && { 'Content-Type': 'application/json' }), ...headers },
              ...(body && { body: JSON.stringify(body) }),
            }))
            expect(response.status, method + ' ' + path).toBe(status)
            return response
          }
        }

        async function seedOrganization(slug: string, limit: number) {
          const tenantId = newId('tnt')
          const workspaceId = newId('ws')
          const formId = newId('frm')
          await pool.query("INSERT INTO core.tenants (id,slug,name,plan_id,status) VALUES ($1,$2,$2,'integration-fixture','active')", [tenantId, slug])
          await pool.query("INSERT INTO core.workspaces (id,tenant_id,name) VALUES ($1,$2,'Test workspace')", [workspaceId, tenantId])
          await pool.query(`INSERT INTO core.forms (id,tenant_id,workspace_id,title,slug,status,draft_schema,created_by)
            VALUES ($1,$2,$3,'Fixture form','fixture','draft',$4::jsonb,$5)`, [formId, tenantId, workspaceId, emptySchema('en'), owner.id])
          for (const { id, key } of users) {
            const roleId = newId('rol')
            await pool.query('INSERT INTO core.roles (id,tenant_id,key,name,permissions,is_system) VALUES ($1,$2,$3,$3,$4,true)',
              [roleId, tenantId, key, systemRolePermissions[key]])
            await pool.query("INSERT INTO core.memberships (id,tenant_id,user_id,role_id,status) VALUES ($1,$2,$3,$4,'active')",
              [newId('mem'), tenantId, id, roleId])
          }
          const request = await signIn(owner.id, tenantId)
          const settings = { name: slug, url: target, events: ['form.published'], formIds: [formId] }
          const created = await request('/webhooks', 201, 'POST', settings)
          const issued = webhook.parse(await created.json())
          const path = '/webhooks/' + issued.webhook.id
          const active = await request(path, 200, 'PATCH', { status: 'active' }, revision(created))
          const original = newId('dlv')
          const eventId = newId('evt')
          const marker = slug + '-private-delivery-body'
          const payload = JSON.stringify({ id: eventId, tenantId, type: 'form.published', data: { marker } })
          await pool.query(`INSERT INTO core.webhook_deliveries (id,tenant_id,webhook_id,event_id,event_type,form_id,target_hash,payload,
            prepared_payload,status,attempt_count,next_attempt_at)
            VALUES ($1,$2,$3,$4,'form.published',$5,$6,$7,$7,'succeeded',1,NULL)`,
          [original, tenantId, issued.webhook.id, eventId, formId, createHash('sha256').update(target).digest('hex'), payload])
          await request(plugin, 200, 'PATCH', { config: { limit } })
          return { tenantId, request, settings, issued, path, original, marker, limit, webhookRevision: revision(active) }
        }

        const north = await seedOrganization('north-integrations', 11)
        const south = await seedOrganization('south-integrations', 21)
        const secrets = kernel.secrets ?? expect.unreachable('Expected the tenant secret store')
        for (const [current, other] of [[north, south], [south, north]] as const) {
          const add = { ...current.settings, name: 'Another endpoint' }
          const history = current.path + '/deliveries'
          const detail = history + '/' + current.original
          const otherHistory = other.path + '/deliveries'
          const otherDetail = otherHistory + '/' + other.original
          for (const user of users) {
            const allowed = user.key === 'owner' || user.key === 'admin'
            const request = user.key === 'owner' ? current.request : await signIn(user.id, current.tenantId)
            const read = allowed ? 200 : 403
            const foreign = allowed ? 404 : 403
            const endpoints = await request('/webhooks', read)
            const endpoint = await request(current.path, read)
            const deliveries = await request(history, read)
            const delivery = await request(detail, read)
            const plugins = await request('/plugins', read)
            const state = await request(plugin, read)
            await request(other.path, foreign)
            await request(other.path, foreign, 'PATCH', { name: 'Other endpoint' }, other.webhookRevision)
            await request(other.path, foreign, 'DELETE', undefined, other.webhookRevision)
            await request(otherHistory, foreign)
            const foreignDetail = await request(otherDetail, foreign)
            const foreignReplay = await request(otherDetail + '/redeliver', foreign, 'POST')
            await request(history + '/' + other.original, foreign)
            await request(history + '/' + other.original + '/redeliver', foreign, 'POST')
            const created = await request('/webhooks', allowed ? 201 : 403, 'POST', add)
            const replay = await request(detail + '/redeliver', allowed ? 202 : 403, 'POST')
            if (!allowed) {
              await request(current.path, 403, 'PATCH', { name: 'Denied edit' }, current.webhookRevision)
              await request(current.path, 403, 'DELETE', undefined, current.webhookRevision)
              await request(plugin, 403, 'PATCH', { config: { limit: 99 } })
              await request(pluginSecret, 403, 'PUT', { value: 'denied-fixture-value' })
              continue
            }
            const list = await endpoints.text()
            for (const refused of [foreignDetail, foreignReplay]) {
              expect(await refused.json()).toMatchObject({ code: 'webhook.delivery.not_found' })
            }
            expect(page.parse(JSON.parse(list)).items.map(item => item.id)).toEqual([current.issued.webhook.id])
            expect(list).not.toContain(current.issued.secret)
            expect(await endpoint.text()).not.toContain(current.issued.secret)
            expect(JSON.stringify(await deliveries.json())).toContain(current.original)
            const metadata = await delivery.text()
            expect(JSON.parse(metadata)).toMatchObject({ delivery: { id: current.original, status: 'succeeded' } })
            expect(metadata).not.toContain(current.marker)
            expect(await replay.json()).toMatchObject({ replayOf: current.original, status: 'pending' })
            await request('/webhooks', 422, 'POST', { ...add, formIds: other.settings.formIds })
            const extra = webhook.parse(await created.json())
            const extraPath = '/webhooks/' + extra.webhook.id
            const edited = await request(extraPath, 200, 'PATCH', { name: 'Renamed endpoint' }, revision(created))
            expect(await edited.json()).toMatchObject({ name: 'Renamed endpoint' })
            await request(extraPath, 204, 'DELETE', undefined, revision(edited))

            const expected = { id: consumer, config: { limit: current.limit + (user.key === 'admin' ? 1 : 0) },
              secrets: [{ name: 'provider-key', configured: user.key === 'admin' }] }
            const pluginList = await plugins.text()
            const pluginInfo = await state.text()
            expect(JSON.parse(pluginList)).toMatchObject({ items: [{ id: foundation }, { id: middle }, expected] })
            expect(JSON.parse(pluginInfo)).toMatchObject(expected)
            for (const text of [pluginList, pluginInfo]) {
              expect(text).not.toContain('platform.fixture')
              expect(text).not.toContain('private-plugin-value')
            }
            const limit = current.limit + (user.key === 'owner' ? 1 : 2)
            const updated = await request(plugin, 200, 'PATCH', { config: { limit } }, revision(state))
            expect(await updated.json()).toMatchObject({ config: { limit } })
            await request(pluginSecret, 204, 'PUT', { value: `${current.settings.name}-${user.key}-private-plugin-value` })
          }
          expect(await (await current.request(plugin, 200)).json()).toMatchObject({ config: { limit: current.limit + 2 } })
          expect(await secrets.get({ tenantId: current.tenantId, owner: consumer, name: 'provider-key' }))
            .toBe(current.settings.name + '-admin-private-plugin-value')
          expect(await pool.query('SELECT count(*)::int AS count FROM core.webhook_deliveries WHERE tenant_id = $1 AND replay_of = $2',
            [current.tenantId, current.original])).toEqual([{ count: 2 }])
        }
      } finally { await kernel.stop() }
    })
  } finally { await rm(directory, { recursive: true, force: true }) }
}, 30_000)

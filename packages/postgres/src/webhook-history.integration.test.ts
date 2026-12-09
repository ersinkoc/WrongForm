import { createHash } from 'node:crypto'
import { v } from '@oxog/vld'
import { createIdentitySessions, createWrongformKernel, emptySchema, newId, runCoreMigrations, SecretKeyRing } from '@wrongform/kernel'
import type { TenantContentRouter } from '@wrongform/kernel'
import { createHttpApp, createTenantAuthenticator, createTenantWebhookRoutes, createWebhookDeliveryRoutes } from '@wrongform/server'
import { expect, test } from 'vitest'
import { seedRealtimeForm } from './draft-realtime-test-fixture.js'
import { identityDatabase } from './identity-test-fixture.js'
import { withTestDatabase } from './test-database.js'

const item = v.object({ id: v.string(), eventId: v.string(), replayOf: v.string().nullable(), status: v.string() })
const target = 'https://receiver.example.test/events'

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')('returns scoped delivery metadata and independently queues an idempotent redelivery', async () => {
  await withTestDatabase(async ({ pool }) => {
    await runCoreMigrations(pool)
    const masterKey = Buffer.alloc(32, 63)
    const { database, tenantId, roleId, formId, cookie, csrfToken } = await seedRealtimeForm(pool, masterKey)
    const webhookId = newId('whk')
    const foreign = newId('tnt')
    const foreignId = newId('whk')
    await pool.query("INSERT INTO core.tenants (id,slug,name,plan_id,status) VALUES ($1,'other','Other','realtime-test','active')", [foreign])
    await pool.query(`
      INSERT INTO core.webhooks (id,tenant_id,name,url,events,status)
      VALUES ($1,$2,'Fixture',$5,ARRAY['form.published'],'active'), ($3,$4,'Other',$5,ARRAY['form.published'],'active')
    `, [webhookId, tenantId, foreignId, foreign, target])
    const deliveryId = newId('dlv')
    const eventId = newId('evt')
    const payload = JSON.stringify({ id: eventId, tenantId, type: 'form.published', data: { fixture: 'internal-delivery-body' } })
    await pool.query(`
      INSERT INTO core.webhook_deliveries (id,tenant_id,webhook_id,event_id,event_type,form_id,target_hash,payload,
        prepared_payload,status,attempt_count,next_attempt_at)
      VALUES ($1,$2,$3,$4,'form.published',$5,$6,$7,$7,'succeeded',1,NULL)
    `, [deliveryId, tenantId, webhookId, eventId, formId, createHash('sha256').update(target).digest('hex'), payload])
    await pool.query(`
      INSERT INTO core.webhook_delivery_attempts (tenant_id, delivery_id, attempt, outcome, status_code, elapsed_ms, started_at)
      VALUES ($1,$2,1,'succeeded',204,12,now())
    `, [tenantId, deliveryId])
    const kernel = await createWrongformKernel({ directory: process.cwd(), database, plugins: [], hookLogger: { warn() {}, error() {} } })
    const { resolvePermissions } = kernel.authorization ?? expect.unreachable('Missing permission resolver')
    const app = createHttpApp({
      version: '1.0.0', readiness: { postgres: () => true, migrations: () => true, criticalPlugins: () => true },
      security: { requests: kernel.requests, authenticate: createTenantAuthenticator({ database,
        sessions: createIdentitySessions(database, { masterKey }), resolvePermissions }) },
      routes: createWebhookDeliveryRoutes(kernel),
    })
    const path = `/api/v1/webhooks/${webhookId}/deliveries`
    function request(path: string, method = 'GET', key?: string) {
      return app.fetch(new Request('https://forms.example.test' + path, { method,
        headers: { cookie, 'x-wf-csrf': csrfToken, ...(key && { 'Idempotency-Key': key }) },
      }), '127.0.0.1')
    }
    try {
      expect((await request(path)).status).toBe(403)
      await pool.query("UPDATE core.roles SET permissions = array_append(permissions, 'webhooks:manage') WHERE id = $1", [roleId])
      expect((await request(`/api/v1/webhooks/${foreignId}/deliveries`)).status).toBe(404)
      const history = await request(`${path}/${deliveryId}`)
      const body = await history.text()
      expect(body).not.toContain('internal-delivery-body')
      expect(JSON.parse(body)).toMatchObject({ delivery: { id: deliveryId, eventId, status: 'succeeded' },
        attempts: [{ attempt: 1, outcome: 'succeeded', statusCode: 204, elapsedMs: 12 }] })
      const retryPath = `${path}/${deliveryId}/redeliver`
      const [accepted, repeated] = await Promise.all([request(retryPath, 'POST', 'history-test'), request(retryPath, 'POST', 'history-test')])
      expect([accepted.status, repeated.status]).toEqual([202, 202])
      const retry = item.parse(await accepted.json())
      expect(retry.id).not.toBe(deliveryId)
      expect(retry).toMatchObject({ eventId, replayOf: deliveryId, status: 'pending' })
      expect(item.parse(await repeated.json())).toEqual(retry)
      expect(await pool.query('SELECT payload, prepared_payload FROM core.webhook_deliveries WHERE tenant_id = $1 AND id = $2',
        [tenantId, retry.id])).toEqual([{ payload, prepared_payload: payload }])
      const page = await request(path + '?limit=1')
      expect(await page.json()).toMatchObject({ items: [{ id: retry.id, replayOf: deliveryId }], nextCursor: expect.any(String) })
      expect((await request(`${path}/${retry.id}/redeliver`, 'POST', 'pending-test')).status).toBe(409)
      await pool.query("UPDATE core.webhooks SET url = 'https://other.example.test/events' WHERE id = $1 AND tenant_id = $2", [webhookId, tenantId])
      expect((await request(retryPath, 'POST', 'changed-target')).status).toBe(409)
    } finally { await kernel.stop() }
  })
}, 25_000)

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')('manages assigned webhook settings, signing keys and redeliveries in their owning databases', {
  timeout: 25_000,
}, async () => {
  await withTestDatabase(async ({ pool: source }) => {
    await withTestDatabase(async ({ pool: assigned }) => {
      await Promise.all([runCoreMigrations(source), runCoreMigrations(assigned)])
      const masterKey = Buffer.alloc(32, 63)
      const { database, tenantId, roleId, cookie, csrfToken } = await seedRealtimeForm(source, masterKey)
      const workspace = newId('ws')
      const assignedForm = newId('frm')
      await assigned.query("INSERT INTO core.plans (id,name,limits) VALUES ('assigned','Assigned','{}')")
      await assigned.query("INSERT INTO core.tenants (id,slug,name,plan_id,status) VALUES ($1,'assigned','Assigned','assigned','active')", [tenantId])
      await assigned.query("INSERT INTO core.workspaces (id,tenant_id,name) VALUES ($1,$2,'Assigned')", [workspace, tenantId])
      await assigned.query(`INSERT INTO core.forms (id,tenant_id,workspace_id,slug,title,status,draft_schema,created_by)
        VALUES ($1,$2,$3,'assigned-form','Assigned form','draft',$4,'fixture')`, [assignedForm, tenantId, workspace, emptySchema('en')])
      const retained = newId('whk')
      await source.query("INSERT INTO core.webhooks (id,tenant_id,name,url,events) VALUES ($1,$2,'Retained',$3,ARRAY['form.published'])",
        [retained, tenantId, target])
      const targetDatabase = identityDatabase(assigned)
      let interruptCreation = false
      const content: Pick<TenantContentRouter, 'read' | 'write'> = {
        read: (id, _, run) => targetDatabase.withTenant(id, run, { snapshot: true }),
        async write(id, _, run) {
          const result = await targetDatabase.withTenant(id, run)
          if (interruptCreation) {
            interruptCreation = false
            throw new Error('Cancel the primary transaction after the target commits')
          }
          return result
        },
      }
      const secretKeys = new SecretKeyRing(1, [{ version: 1, key: masterKey }])
      const kernel = await createWrongformKernel({ directory: process.cwd(), database, plugins: [], secretKeys, hookLogger: { warn() {}, error() {} } })
      const resolvePermissions = kernel.authorization?.resolvePermissions ?? expect.unreachable()
      const publicUrl = 'https://forms.example.test'
      const app = createHttpApp({ version: '1.0.0', readiness: { postgres: () => true, migrations: () => true, criticalPlugins: () => true },
        security: { publicUrl, requests: kernel.requests, authenticate: createTenantAuthenticator({ database,
          sessions: createIdentitySessions(database, { masterKey }), resolvePermissions }) },
        routes: [...createTenantWebhookRoutes(kernel, content), ...createWebhookDeliveryRoutes(kernel, content)] })
      const path = '/api/v1/webhooks'
      function request(path: string, method = 'GET', body?: object, headers?: Record<string, string>) {
        return app.fetch(new Request(publicUrl + path, { method,
          headers: { cookie, origin: publicUrl, 'x-wf-csrf': csrfToken, ...(body && { 'Content-Type': 'application/json' }), ...headers },
          ...(body && { body: JSON.stringify(body) }) }))
      }
      try {
        expect((await request(path)).status).toBe(403)
        await source.query("UPDATE core.roles SET permissions = array_append(permissions, 'webhooks:manage') WHERE id = $1", [roleId])
        expect(await (await request(path)).json()).toEqual({ items: [], nextCursor: null })
        expect((await request(path + '/' + retained)).status).toBe(404)
        const create = () => request(path, 'POST', { name: 'Assigned endpoint', url: target, events: ['form.published'], formIds: [assignedForm] },
          { 'Idempotency-Key': 'assigned-webhook' })
        interruptCreation = true
        expect((await create()).status).toBe(500)
        const stranded = await assigned.query('SELECT id FROM core.webhooks WHERE tenant_id = $1', [tenantId])
        expect(stranded).toHaveLength(1)
        expect(await source.query("SELECT name FROM core.secrets WHERE tenant_id = $1 AND owner = 'webhooks'", [tenantId])).toEqual([])
        const response = await create()
        expect(response.status).toBe(201)
        const issued = v.object({ webhook: v.object({ id: v.string() }), secret: v.string() }).parse(await response.json())
        expect(issued.webhook.id).toBe(stranded[0]?.id)
        expect(await (await create()).json()).toMatchObject(issued)
        const endpoint = path + '/' + issued.webhook.id
        const update = await request(endpoint, 'PATCH', { status: 'active' }, { 'If-Match': response.headers.get('etag') ?? expect.unreachable() })
        expect(update.status).toBe(200)
        expect(await (await request(endpoint)).json()).toMatchObject({ status: 'active', formIds: [assignedForm] })
        expect(await kernel.secrets?.get({ tenantId, owner: 'webhooks', name: issued.webhook.id })).toBe(issued.secret)
        expect(await assigned.query("SELECT name FROM core.secrets WHERE tenant_id = $1 AND owner = 'webhooks'", [tenantId])).toEqual([])
        expect(await source.query('SELECT id FROM core.webhooks WHERE tenant_id = $1', [tenantId])).toEqual([{ id: retained }])
        const delivery = newId('dlv')
        const event = newId('evt')
        await assigned.query(`INSERT INTO core.webhook_deliveries
          (id,tenant_id,webhook_id,event_id,event_type,form_id,target_hash,payload,status,attempt_count,next_attempt_at)
          VALUES ($1,$2,$3,$4,'form.published',$5,$6,'{}','succeeded',1,NULL)`,
        [delivery, tenantId, issued.webhook.id, event, assignedForm, createHash('sha256').update(target).digest('hex')])
        const details = endpoint + '/deliveries/' + delivery
        expect(await (await request(details)).json()).toMatchObject({ delivery: { id: delivery, status: 'succeeded' } })
        const retry = () => request(details + '/redeliver', 'POST', undefined, { 'Idempotency-Key': 'assigned-redelivery' })
        const accepted = await retry()
        expect(accepted.status).toBe(202)
        const item = await accepted.json()
        expect(item).toMatchObject({ replayOf: delivery, status: 'pending' })
        expect(await (await retry()).json()).toEqual(item)
        expect(await source.query('SELECT id FROM core.webhook_deliveries WHERE tenant_id = $1', [tenantId])).toEqual([])
        expect(await assigned.query('SELECT replay_of FROM core.webhook_deliveries WHERE tenant_id = $1 AND replay_of = $2', [tenantId, delivery]))
          .toEqual([{ replay_of: delivery }])
      } finally { await kernel.stop() }
    })
  })
})

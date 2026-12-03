import { createHash } from 'node:crypto'
import { v } from '@oxog/vld'
import { createIdentitySessions, createWrongformKernel, newId, runCoreMigrations } from '@wrongform/kernel'
import { createHttpApp, createTenantAuthenticator, createWebhookDeliveryRoutes } from '@wrongform/server'
import { expect, test } from 'vitest'
import { seedRealtimeForm } from './draft-realtime-test-fixture.js'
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

import { v } from '@oxog/vld'
import { createWrongformKernel, EventProcessor, newId, runCoreMigrations, SecretKeyRing } from '@wrongform/kernel'
import { registerWebhookOwnerNotices, registerWebhookPlanning, WebhookDeliveries } from '@wrongform/server'
import { expect, test, vi } from 'vitest'
import { seedRealtimeForm } from './draft-realtime-test-fixture.js'
import { PostgresJobQueue } from './pg-boss.js'
import { withTestDatabase } from './test-database.js'

const webhook = v.object({ id: v.string() })
const testUrl = 'https://receiver.example.test/events'
const secret = 'fixture-webhook-secret'
const jobQueue = 'core.webhooks.deliver'

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')('retries one webhook attempt at a time and preserves its scoped signed body', async () => {
  await withTestDatabase(async ({ pool, url }) => {
    await runCoreMigrations(pool)
    const masterKey = Buffer.alloc(32, 33)
    const { database, tenantId, formId, roleId } = await seedRealtimeForm(pool, masterKey)
    await pool.query("UPDATE core.roles SET key = 'owner', is_system = true WHERE tenant_id = $1 AND id = $2", [tenantId, roleId])
    const hook = { id: 'delivery-fixture', trust: 'core' } as const
    const kernel = await createWrongformKernel({ directory: process.cwd(), database, plugins: [],
      secretKeys: new SecretKeyRing(1, [{ version: 1, key: masterKey }]),
      enabledPluginIds: () => new Set([hook.id]), hookLogger: { warn() {}, error() {} },
    })
    const queue = new PostgresJobQueue(url, () => {})
    await queue.start()
    try {
      await queue.ensureQueue(jobQueue)
      await pool.query('GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA pgboss TO wrongform_platform')
      const { consumers } = kernel.events
      const outbox = kernel.events.outbox ?? expect.unreachable('Missing outbox')
      const secrets = kernel.secrets ?? expect.unreachable('Missing secret storage')
      const webhookId = newId('whk')
      await pool.query("INSERT INTO core.webhooks (id,tenant_id,name,url,events,form_ids,status) VALUES ($1,$2,'Fixture',$3,ARRAY['form.published'],ARRAY[$4],'active')",
        [webhookId, tenantId, testUrl, formId])
      await secrets.put({ tenantId, owner: 'webhooks', name: webhookId }, secret)
      const planning = registerWebhookPlanning(consumers)
      const email = vi.fn(async () => ({}))
      const notices = registerWebhookOwnerNotices({ consumers, publicUrl: 'https://forms.example.test', notify: { send: email } })
      const processor = new EventProcessor(outbox, consumers)
      let now = Date.now() + 1_000
      const clock = () => new Date(now)
      let invocations = 0
      kernel.hooks.on(hook, 'webhook.beforeDeliver', () => {
        invocations += 1
        return { payload: { id: 'spoofed', data: { formId, version: 999, privateValue: 'forged' } } }
      })
      const calls: { body: string; timestamp: string }[] = []
      let rejectEveryAttempt = false
      let verifiedPlacementLock = false
      kernel.services.registerWebhookSender(async input => {
        expect(kernel.requests.require().tenantId).toBe(tenantId)
        expect(input.endpoint).toBe(testUrl)
        expect(input.secret).toBe(secret)
        if (!calls.length) {
          await expect(pool.transaction(tx => tx.query('SELECT id FROM core.tenants WHERE id = $1 FOR UPDATE NOWAIT', [tenantId])))
            .rejects.toMatchObject({ code: '55P03' })
          verifiedPlacementLock = true
        }
        calls.push({ body: input.body, timestamp: input.timestamp })
        return { status: calls.length === 1 || rejectEveryAttempt ? 503 : 204, elapsedMs: 21 }
      })
      const deliveries = new WebhookDeliveries(database, kernel, queue, clock)
      async function plan() {
        const event = await outbox.transaction({ tenantId, actor: { kind: 'system' }, now: clock(), requestId: newId('req') }, tx =>
          tx.emit('form.published', { versionId: newId('fv'), version: 1, draftRev: 4 }, { subject: { type: 'form', id: formId } }))
        await processor.consume(planning.id, event)
        const [row] = await pool.query('SELECT id FROM core.webhook_deliveries WHERE tenant_id = $1 AND event_id = $2', [tenantId, event.id])
        return { event, deliveryId: webhook.parse(row).id }
      }
      async function work(deliveryId: string, attempt: number) {
        const [row] = await pool.query('SELECT data FROM pgboss.job WHERE name = $1 AND data = $2::jsonb',
          [jobQueue, { tenantId, deliveryId, attempt }])
        return row?.data ?? expect.unreachable('Expected scoped job')
      }
      const planned = await plan()
      await pool.query('UPDATE core.webhooks SET dead_streak = 3 WHERE tenant_id = $1 AND id = $2', [tenantId, webhookId])
      const placeTenant = (placement: string) => pool.query('UPDATE core.tenants SET db_target = $2 WHERE id = $1', [tenantId, placement])
      await placeTenant('dedicated:webhook-fixture')
      try { expect(await deliveries.enqueueDue()).toBe(0) } finally { await placeTenant('shared') }
      const firstDispatch = await Promise.all([deliveries.enqueueDue(), deliveries.enqueueDue()])
      expect(firstDispatch.reduce((count, result) => count + result, 0)).toBe(1)
      now += 119_999
      expect(await deliveries.enqueueDue()).toBe(0)
      now++
      expect(await deliveries.enqueueDue()).toBe(1)
      const first = await work(planned.deliveryId, 1)
      await placeTenant('dedicated:webhook-fixture')
      try {
        expect(await deliveries.handle(first)).toBe('stale')
        expect(calls).toHaveLength(0)
        expect(await pool.query('SELECT status, attempt_count FROM core.webhook_deliveries WHERE tenant_id = $1 AND id = $2',
          [tenantId, planned.deliveryId])).toEqual([{ status: 'pending', attempt_count: 0 }])
      } finally { await placeTenant('shared') }
      expect(await Promise.all([deliveries.handle(first), deliveries.handle(first)])).toEqual(expect.arrayContaining(['failed', 'stale']))
      expect(verifiedPlacementLock).toBe(true)
      expect(calls).toHaveLength(1)
      expect(JSON.parse(calls[0]?.body ?? '')).toEqual({ ...planned.event, actor: { type: 'system', id: null }, data: { formId } })
      now += 4_999
      expect(await deliveries.enqueueDue()).toBe(0)
      now++
      expect(await deliveries.enqueueDue()).toBe(1)
      expect(await deliveries.handle(await work(planned.deliveryId, 2))).toBe('succeeded')
      expect(await pool.query('SELECT status, dead_streak FROM core.webhooks WHERE tenant_id = $1 AND id = $2',
        [tenantId, webhookId])).toEqual([{ status: 'active', dead_streak: 0 }])
      expect(calls.map(call => call.body)).toEqual([calls[0]?.body, calls[0]?.body])
      expect(Number(calls[1]?.timestamp) - Number(calls[0]?.timestamp)).toBe(5)
      expect(invocations).toBe(1)
      expect(await pool.query(`
        SELECT attempt, outcome, status_code, elapsed_ms FROM core.webhook_delivery_attempts
        WHERE tenant_id = $1 AND delivery_id = $2 ORDER BY attempt
      `, [tenantId, planned.deliveryId])).toEqual([
        { attempt: 1, outcome: 'http_error', status_code: 503, elapsed_ms: 21 },
        { attempt: 2, outcome: 'succeeded', status_code: 204, elapsed_ms: 21 },
      ])
      const foreign = newId('tnt')
      expect(await database.withTenant(foreign, tx => tx.query('SELECT attempt FROM core.webhook_delivery_attempts WHERE delivery_id = $1',
        [planned.deliveryId]))).toEqual([])

      const outdated = await plan()
      expect(await deliveries.enqueueDue()).toBe(1)
      await pool.query("UPDATE core.webhooks SET url = 'https://other.example.test/events' WHERE tenant_id = $1 AND id = $2", [tenantId, webhookId])
      expect(await deliveries.handle(await work(outdated.deliveryId, 1))).toBe('cancelled')
      expect(calls).toHaveLength(2)

      await pool.query('UPDATE core.webhooks SET url = $3, dead_streak = 9 WHERE tenant_id = $1 AND id = $2', [tenantId, webhookId, testUrl])
      rejectEveryAttempt = true
      const unsuccessful = await plan()
      const delays = [5, 30, 120, 600, 3_600, 21_600, 21_600, 21_600, 21_600]
      for (let attempt = 1; attempt <= 10; attempt++) {
        expect(await deliveries.enqueueDue()).toBe(1)
        const status = await deliveries.handle(await work(unsuccessful.deliveryId, attempt))
        expect(status).toBe(attempt === 10 ? 'dead' : 'failed')
        now += (delays[attempt - 1] ?? 0) * 1_000
      }
      expect(await deliveries.enqueueDue()).toBe(0)
      expect(await pool.query('SELECT attempt_count, next_attempt_at FROM core.webhook_deliveries WHERE tenant_id = $1 AND id = $2',
        [tenantId, unsuccessful.deliveryId])).toEqual([{ attempt_count: 10, next_attempt_at: null }])
      expect(invocations).toBe(2)
      expect(await pool.query('SELECT status, dead_streak, revision::int FROM core.webhooks WHERE tenant_id = $1 AND id = $2',
        [tenantId, webhookId])).toEqual([{ status: 'disabled', dead_streak: 10, revision: 2 }])
      const [disabled] = await pool.query("SELECT payload FROM core.outbox WHERE tenant_id = $1 AND type = 'webhook.disabled'", [tenantId])
      expect(await processor.consume(notices.plan.id, disabled?.payload)).toBe('consumed')
      const [notice] = await pool.query("SELECT payload FROM core.outbox WHERE tenant_id = $1 AND type = 'core.webhook_owner_notice_requested'", [tenantId])
      expect(JSON.stringify(notice)).not.toContain('editor@example.test')
      expect(await processor.consume(notices.send.id, notice?.payload)).toBe('consumed')
      expect(await processor.consume(notices.send.id, notice?.payload)).toBe('duplicate')
      expect(email).toHaveBeenCalledExactlyOnceWith({ to: 'editor@example.test', locale: 'en', template: 'webhook-disabled',
        data: { name: 'Fixture', url: `https://forms.example.test/admin/settings/webhooks?endpoint=${webhookId}` } })
    } finally { await queue.close(); await kernel.stop() }
  })
}, 25_000)

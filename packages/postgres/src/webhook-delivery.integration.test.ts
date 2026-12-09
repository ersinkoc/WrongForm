import { AsyncLocalStorage } from 'node:async_hooks'
import { v } from '@oxog/vld'
import { createWrongformKernel, EventProcessor, newId, Outbox, runCoreMigrations, SecretKeyRing } from '@wrongform/kernel'
import type { DatabasePools, SqlExecutor } from '@wrongform/kernel'
import { registerWebhookOwnerNotices, registerWebhookPlanning, WebhookDeliveries } from '@wrongform/server'
import { expect, test, vi } from 'vitest'
import { seedRealtimeForm } from './draft-realtime-test-fixture.js'
import { identityDatabase } from './identity-test-fixture.js'
import { PostgresJobQueue } from './pg-boss.js'
import { withTestDatabase } from './test-database.js'

const webhook = v.object({ id: v.string() })
const scheduledDelivery = webhook.extend({ nextAttemptAt: v.date() })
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

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')('sends assigned deliveries with primary secrets and stops its old queue after reassignment', {
  timeout: 25_000,
}, async () => {
  await withTestDatabase(async ({ pool: source }) => {
    await withTestDatabase(async ({ pool: target, url }) => {
      await Promise.all([runCoreMigrations(source), runCoreMigrations(target)])
      const masterKey = Buffer.alloc(32, 33)
      const { database, tenantId, formId, roleId } = await seedRealtimeForm(source, masterKey)
      await source.query("UPDATE core.roles SET key = 'owner', is_system = true WHERE tenant_id = $1 AND id = $2", [tenantId, roleId])
      const primaryPlace = (name: string) => source.query('UPDATE core.tenants SET db_target = $2 WHERE id = $1', [tenantId, name])
      await primaryPlace('dedicated:webhook-fixture')
      await target.query("INSERT INTO core.plans (id,name,limits) VALUES ('assigned','Assigned','{}')")
      await target.query("INSERT INTO core.tenants (id,slug,name,plan_id,status) VALUES ($1,'assigned','Assigned','assigned','active')", [tenantId])
      const endpoint = newId('whk')
      const insert = `INSERT INTO core.webhooks (id,tenant_id,name,url,events,status)
        VALUES ($1,$2,$3,$4,ARRAY['form.published'],'active')`
      await source.query(insert, [endpoint, tenantId, 'Retained webhook', testUrl])
      await target.query(insert, [endpoint, tenantId, 'Assigned webhook', testUrl])
      const workspace = newId('ws')
      await target.query("INSERT INTO core.workspaces (id,tenant_id,name) VALUES ($1,$2,'Assigned')", [workspace, tenantId])
      await target.query(`INSERT INTO core.forms (id,tenant_id,workspace_id,slug,title,status,draft_schema,created_by)
        VALUES ($1,$2,$3,'assigned-form','Assigned form','draft','{}','fixture')`, [formId, tenantId, workspace])
      const targetDatabase = identityDatabase(target, ['jobs', 'outbox'])
      const queue = new PostgresJobQueue(url, () => {})
      const activeTenantTransaction = new AsyncLocalStorage<boolean>()
      const authority: DatabasePools = {
        ...database,
        withTenant<TResult>(id: string, run: (sql: SqlExecutor) => Promise<TResult>, options?: Parameters<DatabasePools['withTenant']>[2]) {
          if (activeTenantTransaction.getStore()) throw new Error('The primary tenant pool has a single connection')
          return database.withTenant(id, sql => activeTenantTransaction.run(true, () => run(sql)), options)
        },
      }
      const hook = { id: 'webhook-fixture', trust: 'core' } as const
      await source.query("INSERT INTO core.plugin_installations (plugin_id,version,trust,manifest,status) VALUES ($1,'1.0.0','core','{}','installed')", [hook.id])
      await source.query('INSERT INTO core.tenant_plugins (tenant_id,plugin_id,enabled) VALUES ($1,$2,true)', [tenantId, hook.id])
      const kernel = await createWrongformKernel({ directory: process.cwd(), database: authority, plugins: [],
        secretKeys: new SecretKeyRing(1, [{ version: 1, key: masterKey }]), hookLogger: { warn() {}, error() {} },
      })
      const signing = { tenantId, owner: 'webhooks', name: endpoint }
      await kernel.secrets?.put(signing, secret)
      const beforeDelivery = vi.fn()
      kernel.hooks.on(hook, 'webhook.beforeDeliver', beforeDelivery)
      const outbox = new Outbox(targetDatabase, kernel.events.catalog)
      const { consumers } = kernel.events
      const planning = registerWebhookPlanning(consumers)
      const email = vi.fn(async () => ({}))
      const notices = registerWebhookOwnerNotices({ consumers, publicUrl: 'https://forms.example.test', notify: { send: email } })
      const processor = new EventProcessor(outbox, consumers, undefined, database)
      let rejected = false
      let placementLocked = false
      const send = vi.fn(async (input: { readonly secret: string }) => {
        expect(input.secret).toBe(secret)
        await expect(source.transaction(tx => tx.query('SELECT id FROM core.tenants WHERE id = $1 FOR UPDATE NOWAIT', [tenantId])))
          .rejects.toMatchObject({ code: '55P03' })
        placementLocked = true
        return { status: rejected ? 503 : 204, elapsedMs: 1 }
      })
      kernel.services.registerWebhookSender(send)
      let now = new Date()
      async function plan() {
        const event = await outbox.transaction({ tenantId, actor: { kind: 'system' }, now, requestId: newId('req') }, tx =>
          tx.emit('form.published', { versionId: newId('fv'), version: 1, draftRev: 4 }, { subject: { type: 'form', id: formId } }))
        expect(await processor.consume(planning.id, event)).toBe('consumed')
        const [row] = await target.query(`
          SELECT id, next_attempt_at AS "nextAttemptAt" FROM core.webhook_deliveries WHERE tenant_id = $1 AND event_id = $2
        `, [tenantId, event.id])
        const delivery = scheduledDelivery.parse(row)
        // PostgreSQL schedules the delivery at microsecond precision, while the worker clock uses milliseconds.
        now = new Date(delivery.nextAttemptAt.getTime() + 1)
        return delivery.id
      }
      try {
        await queue.start()
        await queue.ensureQueue(jobQueue)
        await target.query('GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA pgboss TO wrongform_platform')
        const deliveries = new WebhookDeliveries(targetDatabase, kernel, queue, () => now,
          { primary: authority, tenantId, reference: 'webhook-fixture' })
        const id = await plan()
        await primaryPlace('shared')
        expect(await deliveries.enqueueDue()).toBe(0)
        await primaryPlace('dedicated:webhook-fixture')
        expect(await deliveries.enqueueDue()).toBe(1)
        const job = { tenantId, deliveryId: id, attempt: 1 }
        await primaryPlace('shared')
        expect(await deliveries.handle(job)).toBe('stale')
        expect(send).not.toHaveBeenCalled()
        await primaryPlace('dedicated:webhook-fixture')
        expect(await deliveries.handle(job)).toBe('succeeded')
        expect(send).toHaveBeenCalledOnce()
        expect(placementLocked).toBe(true)
        expect(beforeDelivery).toHaveBeenCalledOnce()
        expect(await target.query('SELECT outcome FROM core.webhook_delivery_attempts WHERE tenant_id = $1 AND delivery_id = $2', [tenantId, id]))
          .toEqual([{ outcome: 'succeeded' }])
        expect(await source.query('SELECT id FROM core.webhook_deliveries WHERE tenant_id = $1', [tenantId])).toEqual([])

        rejected = true
        const failure = await plan()
        await target.query('UPDATE core.webhooks SET dead_streak = 9 WHERE tenant_id = $1 AND id = $2', [tenantId, endpoint])
        await target.query('UPDATE core.webhook_deliveries SET attempt_count = 9 WHERE tenant_id = $1 AND id = $2', [tenantId, failure])
        expect(await deliveries.enqueueDue()).toBe(1)
        expect(await deliveries.handle({ tenantId, deliveryId: failure, attempt: 10 })).toBe('dead')
        const [disabled] = await target.query("SELECT payload FROM core.outbox WHERE tenant_id = $1 AND type = 'webhook.disabled'", [tenantId])
        expect(await processor.consume(notices.plan.id, disabled?.payload)).toBe('consumed')
        const [notice] = await target.query("SELECT payload FROM core.outbox WHERE tenant_id = $1 AND type = 'core.webhook_owner_notice_requested'", [tenantId])
        expect(await processor.consume(notices.send.id, notice?.payload)).toBe('consumed')
        expect(email).toHaveBeenCalledExactlyOnceWith({ to: 'editor@example.test', locale: 'en', template: 'webhook-disabled',
          data: { name: 'Assigned webhook', url: `https://forms.example.test/admin/settings/webhooks?endpoint=${endpoint}` } })
      } finally { await queue.close(); await kernel.stop() }
    })
  })
})

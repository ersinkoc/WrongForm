import { createDatabasePools, EventCatalog, EventConsumers, EventDeliveries, eventEnvelopeSchema, EventProcessor, newId, Outbox, OutboxDispatcher, PluginEvents, RequestContextStore, runCoreMigrations } from '@wrongform/kernel'
import type { DatabasePool, DatabasePools } from '@wrongform/kernel'
import { expect, test } from 'vitest'
import { PostgresJobQueue } from './pg-boss.js'
import { postgresDriver } from './runtime.js'

function roleUrl(connection: string, role: string) {
  const url = new URL(connection)
  url.username = role
  return url.href
}

async function seedEvent(db: DatabasePool, id: string, tenantId: string | null, type: string) {
  const occurredAt = new Date().toISOString()
  await db.query(`INSERT INTO core.outbox (id, tenant_id, type, version, payload, occurred_at)
    VALUES ($1, $2, $3, 1, $4::jsonb, $5)`, [id, tenantId, type, {
    id, tenantId, type, occurredAt, version: 1, correlationId: 'fixture-dispatch', actor: { type: 'system', id: null },
    data: {}, subject: { type: 'form', id: 'fixture' },
  }, occurredAt])
}

async function exercisePrimaryAuthority(primary: { readonly pool: DatabasePool; readonly database: DatabasePools },
  target: { readonly pool: DatabasePool; readonly database: DatabasePools }, owner: string, content: string, management: string) {
  const readEvent = async (id: string) => {
    const [row] = await target.pool.query('SELECT payload FROM core.outbox WHERE tenant_id = $1 AND id = $2', [owner, id])
    return eventEnvelopeSchema.parse(row?.payload)
  }
  const [contentEvent, managementEvent] = await Promise.all([readEvent(content), readEvent(management)])
  const events = new PluginEvents(new RequestContextStore(), target.database)
  const targetOutbox = events.outbox ?? expect.unreachable('Expected the target outbox')
  const processor = new EventProcessor(targetOutbox, events.consumers, undefined, primary.database)
  let markStarted!: () => void
  let releaseHandler!: () => void
  const started = new Promise<void>(resolve => { markStarted = resolve })
  const finish = new Promise<void>(resolve => { releaseHandler = resolve })
  const plugin = events.consumers.register({ id: 'content-fixture', trust: 'core' }, 'form.*', 'authority', async () => {
    markStarted()
    await finish
  })
  const consumption = processor.consume(plugin.id, contentEvent)
  let disable: Promise<unknown> | undefined
  try {
    await Promise.race([started, consumption.then(result => { throw new Error(`The handler did not start: ${result}`) })])
    disable = primary.pool.query(`UPDATE core.tenant_plugins SET enabled = false
      WHERE tenant_id = $1 AND plugin_id = 'content-fixture' /* wf-fixture-preference-lock */`, [owner])
    await expect.poll(async () => (await primary.pool.query(`SELECT EXISTS (
      SELECT FROM pg_catalog.pg_stat_activity WHERE wait_event_type = 'Lock' AND query LIKE $1
    ) AS waiting`, ['%wf-fixture-preference-lock%']))[0]?.waiting, { timeout: 5_000 }).toBe(true)
  } finally { releaseHandler() }
  await expect(consumption).resolves.toBe('consumed')
  await disable
  expect(await processor.consume(plugin.id, { ...contentEvent, id: newId('evt') })).toBe('inactive')
  const consumedBy = (pool: DatabasePool, consumer: string) => pool.query(
    'SELECT event_id FROM core.event_consumptions WHERE tenant_id = $1 AND consumer = $2', [owner, consumer])
  expect(await consumedBy(primary.pool, plugin.id)).toEqual([])
  expect(await consumedBy(target.pool, plugin.id)).toEqual([{ event_id: content }])

  events.captureAudit({ id: 'audit-fixture', trust: 'core' })
  const audit = 'audit-fixture.audit-core-events'
  const primaryProcessor = new EventProcessor(new Outbox(primary.database, events.catalog), events.consumers)
  expect(await primaryProcessor.consume(audit, managementEvent)).toBe('consumed')
  const rollback = new Error('Cancel target after primary audit')
  await expect(target.database.withTenant(owner, async sql => {
    expect(await processor.consumeWithin(audit, contentEvent, sql, new AbortController().signal)).toBe('consumed')
    throw rollback
  })).rejects.toBe(rollback)
  expect(await consumedBy(target.pool, audit)).toEqual([])
  expect(await processor.consume(audit, contentEvent)).toBe('consumed')
  expect(await consumedBy(target.pool, audit)).toEqual([{ event_id: content }])
  expect(await target.pool.query('SELECT id FROM core.audit_log WHERE tenant_id = $1', [owner])).toEqual([])
  expect(await primary.pool.query('SELECT source_event_id FROM core.audit_log WHERE tenant_id = $1 ORDER BY seq', [owner]))
    .toEqual([{ source_event_id: management }, { source_event_id: content }])
  const chain = await primary.pool.query('SELECT hash, previous_hash FROM core.audit_chain WHERE tenant_id = $1 ORDER BY seq', [owner])
  expect(chain).toHaveLength(2)
  expect(chain[1]?.previous_hash).toBe(chain[0]?.hash)
}

test.runIf(process.env.WRONGFORM_DEDICATED_DATABASE_TEST === '1')('dispatches each event only from its owning database', async () => {
  const primaryUrl = process.env.WRONGFORM_TEST_PRIMARY_EVENTS_DATABASE
  const targetUrl = process.env.WRONGFORM_TEST_DEDICATED_EVENTS_DATABASE
  if (!primaryUrl || !targetUrl) expect.unreachable('Two disposable dispatch fixture databases are required')
  const source = postgresDriver({ url: primaryUrl, max: 2 })
  const target = postgresDriver({ url: targetUrl, max: 1 })
  const primaryQueue = new PostgresJobQueue(roleUrl(primaryUrl, 'wrongform_platform'), () => {})
  const targetQueue = new PostgresJobQueue(roleUrl(targetUrl, 'wrongform_platform'), () => {})
  try {
    await Promise.all([runCoreMigrations(source), runCoreMigrations(target)])
    const owner = newId('tnt')
    const shared = newId('tnt')
    const content = newId('evt')
    const management = newId('evt')
    const sharedContent = newId('evt')
    const platform = newId('evt')
    const foreign = newId('evt')
    for (const pool of [source, target]) {
      await pool.query("INSERT INTO core.plans (id, name, limits) VALUES ('fixture','Fixture','{}')")
      await pool.query(`INSERT INTO core.tenants (id, slug, name, plan_id, status, db_target)
        VALUES ($1,'owner','Owner','fixture','active','dedicated:tenant-a')`, [owner])
    }
    await source.query("INSERT INTO core.tenants (id, slug, name, plan_id, status) VALUES ($1,'shared','Shared','fixture','active')", [shared])
    await source.query(`INSERT INTO core.plugin_installations (plugin_id, version, trust, manifest, status)
      VALUES ('content-fixture','1.0.0','core','{}','installed')`)
    await source.query("INSERT INTO core.tenant_plugins (tenant_id,plugin_id,enabled) VALUES ($1,'content-fixture',true)", [owner])
    await Promise.all([
      seedEvent(source, content, owner, 'form.created'), seedEvent(target, content, owner, 'form.created'),
      seedEvent(source, management, owner, 'member.updated'), seedEvent(target, management, owner, 'member.updated'),
      seedEvent(source, sharedContent, shared, 'form.created'), seedEvent(source, platform, null, 'plan.updated'),
      seedEvent(target, foreign, shared, 'form.created'),
    ])
    const connect = (url: string) => createDatabasePools({
      url: roleUrl(url, 'wrongform_app'), platformUrl: roleUrl(url, 'wrongform_platform'), poolSize: 1,
    }, postgresDriver)
    const primary = await connect(primaryUrl)
    try {
      const dedicated = await connect(targetUrl)
      try {
        await Promise.all([primaryQueue.start(), targetQueue.start()])
        const consumers = new EventConsumers()
        const consumed: string[] = []
        const core = consumers.registerCore('*', 'placement-fixture', event => { consumed.push(event.id) })
        const plugin = consumers.register({ id: 'content-fixture', trust: 'core' }, 'form.*', 'collect')
        await Promise.all([primaryQueue.ensureQueue(`evt.${core.id}`), targetQueue.ensureQueue(`evt.${core.id}`), targetQueue.ensureQueue(`evt.${plugin.id}`)])
        const primaryDispatcher = new OutboxDispatcher(primary, consumers, primaryQueue, undefined, { kind: 'primary' })
        const scope = {
          kind: 'dedicated' as const, tenantId: owner, reference: 'tenant-a', primary,
        }
        const dedicatedDispatcher = new OutboxDispatcher(dedicated, consumers, targetQueue, undefined, scope)
        const pending = (pool: DatabasePool) => pool.query('SELECT id FROM core.outbox WHERE dispatched_at IS NULL ORDER BY id')
        const jobs = (pool: DatabasePool) => pool.query("SELECT name, data->'event'->>'id' AS id FROM pgboss.job ORDER BY name,id")
        const failure = new Error('Cancel queue transaction')
        const failing = new OutboxDispatcher(dedicated, consumers, {
          async enqueueBatch(...args) { await targetQueue.enqueueBatch(...args); throw failure },
        }, undefined, scope)
        await expect(failing.runOnce()).rejects.toBe(failure)
        expect(await jobs(target)).toEqual([])
        expect(await pending(target)).toHaveLength(3)

        expect(await Promise.all([primaryDispatcher.runOnce(), dedicatedDispatcher.runOnce()])).toEqual([3, 1])
        expect(await Promise.all([primaryDispatcher.runOnce(), dedicatedDispatcher.runOnce()])).toEqual([0, 0])
        expect(await jobs(source)).toEqual([management, sharedContent, platform].sort().map(id => ({ name: `evt.${core.id}`, id })))
        expect(await jobs(target)).toEqual([{ name: `evt.${plugin.id}`, id: content }, { name: `evt.${core.id}`, id: content }])
        expect(await pending(source)).toEqual([{ id: content }])
        expect(await pending(target)).toEqual([management, foreign].sort().map(id => ({ id })))

        const contentDelivery = newId('job')
        const managementDelivery = newId('job')
        const now = new Date('2026-12-09T01:00:00Z')
        for (const pool of [source, target]) {
          await pool.query(`INSERT INTO core.event_deliveries (id, tenant_id, consumer, event_id, generation, attempt, status, event)
            SELECT CASE WHEN id = $2 THEN $4 ELSE $5 END, tenant_id, $6, id, 2, 10, 'dead', payload
            FROM core.outbox WHERE tenant_id = $1 AND id IN ($2, $3)`,
          [owner, content, management, contentDelivery, managementDelivery, core.id])
        }
        const primaryDeliveries = new EventDeliveries(primary, new EventProcessor(new Outbox(primary, new EventCatalog()), consumers),
          primaryQueue, () => now, { kind: 'primary' })
        const targetDeliveries = new EventDeliveries(dedicated, new EventProcessor(new Outbox(dedicated, new EventCatalog()), consumers),
          targetQueue, () => now, scope)
        const deliveryIds = (rows: readonly { readonly id: string }[]) => rows.map(row => row.id)
        expect(deliveryIds(await primaryDeliveries.listDead())).toEqual([managementDelivery])
        expect(deliveryIds(await targetDeliveries.listDead())).toEqual([contentDelivery])
        expect(await primaryDeliveries.retryDead(contentDelivery)).toBe(false)
        expect(await targetDeliveries.retryDead(managementDelivery)).toBe(false)
        expect(await primaryDeliveries.retryDead(managementDelivery)).toBe(true)
        expect(await targetDeliveries.retryDead(contentDelivery)).toBe(true)
        // The retained copies can also have outstanding retries from before assignment.
        const due = `UPDATE core.event_deliveries SET status = 'retry_wait', next_attempt_at = $3
          WHERE tenant_id = $1 AND id = $2`
        await source.query(due, [owner, contentDelivery, now])
        await target.query(due, [owner, managementDelivery, now])

        expect(await Promise.all([primaryDeliveries.enqueueDue(), targetDeliveries.enqueueDue()])).toEqual([1, 1])
        const attempt = async (pool: DatabasePool) => {
          const [job] = await pool.query("SELECT data FROM pgboss.job WHERE data->>'generation' = '3'")
          return job?.data
        }
        const [primaryAttempt, targetAttempt] = await Promise.all([attempt(source), attempt(target)])
        expect(primaryAttempt).toMatchObject({ event: { id: management }, generation: 3, attempt: 1 })
        expect(targetAttempt).toMatchObject({ event: { id: content }, generation: 3, attempt: 1 })
        expect(await primaryDeliveries.handle(core.id, targetAttempt)).toBe('stale')
        expect(await targetDeliveries.handle(core.id, primaryAttempt)).toBe('stale')
        expect(await primaryDeliveries.handle(core.id, primaryAttempt)).toBe('consumed')
        expect(await targetDeliveries.handle(core.id, targetAttempt)).toBe('consumed')
        expect(consumed).toEqual([management, content])
        const waiting = `SELECT id, generation, attempt FROM core.event_deliveries WHERE tenant_id = $1 AND status = 'retry_wait'`
        expect(await source.query(waiting, [owner])).toEqual([{ id: contentDelivery, generation: 2, attempt: 10 }])
        expect(await target.query(waiting, [owner])).toEqual([{ id: managementDelivery, generation: 2, attempt: 10 }])
        await exercisePrimaryAuthority({ pool: source, database: primary }, { pool: target, database: dedicated }, owner, content, management)

        const [fresh, queued, retry, dead] = [newId('evt'), newId('evt'), newId('evt'), newId('evt')]
        for (const id of [fresh, queued, retry, dead]) await seedEvent(target, id, owner, 'form.created')
        const [queuedJob] = await target.query('SELECT payload AS event FROM core.outbox WHERE tenant_id = $1 AND id = $2', [owner, queued])
        const [retryId, deadId] = [newId('job'), newId('job')]
        await target.query(`INSERT INTO core.event_deliveries
          (id, tenant_id, consumer, event_id, generation, attempt, status, next_attempt_at, event)
          SELECT CASE WHEN id = $2 THEN $4 ELSE $5 END, tenant_id, $6, id, 0,
            CASE WHEN id = $2 THEN 2 ELSE 10 END, CASE WHEN id = $2 THEN 'retry_wait' ELSE 'dead' END,
            CASE WHEN id = $2 THEN $7::timestamptz ELSE NULL END, payload
          FROM core.outbox WHERE tenant_id = $1 AND id IN ($2, $3)`, [owner, retry, dead, retryId, deadId, core.id, now])
        await source.query("UPDATE core.tenants SET db_target = 'shared' WHERE id = $1", [owner])
        const retainedJobs = await jobs(target)
        const retainedOutbox = await pending(target)
        expect(await targetDeliveries.handle(core.id, queuedJob)).toBe('stale')
        expect(await targetDeliveries.enqueueDue()).toBe(0)
        expect(await targetDeliveries.listDead()).toEqual([])
        expect(await targetDeliveries.retryDead(deadId)).toBe(false)
        expect(await dedicatedDispatcher.runOnce()).toBe(0)
        expect(await jobs(target)).toEqual(retainedJobs)
        expect(await pending(target)).toEqual(retainedOutbox)
        expect(await target.query('SELECT status FROM core.event_deliveries WHERE tenant_id = $1 AND id = $2', [owner, retryId]))
          .toEqual([{ status: 'retry_wait' }])

        await source.query("UPDATE core.tenants SET db_target = 'dedicated:tenant-a' WHERE id = $1", [owner])
        let markLocked!: () => void
        let resume!: () => void
        const locked = new Promise<void>(resolve => { markLocked = resolve })
        const proceed = new Promise<void>(resolve => { resume = resolve })
        const paused = new OutboxDispatcher(dedicated, consumers, {
          async enqueueBatch(...args) {
            markLocked()
            await proceed
            await targetQueue.enqueueBatch(...args)
          },
        }, undefined, scope).runOnce()
        try {
          await Promise.race([locked, paused.then(() => { throw new Error('The target dispatcher did not reach the queue') })])
          await expect(source.transaction(tx => tx.query('SELECT id FROM core.tenants WHERE id = $1 FOR UPDATE NOWAIT', [owner])))
            .rejects.toMatchObject({ code: '55P03' })
        } finally { resume() }
        await expect(paused).resolves.toBe(4)
        expect(await targetDeliveries.handle(core.id, queuedJob)).toBe('consumed')
      } finally { await dedicated.close() }
    } finally { await primary.close() }
  } finally { await Promise.all([targetQueue.close(), primaryQueue.close(), source.close(), target.close()]) }
}, 35_000)

import { createDatabasePools, EventCatalog, EventConsumers, EventDeliveries, EventProcessor, newId, Outbox, OutboxDispatcher, runCoreMigrations } from '@wrongform/kernel'
import type { DatabasePool } from '@wrongform/kernel'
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

test.runIf(process.env.WRONGFORM_DEDICATED_DATABASE_TEST === '1')('dispatches each event only from its owning database', async () => {
  const primaryUrl = process.env.WRONGFORM_TEST_PRIMARY_EVENTS_DATABASE
  const targetUrl = process.env.WRONGFORM_TEST_DEDICATED_EVENTS_DATABASE
  if (!primaryUrl || !targetUrl) expect.unreachable('Two disposable dispatch fixture databases are required')
  const source = postgresDriver({ url: primaryUrl, max: 1 })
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
          kind: 'dedicated' as const, tenantId: owner,
          readEnabledPlugins: (tenantId: string) => primary.withTenant(tenantId, async sql => {
            const rows = await sql.query('SELECT plugin_id FROM core.effective_tenant_plugins($1)', [tenantId])
            return new Set(rows.flatMap(row => typeof row.plugin_id === 'string' ? [row.plugin_id] : []))
          }),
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
      } finally { await dedicated.close() }
    } finally { await primary.close() }
  } finally { await Promise.all([targetQueue.close(), primaryQueue.close(), source.close(), target.close()]) }
}, 25_000)

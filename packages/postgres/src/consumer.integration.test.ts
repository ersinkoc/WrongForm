import { EventCatalog, EventConsumers, EventDeliveries, EventProcessor, newId, Outbox, runCoreMigrations } from '@wrongform/kernel'
import type { DatabasePools } from '@wrongform/kernel'
import { expect, test } from 'vitest'
import { withTestDatabase } from './test-database.js'

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')('reserves a delivery transactionally across concurrent tenant workers', async () => {
  await withTestDatabase(async ({ pool }) => {
    await runCoreMigrations(pool)
    const tenantId = newId('tnt')
    await pool.query("INSERT INTO core.plans (id, name, limits) VALUES ('development', 'Development', '{}')")
    await pool.query("INSERT INTO core.tenants (id, slug, name, status, plan_id) VALUES ($1, 'demo', 'Demo', 'active', 'development')", [tenantId])
    await pool.query(`INSERT INTO core.plugin_installations (plugin_id, version, trust, manifest, status)
      VALUES ('example-plugin', '1.0.0', 'platform', '{}', 'installed')`)
    await pool.query("INSERT INTO core.tenant_plugins (tenant_id, plugin_id, enabled) VALUES ($1, 'example-plugin', true)", [tenantId])
    const db: DatabasePools = {
      withTenant(scope, run) {
        return pool.transaction(async tx => {
          await tx.query('SET LOCAL ROLE wrongform_app')
          await tx.query("SELECT set_config('app.tenant_id', $1, true)", [scope])
          return run(tx)
        })
      },
      async withPlatform() { throw new Error('Expected a tenant transaction') },
      close: () => pool.close(),
    }
    const outbox = new Outbox(db, new EventCatalog())
    const consumers = new EventConsumers()
    const processor = new EventProcessor(outbox, consumers)
    let runs = 0
    const failure = new Error('handler fixture failed')
    const consumer = consumers.register({ id: 'example-plugin', trust: 'platform' }, 'tenant.*', 'handle',
      async (event, { transaction }) => {
        runs++
        await transaction.emit('tenant.updated', event.data, { subject: event.subject })
        if (runs === 1) throw failure
      })
    const event = await outbox.transaction({ tenantId, actor: { kind: 'system' }, now: new Date(), requestId: newId('req') }, tx =>
      tx.emit('tenant.created', { slug: 'demo', planId: 'development' }, { subject: { type: 'tenant', id: tenantId } }))
    await expect(processor.consume(consumer.id, event)).rejects.toBe(failure)
    expect(await pool.query('SELECT event_id FROM core.event_consumptions')).toEqual([])
    expect(await pool.query('SELECT id FROM core.outbox')).toEqual([{ id: event.id }])
    expect((await Promise.all([
      processor.consume(consumer.id, event), processor.consume(consumer.id, event),
    ])).sort()).toEqual(['consumed', 'duplicate'])
    expect(runs).toBe(2)
    expect(await pool.query('SELECT event_id, tenant_id FROM core.event_consumptions')).toEqual([{ event_id: event.id, tenant_id: tenantId }])
    expect(await pool.query("SELECT payload->>'causationId' AS cause FROM core.outbox WHERE id <> $1", [event.id])).toEqual([{ cause: event.id }])

    const deliveries = new EventDeliveries(db, processor, { async enqueueBatch() { throw new Error('Expected an already queued job') } })
    expect(await deliveries.handle(consumer.id, { event })).toBe('duplicate')
    expect(await pool.query('SELECT tenant_id, status FROM core.event_deliveries')).toEqual([{ tenant_id: tenantId, status: 'finished' }])
  })
})

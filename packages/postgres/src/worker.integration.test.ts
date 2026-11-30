import { EventCatalog, EventConsumers, EventDeliveries, EventProcessor, LocalEventNotifications, newId, Outbox, OutboxDispatcher, runCoreMigrations, startEventWorker } from '@wrongform/kernel'
import type { DatabasePools } from '@wrongform/kernel'
import { expect, test, vi } from 'vitest'
import { PostgresJobQueue, postgresOutboxSubscriber } from './pg-boss.js'
import { withTestDatabase } from './test-database.js'

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')(
  'consumes committed outbox deliveries with pg-boss and picks up a durable retry after worker restart',
  async () => {
    await withTestDatabase(async ({ pool, url }) => {
      await runCoreMigrations(pool)
      const reportQueue = vi.fn()
      const queue = new PostgresJobQueue(url, reportQueue)
      await queue.start()
      try {
        const db: DatabasePools = {
          async withTenant() { throw new Error('Expected a platform transaction') },
          withPlatform(_operation, run) { return pool.transaction(run) },
          close: () => pool.close(),
        }
        const outbox = new Outbox(db, new EventCatalog())
        const consumers = new EventConsumers()
        const clock = new Date('2026-11-30T00:00:00Z')
        const now = () => new Date(clock)
        let runs = 0
        consumers.register({ id: 'audit-core', trust: 'core' }, 'tenant.created', 'worker', async (event, { transaction, signal }) => {
          expect(signal.aborted).toBe(false)
          runs++
          await transaction.emit('tenant.updated', event.data, { subject: event.subject })
          if (runs === 1) throw new Error('Handler fixture failed')
        })
        const notifications = new LocalEventNotifications()
        const notice = vi.fn()
        notifications.on('tenant.created', notice)
        const dispatcher = new OutboxDispatcher(db, consumers, queue, notifications)
        const processor = new EventProcessor(outbox, consumers, now)
        const deliveries = new EventDeliveries(db, processor, queue, now)
        const report = vi.fn()
        const start = () => startEventWorker({ dispatcher, deliveries, consumers, queue, subscribe: postgresOutboxSubscriber(url), report })
        const wait = { timeout: 10_000, interval: 50 }
        let stop = await start()
        try {
          const event = await outbox.transaction({ tenantId: null, actor: { kind: 'system' }, now: now(), requestId: newId('req') }, tx =>
            tx.emit('tenant.created', { slug: 'demo', planId: 'starter' }, { subject: { type: 'tenant', id: 'fixture' } }))
          await vi.waitFor(async () => {
            expect(await pool.query('SELECT status, attempt FROM core.event_deliveries')).toEqual([{ status: 'retry_wait', attempt: 2 }])
          }, wait)
          expect(await pool.query('SELECT event_id FROM core.event_consumptions')).toEqual([])
          await stop()
          clock.setTime(clock.getTime() + 5_000)
          stop = await start()
          await vi.waitFor(async () => {
            expect(await pool.query('SELECT event_id FROM core.event_consumptions')).toEqual([{ event_id: event.id }])
          }, wait)
          expect(runs).toBe(2)
          expect(notice).toHaveBeenCalledExactlyOnceWith({ id: event.id, tenantId: null, type: 'tenant.created' })
          expect(await pool.query("SELECT payload->>'causationId' AS cause FROM core.outbox WHERE id <> $1", [event.id])).toEqual([{ cause: event.id }])
          expect(report).not.toHaveBeenCalled()
          expect(reportQueue).not.toHaveBeenCalled()
        } finally {
          await stop()
        }
      } finally {
        await queue.close()
      }
    })
  },
  30_000,
)

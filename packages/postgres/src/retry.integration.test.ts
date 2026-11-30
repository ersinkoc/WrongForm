import { EventCatalog, EventConsumers, EventDeliveries, EventProcessor, newId, Outbox, runCoreMigrations } from '@wrongform/kernel'
import type { DatabasePools, TransactionalJobQueue } from '@wrongform/kernel'
import { expect, test } from 'vitest'
import { PostgresJobQueue } from './pg-boss.js'
import { withTestDatabase } from './test-database.js'

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')(
  'commits the retry decision after rolling back handler SQL and replays a dead delivery',
  async () => {
    await withTestDatabase(async ({ pool, url }) => {
      await runCoreMigrations(pool)
      const queue = new PostgresJobQueue(url, () => {})
      await queue.start()
      try {
        const db: DatabasePools = {
          async withTenant() { throw new Error('Expected a platform transaction') },
          withPlatform(_operation, run) { return pool.transaction(run) },
          close: () => pool.close(),
        }
        const outbox = new Outbox(db, new EventCatalog())
        const consumers = new EventConsumers()
        const processor = new EventProcessor(outbox, consumers)
        let now = Date.UTC(2026, 10, 30)
        let runs = 0
        const sub = consumers.register({ id: 'audit-core', trust: 'core' }, 'tenant.created', 'retry', async (event, ctx) => {
          runs++
          await ctx.transaction.emit('tenant.updated', event.data, { subject: event.subject })
          if (runs <= 10) await ctx.transaction.query('SELECT 1 / 0')
        })
        const name = `evt.${sub.id}`
        await queue.ensureQueue(name)
        const deliveries = new EventDeliveries(db, processor, queue, () => new Date(now))
        const event = await outbox.transaction({ tenantId: null, actor: { kind: 'system' }, now: new Date(now), requestId: newId('req') }, tx =>
          tx.emit('tenant.created', { slug: 'demo', planId: 'development' }, { subject: { type: 'tenant', id: 'global-fixture' } }))
        expect((await Promise.all([
          deliveries.handle(sub.id, { event }), deliveries.handle(sub.id, { event }),
        ])).sort()).toEqual(['retry_wait', 'stale'])
        expect(runs).toBe(1)
        const delays = [5, 30, 120, 600, 3_600, 21_600, 21_600, 21_600, 21_600]
        for (const [index, delay] of delays.entries()) {
          now += delay * 1_000 - 1
          expect(await deliveries.enqueueDue()).toBe(0)
          now++
          if (index === 0) {
            const failure = new Error('queue fixture failed after write')
            const failing: TransactionalJobQueue = {
              async enqueueBatch(...args) { await queue.enqueueBatch(...args); throw failure },
            }
            await expect(new EventDeliveries(db, processor, failing, () => new Date(now)).enqueueDue()).rejects.toBe(failure)
            expect(await pool.query('SELECT id FROM pgboss.job')).toEqual([])
          }
          const batches = await Promise.all([deliveries.enqueueDue(), deliveries.enqueueDue()])
          expect(batches.reduce((sum, count) => sum + count, 0)).toBe(1)
          const attempt = index + 2
          const [job] = await pool.query("SELECT data FROM pgboss.job WHERE data->>'attempt' = $1 AND name = $2", [String(attempt), name])
          expect(job?.data).toEqual({ event, attempt, generation: 0 })
          expect(await deliveries.handle(sub.id, job?.data)).toBe(attempt === 10 ? 'dead' : 'retry_wait')
          expect(await deliveries.handle(sub.id, job?.data)).toBe('stale')
        }
        expect(runs).toBe(10)
        expect(await pool.query('SELECT id FROM core.outbox')).toEqual([{ id: event.id }])
        expect(await pool.query('SELECT event_id FROM core.event_consumptions')).toEqual([])
        const dead = await deliveries.listDead()
        expect(dead).toEqual([{ id: expect.stringMatching(/^job_/), consumer: sub.id, eventId: event.id, tenantId: null, attempt: 10 }])
        const id = dead[0]?.id ?? ''
        expect(await deliveries.retryDead(id)).toBe(true)
        expect(await deliveries.retryDead(id)).toBe(false)
        expect(await deliveries.listDead()).toEqual([])
        expect(await deliveries.enqueueDue()).toBe(1)
        expect(await deliveries.handle(sub.id, { event, attempt: 1, generation: 0 })).toBe('stale')
        const [replay] = await pool.query("SELECT data FROM pgboss.job WHERE data->>'generation' = '1'")
        expect(await deliveries.handle(sub.id, replay?.data)).toBe('consumed')
        expect(runs).toBe(11)
        expect(await pool.query('SELECT status, event FROM core.event_deliveries')).toEqual([{ status: 'finished', event: null }])
        expect(await pool.query('SELECT event_id FROM core.event_consumptions')).toEqual([{ event_id: event.id }])
      } finally {
        await queue.close()
      }
    })
  },
  30_000,
)

import { EventConsumers, OutboxDispatcher } from '@wrongform/kernel'
import type { DatabasePools } from '@wrongform/kernel'
import { expect, test } from 'vitest'
import { PostgresJobQueue } from './pg-boss.js'
import { createOutboxTables, withTestDatabase } from './test-database.js'

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')(
  'dispatches ten thousand events exactly once across concurrent batches and rolls back queue failures',
  async () => {
    await withTestDatabase(async ({ pool, url }) => {
      await createOutboxTables(pool)
      await pool.query('CREATE SCHEMA pgboss')
      const queue = new PostgresJobQueue(url, () => {})
      await queue.start()
      try {
        const consumers = new EventConsumers()
        const subscription = consumers.register({ id: 'audit-core', trust: 'core' }, '*', 'load')
        const name = `evt.${subscription.id}`
        await queue.ensureQueue(name)
        await pool.query(`
          INSERT INTO core.outbox (id, type, version, payload)
          SELECT id, 'tenant.created', 1, jsonb_build_object(
            'id', id, 'type', 'tenant.created', 'version', 1, 'tenantId', NULL,
            'occurredAt', '2026-11-30T00:00:00.000Z',
            'actor', jsonb_build_object('type','system','id',NULL),
            'data', jsonb_build_object('slug','fixture','planId','starter'),
            'subject', jsonb_build_object('type','tenant','id','test'),
            'correlationId', 'req_fixture'
          )
          FROM (SELECT 'evt_' || lpad(n::text, 26, '0') AS id FROM generate_series(1, 10000) n) fixtures
        `)
        const db: DatabasePools = {
          withTenant(_tenantId, run) { return pool.transaction(run) },
          withPlatform(_operation, run) { return pool.transaction(run) },
          close: () => pool.close(),
        }
        const failure = new Error('Fail after queue insert')
        const failing = new OutboxDispatcher(db, consumers, {
          async enqueueBatch(...args) { await queue.enqueueBatch(...args); throw failure },
        })
        await expect(failing.runOnce()).rejects.toBe(failure)
        expect((await pool.query('SELECT count(*)::int AS count FROM pgboss.job'))[0]?.count).toBe(0)
        expect((await pool.query('SELECT count(*)::int AS count FROM core.outbox WHERE dispatched_at IS NULL'))[0]?.count).toBe(10_000)

        const dispatcher = new OutboxDispatcher(db, consumers, queue)
        async function drain() {
          let dispatched = 0
          for (;;) {
            const batch = await dispatcher.runOnce()
            if (batch === 0) return dispatched
            dispatched += batch
          }
        }
        expect((await Promise.all([drain(), drain(), drain()])).reduce((sum, count) => sum + count, 0)).toBe(10_000)
        expect((await pool.query('SELECT count(*)::int AS count FROM core.outbox WHERE dispatched_at IS NULL'))[0]?.count).toBe(0)
        const [counts] = await pool.query(`
          SELECT count(*)::int AS jobs, count(DISTINCT (data->'event'->>'id'))::int AS events
          FROM pgboss.job WHERE name = $1
        `, [name])
        expect(counts).toEqual({ jobs: 10_000, events: 10_000 })
      } finally {
        await queue.close()
      }
    })
  },
  30_000,
)

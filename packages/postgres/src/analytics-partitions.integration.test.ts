import { fileURLToPath } from 'node:url'
import { newId, runMigrations } from '@wrongform/kernel'
import type { JobExecution } from '@wrongform/kernel'
import { startAnalyticsPartitionWorker } from '@wrongform/server'
import { expect, test, vi } from 'vitest'
import { identityDatabase } from './identity-test-fixture.js'
import { withTestDatabase } from './test-database.js'

const plugin = { id: 'analytics', version: '0.1.0', dependsOn: {} } as const
const packageDirectory = fileURLToPath(new URL('../../../plugins/analytics', import.meta.url))

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')('prepares future analytics partitions without moving default events', { timeout: 45_000 }, async () => {
  await withTestDatabase(async ({ pool }) => {
    await runMigrations(pool, { plugins: [{ manifest: plugin, packageDirectory }] })
    const database = identityDatabase(pool, ['jobs'])
    const tenantId = newId('tnt')
    const [clock] = await pool.query(`
      SELECT (date_trunc('month', statement_timestamp() AT TIME ZONE 'UTC') + interval '1 month') AT TIME ZONE 'UTC' AS next,
        (date_trunc('month', statement_timestamp() AT TIME ZONE 'UTC') + interval '3 months') AT TIME ZONE 'UTC' AS third
    `)
    if (!(clock?.next instanceof Date) || !(clock.third instanceof Date)) throw new Error('Missing fixture month bounds')
    const nextPartition = 'events_' + clock.next.toISOString().slice(0, 7).replace('-', '')
    const thirdPartition = 'events_' + clock.third.toISOString().slice(0, 7).replace('-', '')
    await pool.query(`ALTER TABLE plugin_analytics.events DETACH PARTITION plugin_analytics.${nextPartition}`)
    await pool.query(`ALTER TABLE plugin_analytics.${nextPartition} RENAME TO detached_fixture_partition`)
    const append = (date: Date) => database.withTenant(tenantId, tx => tx.query(`
      SELECT plugin_analytics.append_events($1, $2, $3, $4, $5, '[{"kind":"view"}]'::jsonb, 'en', 'desktop')
    `, [tenantId, newId('frm'), newId('fv'), newId('rs'), date]))
    await append(clock.next)
    await expect(database.withTenant(tenantId, tx => tx.query(
      'SELECT plugin_analytics.prepare_event_partitions()',
    ))).rejects.toMatchObject({ code: '42501' })

    let handle: ((execution: JobExecution) => Promise<void>) | undefined
    const configureCron = vi.fn(async () => {})
    const stop = vi.fn(async () => {})
    const reportSkipped = vi.fn()
    const worker = await startAnalyticsPartitionWorker({
      ensureQueue: async () => {},
      configureCron,
      async work(_queue, run) {
        handle = run
        return stop
      },
    }, database, true, reportSkipped)
    try {
      expect(configureCron).toHaveBeenCalledWith('core.analytics.prepare-partitions', '23 2 * * *', 'core')
      const run = handle ?? expect.unreachable('Missing analytics partition worker')
      const prepare = () => run({ id: 'test-partitions', data: { kind: 'cron' }, signal: new AbortController().signal })
      await prepare()
      await prepare()
      expect(reportSkipped).toHaveBeenCalledTimes(2)
      expect(reportSkipped).toHaveBeenCalledWith(1)
      await append(clock.third)
      const events = await database.withTenant(tenantId, tx => tx.query(`
        SELECT tableoid::regclass::text AS relation FROM plugin_analytics.events WHERE tenant_id = $1 ORDER BY occurred_at
      `, [tenantId]))
      expect(events).toEqual([
        { relation: 'plugin_analytics.events_default' },
        { relation: 'plugin_analytics.' + thirdPartition },
      ])
      expect(await pool.query(`
        SELECT c.relrowsecurity AS rls, c.relforcerowsecurity AS forced,
          has_table_privilege('wrongform_app', c.oid, 'SELECT') AS direct,
          EXISTS (SELECT 1 FROM pg_policy p WHERE p.polrelid = c.oid AND p.polname = 'tenant_isolation') AS policy
        FROM pg_class c WHERE c.oid = $1::regclass
      `, ['plugin_analytics.' + thirdPartition])).toEqual([{ rls: true, forced: true, direct: false, policy: true }])
    } finally { await worker() }
  })
})

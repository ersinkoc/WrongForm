import { runCoreMigrations } from '@wrongform/kernel'
import { maintainMonthlyPartitions, startMonthlyPartitionMaintenance } from '@wrongform/server'
import { expect, test, vi } from 'vitest'
import { identityDatabase } from './identity-test-fixture.js'
import { PostgresJobQueue } from './pg-boss.js'
import { withTestDatabase } from './test-database.js'

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')('prepares four UTC months for a partitioned table and keeps direct child access closed', { timeout: 25_000 }, async () => {
  await withTestDatabase(async ({ pool, url }) => {
    await runCoreMigrations(pool)
    const database = identityDatabase(pool, ['jobs'])
    await database.withPlatform('jobs', async tx => {
      await tx.query('ALTER TABLE core.submissions RENAME TO fixture_submissions_heap')
      await tx.query(`
        CREATE TABLE core.submissions (id text, tenant_id text NOT NULL, created_at timestamptz NOT NULL,
          CONSTRAINT fixture_partition_submissions_key PRIMARY KEY (id, created_at)) PARTITION BY RANGE (created_at)
      `)
      await tx.query('ALTER TABLE core.submissions ENABLE ROW LEVEL SECURITY')
      await tx.query('ALTER TABLE core.submissions FORCE ROW LEVEL SECURITY')
      await tx.query(`CREATE POLICY tenant_isolation ON core.submissions
        USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''))`)
      await tx.query('GRANT SELECT, INSERT ON core.submissions TO wrongform_app')
      await tx.query('ALTER TABLE core.outbox RENAME TO fixture_outbox_heap')
      await tx.query('CREATE TABLE core.outbox (id text, tenant_id text, occurred_at timestamptz NOT NULL) PARTITION BY RANGE (occurred_at)')
      await tx.query('ALTER TABLE core.outbox ENABLE ROW LEVEL SECURITY')
      await tx.query('ALTER TABLE core.outbox FORCE ROW LEVEL SECURITY')
      await tx.query('CREATE TABLE core.fixture_outbox_default PARTITION OF core.outbox DEFAULT')
    })
    const children = () => pool.query(`
      SELECT c.relname AS name, c.relrowsecurity AS rls, c.relforcerowsecurity AS forced,
        EXISTS (SELECT 1 FROM pg_catalog.pg_policy p WHERE p.polrelid = c.oid AND p.polname = 'tenant_isolation') AS policy,
        pg_catalog.has_table_privilege('wrongform_app', c.oid, 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER,MAINTAIN') AS direct
      FROM pg_catalog.pg_inherits i JOIN pg_catalog.pg_class c ON c.oid = i.inhrelid
      WHERE i.inhparent = 'core.submissions'::regclass ORDER BY c.relname
    `)
    const report = vi.fn()
    const run = () => maintainMonthlyPartitions(database, new AbortController().signal, report)
    await pool.transaction(async tx => {
      await tx.query('LOCK TABLE ONLY core.submissions IN ACCESS EXCLUSIVE MODE')
      await expect(run()).resolves.toBe(0)
      expect(report).toHaveBeenCalledExactlyOnceWith('submissions')
    })
    expect(await children()).toEqual([])
    report.mockClear()
    const created = await Promise.all([run(), run()])
    expect(created.sort()).toEqual([0, 4])
    const attached = await children()
    expect(attached).toHaveLength(4)
    for (const child of attached) {
      expect(child).toMatchObject({ name: expect.stringMatching(/^submissions_\d{4}_\d{2}$/u), rls: true, forced: true, policy: true, direct: false })
    }
    await expect(run()).resolves.toBe(0)
    expect(await children()).toEqual(attached)
    expect(report).not.toHaveBeenCalled()
    expect(await pool.query("SELECT count(*)::int AS children FROM pg_inherits WHERE inhparent = 'core.outbox'::regclass"))
      .toEqual([{ children: 1 }])
    expect(await pool.query("SELECT relkind FROM pg_class WHERE oid = 'core.submission_events'::regclass")).toEqual([{ relkind: 'r' }])
    const tenantId = 'tnt_01K00000000000000000000001'
    const otherTenant = 'tnt_01K00000000000000000000002'
    await pool.query(`INSERT INTO core.submissions (id, tenant_id, created_at)
      VALUES ('visible',$1,statement_timestamp()), ('other',$2,statement_timestamp())`, [tenantId, otherTenant])
    expect(await database.withTenant(tenantId, tx => tx.query('SELECT id FROM core.submissions'))).toEqual([{ id: 'visible' }])

    const queue = new PostgresJobQueue(url, () => {})
    try {
      await queue.start()
      const stop = await startMonthlyPartitionMaintenance(queue, database, report)
      try {
        expect(await pool.query("SELECT cron FROM pgboss.schedule WHERE name = 'core.partitions.prepare-months'"))
          .toEqual([{ cron: '23 0 * * *' }])
      } finally { await stop() }
    } finally { await queue.close() }
  })
})

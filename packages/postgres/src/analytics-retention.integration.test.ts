import { newId, runMigrations } from '@wrongform/kernel'
import type { DatabasePool } from '@wrongform/kernel'
import { expect, test } from 'vitest'
import { seedRealtimeForm } from './draft-realtime-test-fixture.js'
import { withTestDatabase } from './test-database.js'

const plugin = { id: 'analytics', version: '0.1.0', dependsOn: {} } as const
const pluginRoot = new URL('../../../plugins/analytics', import.meta.url).pathname

function rawEvents(pool: DatabasePool, tenantId: string, sessionId?: string) {
  return pool.query(`
    SELECT count(*)::int AS count, count(DISTINCT tableoid::regclass::text)::int AS partitions
    FROM plugin_analytics.events WHERE tenant_id = $1 ${sessionId ? 'AND session_id = $2' : ''}
  `, sessionId ? [tenantId, sessionId] : [tenantId])
}

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')('purges expired raw events across partitions while preserving aggregates, pending days and active sessions', { timeout: 60_000 }, async () => {
  await withTestDatabase(async ({ pool }) => {
    await runMigrations(pool, { plugins: [{ manifest: plugin, packageDirectory: pluginRoot }] })
    const { database, tenantId, formId } = await seedRealtimeForm(pool, Buffer.alloc(32, 127))
    const other = newId('tnt')
    const version = newId('fv')
    const now = new Date()
    const yesterday = new Date(now.getTime() - 86_400_000)
    const today = now.toISOString().slice(0, 10)
    const dayOld = new Date(Date.now() - 100 * 86_400_000)
    const dayAncient = new Date(Date.now() - 200 * 86_400_000)

    // Recreate the monthly partition an old installation would still hold for the 100-day-old day.
    const [month] = await pool.query(`
      SELECT date_trunc('month', $1::timestamptz AT TIME ZONE 'UTC')::date::text AS start,
        (date_trunc('month', $1::timestamptz AT TIME ZONE 'UTC') + interval '1 month')::date::text AS end
    `, [dayOld])
    const suffix = String(month?.start).replaceAll('-', '').slice(0, 6)
    await pool.query(`CREATE TABLE plugin_analytics.events_${suffix} PARTITION OF plugin_analytics.events
      FOR VALUES FROM ('${String(month?.start)} 00:00:00+00') TO ('${String(month?.end)} 00:00:00+00')`)
    for (const statement of [
      `ALTER TABLE plugin_analytics.events_${suffix} ENABLE ROW LEVEL SECURITY`,
      `ALTER TABLE plugin_analytics.events_${suffix} FORCE ROW LEVEL SECURITY`,
      `CREATE POLICY tenant_isolation ON plugin_analytics.events_${suffix}
        USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''))
        WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''))`,
    ]) await pool.query(statement)

    const append = (tenant: string, respondent: string, at: Date, events: readonly object[]) =>
      database.withTenant(tenant, tx => tx.query('SELECT plugin_analytics.append_events($1, $2, $3, $4, $5, $6::text::jsonb)',
        [tenant, formId, version, respondent, at, JSON.stringify(events)]))
    const dead = newId('rs')
    const live = newId('rs')
    const node = newId('nd')
    await append(tenantId, dead, dayAncient, [{ kind: 'view' }, { kind: 'start' }])
    await append(tenantId, dead, dayOld, [{ kind: 'view' }, { kind: 'start' }])
    await append(tenantId, live, dayOld, [{ kind: 'view' }, { kind: 'field_focus', nodeId: node }])
    await append(tenantId, live, now, [{ kind: 'view' }, { kind: 'submit' }])
    await append(other, newId('rs'), dayOld, [{ kind: 'view' }, { kind: 'start' }])
    await database.withTenant(tenantId, tx => tx.query(
      "SELECT plugin_analytics.append_events($1, $2, $3, $4, $5, '[{\"kind\":\"view\"}]'::jsonb)",
      [tenantId, formId, version, live, yesterday],
    ))

    // Roll every complete day before today so only today remains pending.
    await database.withTenant(tenantId, async tx => {
      for (let day = 0; day < 32; day++) {
        const [row] = await tx.query(
          'SELECT plugin_analytics.roll_up_next_day($1, $2::date) IS NOT NULL AS processed', [tenantId, today])
        if (!row?.processed) break
      }
    })
    await database.withTenant(other, async tx => {
      for (let day = 0; day < 32; day++) {
        const [row] = await tx.query(
          'SELECT plugin_analytics.roll_up_next_day($1, $2::date) IS NOT NULL AS processed', [other, today])
        if (!row?.processed) break
      }
    })
    const aggregatesBefore = await pool.query(
      'SELECT count(*)::int AS count FROM plugin_analytics.daily_form WHERE tenant_id = $1', [tenantId])
    const before = await rawEvents(pool, tenantId, dead)
    expect(before[0]?.count).toBe(4)
    expect(Number(before[0]?.partitions)).toBeGreaterThanOrEqual(2)

    // The nightly worker drives the purge exactly like this: repeated bounded calls until the
    // function reports no further eligible day for the organization.
    await database.withTenant(tenantId, async tx => {
      for (;;) {
        const [row] = await tx.query(
          'SELECT day::text AS day FROM plugin_analytics.purge_expired_events($1, $2::date, 1000, NULL)', [tenantId, today])
        if (!row?.day) break
      }
    })

    expect(await rawEvents(pool, tenantId, dead)).toEqual([{ count: 0, partitions: 0 }])
    // On the first day of a month, yesterday's event is in another partition than today's.
    const recentPartitions = now.getUTCMonth() === yesterday.getUTCMonth() ? 1 : 2
    expect(await rawEvents(pool, tenantId, live)).toEqual([{ count: 5, partitions: recentPartitions + 1 }])
    expect(await rawEvents(pool, other)).toEqual([{ count: 2, partitions: 1 }])
    expect(await pool.query('SELECT count(*)::int AS count FROM plugin_analytics.daily_form WHERE tenant_id = $1', [tenantId]))
      .toEqual(aggregatesBefore)
    const [todayRow] = await pool.query(
      'SELECT count(*)::int AS count FROM plugin_analytics.events WHERE occurred_at >= $1', [today])
    expect(todayRow?.count).toBeGreaterThan(0)

    // The bounded resume contract: a full batch returns the day, a repeated call drains the rest.
    await database.withTenant(other, async tx => {
      const first = await tx.query(
        'SELECT day::text AS day, deleted FROM plugin_analytics.purge_expired_events($1, $2::date, 1, NULL)', [other, today])
      expect(first).toEqual([{ day: expect.any(String), deleted: 1 }])
      const second = await tx.query(
        'SELECT day::text AS day, deleted FROM plugin_analytics.purge_expired_events($1, $2::date, 1, NULL)', [other, today])
      expect(second).toEqual([{ day: expect.any(String), deleted: 1 }])
      const finished = await tx.query(
        'SELECT day::text AS day, deleted FROM plugin_analytics.purge_expired_events($1, $2::date, 1, NULL)', [other, today])
      expect(finished).toEqual([])
    })

    // The organization guard keeps an installation from purging another tenant's rows.
    await database.withTenant(other, async tx => {
      const [row] = await tx.query(
        'SELECT day::text AS day, deleted FROM plugin_analytics.purge_expired_events($1, $2::date, 100, NULL)', [tenantId, today])
      expect(row).toBeUndefined()
      const [privileges] = await tx.query(`
        SELECT has_function_privilege('wrongform_app', 'plugin_analytics.purge_expired_events(text,date,integer,date)', 'EXECUTE') AS callable,
          has_table_privilege('wrongform_app', 'plugin_analytics.events', 'DELETE') AS deletable
      `)
      expect(privileges).toEqual({ callable: true, deletable: true })
    })
  })
})

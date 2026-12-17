import { copyFile, mkdir, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { newId, runMigrations } from '@wrongform/kernel'
import type { JobExecution } from '@wrongform/kernel'
import { startAnalyticsRollupWorker } from '@wrongform/server'
import { expect, test, vi } from 'vitest'
import { seedRealtimeForm } from './draft-realtime-test-fixture.js'
import { withTestDatabase } from './test-database.js'

const plugin = { id: 'analytics', version: '0.1.0', dependsOn: {} } as const
const pluginRoot = fileURLToPath(new URL('../../../plugins/analytics', import.meta.url))
const testDay = '2020-03-10'

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')('stores dashboard definitions under tenant RLS and locks them for assignment', async () => {
  await withTestDatabase(async ({ pool }) => {
    await runMigrations(pool, { plugins: [{ manifest: plugin, packageDirectory: pluginRoot }] })
    const { database, tenantId } = await seedRealtimeForm(pool, Buffer.alloc(32, 127))
    const other = newId('tnt')
    const id = 'dsh_01M96AJ50E0RPA5YPNEPKYMAKG'
    const owner = newId('usr')
    const definition = { name: 'Operations', visibility: { kind: 'private' }, widgets: [], layout: [] }
    const insert = (activeTenant: string, storedTenant: string, dashboardId: string) => database.withTenant(activeTenant, tx => tx.query(`
      INSERT INTO plugin_analytics.dashboards (id, tenant_id, definition, created_by)
      VALUES ($1,$2,$3,$4) RETURNING definition,revision::int,created_by
    `, [dashboardId, storedTenant, definition, owner]))
    expect(await insert(tenantId, tenantId, id)).toEqual([{ definition, revision: 1, created_by: owner }])
    await expect(insert(other, tenantId, 'dsh_01M96AJ50E0RPA5YPNEPKYMAKH')).rejects.toMatchObject({ code: '42501' })
    expect(await database.withTenant(other, tx => tx.query('SELECT id FROM plugin_analytics.dashboards'))).toEqual([])
    expect(await database.withTenant(other, tx => tx.query(`
      UPDATE plugin_analytics.dashboards SET revision = 2 WHERE id = $1 RETURNING id
    `, [id]))).toEqual([])
    await database.withPlatform('tenancy', async tx => {
      await tx.query('SELECT plugin_analytics.lock_tenant_copy()')
      const locks = await tx.query(`SELECT granted FROM pg_catalog.pg_locks WHERE pid = pg_catalog.pg_backend_pid()
        AND relation = 'plugin_analytics.dashboards'::regclass AND mode = 'ShareRowExclusiveLock'`)
      expect(locks).toEqual([{ granted: true }])
    })
  })
}, 25_000)

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')('recalculates isolated daily analytics after upgrades, duplicate events and late completions', { timeout: 45_000 }, async () => {
  await withTestDatabase(async ({ pool }) => {
    const prior = await mkdtemp(join(tmpdir(), 'wrongform-analytics-migration-'))
    try {
      await mkdir(join(prior, 'migrations'))
      await copyFile(join(pluginRoot, 'migrations/0001_events.sql'), join(prior, 'migrations/0001_events.sql'))
      await runMigrations(pool, { plugins: [{ manifest: plugin, packageDirectory: prior }] })
    } finally { await rm(prior, { recursive: true, force: true }) }
    const { database, tenantId, formId } = await seedRealtimeForm(pool, Buffer.alloc(32, 127))
    const [version, legacyVersion] = [newId('fv'), newId('fv')]
    const [session, second, other] = [newId('rs'), newId('rs'), newId('tnt')]
    const [page, otherPage] = [newId('pg'), newId('pg')]
    const [first, last] = [newId('nd'), newId('nd')]
    await database.withTenant(tenantId, tx => tx.query(
      "SELECT plugin_analytics.append_events($1, $2, $3, $4, $5, '[{\"kind\":\"view\"}]'::jsonb)",
      [tenantId, formId, legacyVersion, newId('rs'), new Date(testDay + 'T09:00:00Z')],
    ))
    await runMigrations(pool, { plugins: [{ manifest: plugin, packageDirectory: pluginRoot }] })
    function append(id: string, respondent: string, timestamp: string, events: readonly object[], locale = 'en', device = 'mobile') {
      return database.withTenant(id, tx => tx.query('SELECT plugin_analytics.append_events($1, $2, $3, $4, $5, $6::text::jsonb, $7, $8)',
        [id, formId, version, respondent, new Date(testDay + timestamp), JSON.stringify(events), locale, device]))
    }
    await append(tenantId, session, 'T10:00:00Z', [
      { kind: 'view' }, { kind: 'view' }, { kind: 'start' }, { kind: 'start' },
      { kind: 'page_enter', pageId: page }, { kind: 'field_focus', nodeId: first },
      { kind: 'field_blur', nodeId: first, durationMs: 200, hadError: true },
      { kind: 'validation_error', nodeId: first, code: 'core.required' },
      { kind: 'field_focus', nodeId: last },
      { kind: 'page_leave', pageId: page, durationMs: 500 },
      { kind: 'abandon', pageId: otherPage },
    ])
    await append(tenantId, second, 'T10:10:00Z', [{ kind: 'view' }, { kind: 'submit' }])
    await append(other, newId('rs'), 'T11:00:00Z', [{ kind: 'view' }, { kind: 'start' }])

    const ensureQueue = vi.fn(async () => {})
    const configureCron = vi.fn(async () => {})
    const stop = vi.fn(async () => {})
    let handler: ((job: JobExecution) => Promise<void>) | undefined
    const worker = await startAnalyticsRollupWorker({
      ensureQueue, configureCron,
      async work(queue, run) {
        expect(queue).toBe('core.analytics.rollup')
        handler = run
        return stop
      },
    }, database, true)
    expect(ensureQueue).toHaveBeenCalledWith('core.analytics.rollup')
    expect(configureCron).toHaveBeenCalledWith('core.analytics.rollup', '10 3 * * *', 'core')
    const run = handler ?? expect.unreachable('Missing rollup worker')
    const rollup = () => run({ id: 'daily-analytics', data: { kind: 'cron' }, signal: new AbortController().signal })
    try {
      await rollup()
      const forms = () => pool.query(`
        SELECT form_version_id, locale, device, views::int, starts::int, submissions::int FROM plugin_analytics.daily_form
        WHERE tenant_id = $1 AND day = $2 ORDER BY views DESC
      `, [tenantId, testDay])
      const pages = () => pool.query(`
        SELECT page_id, entries::int, exits::int, duration_ms::int, abandons::int FROM plugin_analytics.daily_page
        WHERE tenant_id = $1 AND day = $2 ORDER BY entries DESC
      `, [tenantId, testDay])
      const fields = () => pool.query(`
        SELECT node_id, focuses::int, blurs::int, duration_ms::int, error_blurs::int, validation_errors::int, abandons::int
        FROM plugin_analytics.daily_field WHERE tenant_id = $1 AND day = $2 ORDER BY blurs DESC
      `, [tenantId, testDay])
      const initialForms = [
        { form_version_id: version, locale: 'en', device: 'mobile', views: 2, starts: 1, submissions: 1 },
        { form_version_id: legacyVersion, locale: 'und', device: 'unknown', views: 1, starts: 0, submissions: 0 },
      ]
      expect(await forms()).toEqual(initialForms)
      expect(await pages()).toEqual([
        { page_id: page, entries: 1, exits: 1, duration_ms: 500, abandons: 0 },
        { page_id: otherPage, entries: 0, exits: 0, duration_ms: 0, abandons: 1 },
      ])
      expect(await fields()).toEqual([
        { node_id: first, focuses: 1, blurs: 1, duration_ms: 200, error_blurs: 1, validation_errors: 1, abandons: 0 },
        { node_id: last, focuses: 1, blurs: 0, duration_ms: 0, error_blurs: 0, validation_errors: 0, abandons: 1 },
      ])
      await rollup()
      expect(await forms()).toEqual(initialForms)

      await append(tenantId, session, 'T09:59:00Z', [{ kind: 'view' }], 'tr', 'desktop')
      await append(tenantId, session, 'T11:01:00Z', [{ kind: 'submit' }])
      await rollup()
      expect(await forms()).toEqual(expect.arrayContaining([
        { form_version_id: version, locale: 'en', device: 'mobile', views: 1, starts: 0, submissions: 1 },
        { form_version_id: version, locale: 'tr', device: 'desktop', views: 1, starts: 1, submissions: 1 },
        initialForms[1],
      ]))
      expect((await pages()).find(row => row.page_id === otherPage)?.abandons).toBe(0)
      expect((await fields()).find(row => row.node_id === last)?.abandons).toBe(0)

      await database.withTenant(other, async tx => {
        expect(await tx.query('SELECT views FROM plugin_analytics.daily_form WHERE tenant_id = $1', [tenantId])).toEqual([])
        const [access] = await tx.query(`
          SELECT has_function_privilege('plugin_analytics.lock_tenant_copy()', 'EXECUTE') AS "canLock"
        `)
        expect(access?.canLock).toBe(false)
      })
      expect(await pool.query('SELECT views FROM plugin_analytics.daily_form WHERE tenant_id = $1', [other])).toEqual([])
      await database.withPlatform('tenancy', async tx => {
        await tx.query('SELECT plugin_analytics.lock_tenant_copy()')
        const [lock] = await tx.query(`
          SELECT EXISTS (SELECT FROM pg_catalog.pg_locks WHERE pid = pg_catalog.pg_backend_pid()
            AND relation = 'plugin_analytics.daily_field'::regclass AND mode = 'ShareRowExclusiveLock' AND granted) AS locked,
            has_table_privilege('plugin_analytics.daily_field', 'UPDATE') AS writable
        `)
        expect(lock).toEqual({ locked: true, writable: false })
      })
    } finally { await worker() }
    expect(stop).toHaveBeenCalledOnce()
  })
})

import { createWrongformKernel, emptySchema, newId, runCoreMigrations } from '@wrongform/kernel'
import { createExportScheduleDispatcher } from '@wrongform/server'
import { expect, test } from 'vitest'
import { seedRealtimeForm } from './draft-realtime-test-fixture.js'
import { PostgresJobQueue } from './pg-boss.js'
import { withTestDatabase } from './test-database.js'

const runInPostgres = test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')
const permissions = ['submissions:read', 'submissions:export']

runInPostgres('advances one overdue schedule and queues only its currently eligible recipients under competing workers', { timeout: 20_000 }, async () => {
  await withTestDatabase(async ({ pool, url }) => {
    await runCoreMigrations(pool)
    const { database, tenantId, formId, roleId } = await seedRealtimeForm(pool, Buffer.alloc(32, 99))
    const versionId = newId('fv')
    await pool.query(`INSERT INTO core.form_versions (id,tenant_id,form_id,version,schema,schema_hash,plugin_lock,draft_rev,published_by)
      VALUES ($3,$1,$2,1,$4::jsonb,'fixture','{}',0,'fixture')`, [tenantId, formId, versionId, emptySchema('en')])
    const [form] = await pool.query(`UPDATE core.forms SET current_version_id = $3, status = 'published'
      WHERE tenant_id = $1 AND id = $2 RETURNING created_by`, [tenantId, formId, versionId])
    if (typeof form?.created_by !== 'string') throw new Error('Missing fixture owner')
    const owner = form.created_by
    const recipient = newId('usr')
    const denied = newId('usr')
    const reader = newId('rol')
    await pool.query("UPDATE core.roles SET permissions = $3::text[] WHERE tenant_id = $1 AND id = $2", [tenantId, roleId, permissions])
    await pool.query(`INSERT INTO core.roles (id,tenant_id,key,name,permissions)
      VALUES ($1,$2,'test-reader','Reader',ARRAY['submissions:read'])`, [reader, tenantId])
    await pool.query(`INSERT INTO core.users (id,email,name,locale) VALUES
      ($1,'eligible@example.test','Eligible','tr'),($2,'denied@example.test','Denied','en')`, [recipient, denied])
    await pool.query(`INSERT INTO core.memberships (id,tenant_id,user_id,role_id,status) VALUES
      ($1,$2,$3,$4,'active'),($5,$2,$6,$7,'active')`, [newId('mem'), tenantId, recipient, roleId, newId('mem'), denied, reader])
    await pool.query(`INSERT INTO core.submissions (id,tenant_id,form_id,form_version_id,number,status,"values",meta)
      VALUES ($4,$1,$2,$3,1,'new','{}','{}')`, [tenantId, formId, versionId, newId('sub')])
    await pool.query(`INSERT INTO core.plugin_installations (plugin_id, version, trust, manifest, status, candidate_digest)
      VALUES ('exports-core', '0.1.0', 'core', '{}', 'installed', 'fixture-job')`)
    await pool.query("INSERT INTO core.tenant_plugins (tenant_id,plugin_id,enabled) VALUES ($1,'exports-core',true)", [tenantId])
    const schedule = newId('esc')
    await pool.query(`INSERT INTO core.export_schedules (id,tenant_id,form_id,created_by,name,cron,time_zone,format,query,recipient_ids,next_at)
      VALUES ($1,$2,$3,$4,'Morning export','0 9 * * *','Europe/Tallinn','csv','{"columns":["number"]}',$5::text[],$6)`,
    [schedule, tenantId, formId, owner, [owner, recipient, denied], new Date('2026-03-26T07:00:00Z')])
    const realKernel = await createWrongformKernel({ directory: process.cwd(), database, plugins: [], hookLogger: { warn() {}, error() {} } })
    try {
      const kernel = { ...realKernel, isCurrentPlugin: (id: string, candidate: string | null) => id === 'exports-core' && candidate === 'fixture-job' }
      kernel.registries.exports.registerForReload('exports-core', { name: 'csv', label: { en: 'CSV' }, mime: 'text/csv', extension: 'csv',
        async write() { throw new Error('A schedule queues the writer separately') } })
      const queue = new PostgresJobQueue(url, () => {})
      const dispatcher = createExportScheduleDispatcher({ database, kernel, clock: queue, storageAvailable: true,
        report: () => expect.unreachable('Export schedule transaction failed') })
      const signal = new AbortController().signal
      const now = new Date('2026-03-28T07:06:00Z')
      const total = (await Promise.all([dispatcher.dispatchDue(now, signal), dispatcher.dispatchDue(now, signal)]))
        .reduce((sum, count) => sum + count, 0)
      expect(total).toBe(1)
      const [run] = await pool.query('SELECT next_at, last_run_at, last_queued_count, last_failure_code FROM core.export_schedules WHERE id = $1 AND tenant_id = $2',
        [schedule, tenantId])
      expect(run).toEqual({ next_at: new Date('2026-03-29T06:00:00Z'), last_run_at: now, last_queued_count: 2, last_failure_code: null })
      const jobs = await pool.query(`SELECT requested_by, requested_by_kind, locale, form_version_id, latest_number::int, query, status
        FROM core.exports WHERE tenant_id = $1 ORDER BY locale`, [tenantId])
      expect(jobs).toEqual([{ requested_by: owner, requested_by_kind: 'user', locale: 'en', form_version_id: versionId,
        latest_number: 1, query: { columns: ['number'] }, status: 'queued' }, { requested_by: recipient, requested_by_kind: 'user', locale: 'tr',
        form_version_id: versionId, latest_number: 1, query: { columns: ['number'] }, status: 'queued' }])
      expect(await pool.query("SELECT id FROM core.outbox WHERE tenant_id = $1 AND type = 'core.export_requested'", [tenantId])).toHaveLength(2)
      expect(await dispatcher.dispatchDue(now, signal)).toBe(0)

      await pool.query("UPDATE core.roles SET permissions = ARRAY['submissions:read'] WHERE tenant_id = $1 AND id = $2", [tenantId, roleId])
      expect(await dispatcher.dispatchDue(new Date('2026-03-29T06:02:00Z'), signal)).toBe(1)
      const [skipped] = await pool.query('SELECT next_at, last_queued_count, last_failure_code FROM core.export_schedules WHERE id = $1 AND tenant_id = $2',
        [schedule, tenantId])
      expect(skipped).toEqual({ next_at: new Date('2026-03-30T06:00:00Z'), last_queued_count: 0, last_failure_code: 'auth.forbidden' })
      expect(await pool.query("SELECT id FROM core.outbox WHERE tenant_id = $1 AND type = 'core.export_requested'", [tenantId])).toHaveLength(2)
    } finally { await realKernel.stop() }
  })
})

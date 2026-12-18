import { v } from '@oxog/vld'
import { createIdentitySessions, createWrongformKernel, emptySchema, newId, runCoreMigrations } from '@wrongform/kernel'
import type { TenantContentRouter } from '@wrongform/kernel'
import { createExportScheduleDispatcher, createExportScheduleRoutes, createHttpApp, createTenantAuthenticator, sessionCookies } from '@wrongform/server'
import { expect, test } from 'vitest'
import { seedRealtimeForm } from './draft-realtime-test-fixture.js'
import { PostgresJobQueue } from './pg-boss.js'
import { identityDatabase } from './identity-test-fixture.js'
import { withTestDatabase } from './test-database.js'

const runInPostgres = test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')
const permissions = ['submissions:read', 'submissions:export']

runInPostgres.each(['shared', 'assigned'] as const)(
  'advances one overdue schedule and queues only its currently eligible recipients under competing workers (%s)', { timeout: 25_000 }, async mode => {
    await withTestDatabase(async authority => {
      if (mode === 'shared') await exerciseSchedules(authority, authority)
      else await withTestDatabase(async target => exerciseSchedules(authority, target))
    })
  })

type Fixture = Parameters<Parameters<typeof withTestDatabase>[0]>[0]

async function exerciseSchedules({ pool: authority }: Fixture, { pool, url }: Fixture) {
  await runCoreMigrations(authority)
  const masterKey = Buffer.alloc(32, 99)
  const { database: primary, tenantId, formId, roleId, cookie, csrfToken } = await seedRealtimeForm(authority, masterKey)
  const reference = 'schedule-fixture'
  const assigned = pool !== authority
  let database = primary
  let content: Pick<TenantContentRouter, 'read' | 'write'> | undefined
  if (assigned) {
    await runCoreMigrations(pool)
    const [original] = await authority.query('SELECT workspace_id, created_by FROM core.forms WHERE tenant_id = $1 AND id = $2', [tenantId, formId])
    const { workspace_id: workspace, created_by: owner } = v.object({ workspace_id: v.string(), created_by: v.string() }).parse(original)
    await authority.query('UPDATE core.tenants SET db_target = $2 WHERE id = $1', [tenantId, 'dedicated:' + reference])
    await pool.query("INSERT INTO core.plans (id,name,limits) VALUES ('realtime-test','Assigned','{}')")
    await pool.query("INSERT INTO core.tenants (id,slug,name,plan_id,status) VALUES ($1,'assigned','Assigned','realtime-test','active')", [tenantId])
    await pool.query("INSERT INTO core.workspaces (id,tenant_id,name) VALUES ($1,$2,'Assigned')", [workspace, tenantId])
    await pool.query(`INSERT INTO core.forms (id,tenant_id,workspace_id,slug,title,status,draft_schema,created_by)
      VALUES ($1,$2,$3,'assigned-form','Assigned form','draft',$4,$5)`, [formId, tenantId, workspace, emptySchema('en'), owner])
    database = identityDatabase(pool, ['jobs'])
    content = { read: (id, _, run) => database.withTenant(id, run, { snapshot: true }), write: (id, _, run) => database.withTenant(id, run) }
  }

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
  await authority.query("UPDATE core.roles SET permissions = $3::text[] WHERE tenant_id = $1 AND id = $2", [tenantId, roleId, permissions])
  await authority.query(`INSERT INTO core.roles (id,tenant_id,key,name,permissions)
    VALUES ($1,$2,'test-reader','Reader',ARRAY['submissions:read'])`, [reader, tenantId])
  await authority.query(`INSERT INTO core.users (id,email,name,locale) VALUES
    ($1,'eligible@example.test','Eligible','tr'),($2,'denied@example.test','Denied','en')`, [recipient, denied])
  await authority.query(`INSERT INTO core.memberships (id,tenant_id,user_id,role_id,status) VALUES
    ($1,$2,$3,$4,'active'),($5,$2,$6,$7,'active')`, [newId('mem'), tenantId, recipient, roleId, newId('mem'), denied, reader])
  await pool.query(`INSERT INTO core.submissions (id,tenant_id,form_id,form_version_id,number,status,"values",meta)
    VALUES ($4,$1,$2,$3,1,'new','{}','{}')`, [tenantId, formId, versionId, newId('sub')])
  await authority.query(`INSERT INTO core.plugin_installations (plugin_id, version, trust, manifest, status, candidate_digest)
    VALUES ('exports-core', '0.1.0', 'core', '{}', 'installed', 'fixture-job')`)
  await authority.query("INSERT INTO core.tenant_plugins (tenant_id,plugin_id,enabled) VALUES ($1,'exports-core',true)", [tenantId])
  const schedule = newId('esc')
  const insertSchedule = (db: Fixture['pool']) => db.query(`INSERT INTO core.export_schedules (id,tenant_id,form_id,created_by,name,cron,time_zone,format,query,recipient_ids,next_at)
    VALUES ($1,$2,$3,$4,'Morning export','0 9 * * *','Europe/Tallinn','csv','{"columns":["number"]}',$5::text[],$6)`,
  [schedule, tenantId, formId, owner, [owner, recipient, denied], new Date('2026-03-26T07:00:00Z')])
  await insertSchedule(pool)
  if (assigned) await insertSchedule(authority)
  const realKernel = await createWrongformKernel({ directory: process.cwd(), database: primary, plugins: [], hookLogger: { warn() {}, error() {} } })
  try {
    const kernel = { ...realKernel, isCurrentPlugin: (id: string, candidate: string | null) => id === 'exports-core' && candidate === 'fixture-job' }
    kernel.registries.exports.registerForReload('exports-core', { name: 'csv', label: { en: 'CSV' }, mime: 'text/csv', extension: 'csv',
      async write() { throw new Error('A schedule queues the writer separately') } })
    const queue = new PostgresJobQueue(url, () => {})
    const workerOptions = { kernel, clock: queue, storageAvailable: true, report: () => expect.unreachable('Export schedule transaction failed') }
    const dispatcher = createExportScheduleDispatcher({ ...workerOptions, database, ...(assigned && { assignment: { primary, tenantId, reference } }) })
    const signal = new AbortController().signal
    const now = new Date('2026-03-28T07:06:00Z')
    if (content) {
      const current = createExportScheduleDispatcher({ ...workerOptions, database: primary })
      expect(await current.dispatchDue(now, signal)).toBe(0)
      expect(await authority.query('SELECT last_run_at FROM core.export_schedules WHERE tenant_id = $1 AND id = $2', [tenantId, schedule]))
        .toEqual([{ last_run_at: null }])
      const publicUrl = 'https://schedule.example.test'
      const resolvePermissions = kernel.authorization?.resolvePermissions ?? expect.unreachable('Missing authorization')
      const sessions = createIdentitySessions(primary, { masterKey })
      const app = createHttpApp({ version: '1.0.0', readiness: { postgres: () => true, migrations: () => true, criticalPlugins: () => true },
        security: { requests: kernel.requests, publicUrl, authenticate: createTenantAuthenticator({
          database: primary, sessions, resolvePermissions,
        }) },
        routes: createExportScheduleRoutes({ ...workerOptions, content }),
      })
      const route = publicUrl + '/api/v1/forms/' + formId + '/export-schedules'
      const get = (path = '') => app.fetch(new Request(route + path, { headers: { cookie } }))
      expect(await (await get('/recipients?q=Eligible')).json()).toMatchObject({ items: [{ id: recipient, name: 'Eligible' }] })
      const create = () => app.fetch(new Request(route, { method: 'POST', headers: { cookie, origin: publicUrl, 'x-wf-csrf': csrfToken,
        'content-type': 'application/json', 'idempotency-key': 'assigned-schedule' },
      body: JSON.stringify({ name: 'Paused export', cron: '0 9 * * *', timeZone: 'Europe/Tallinn',
        format: 'csv', query: { columns: ['number'] }, recipientIds: [owner, recipient], enabled: false }) }))
      const first = await create()
      expect(first.status).toBe(201)
      const created = v.object({ id: v.string(), enabled: v.boolean() }).parse(await first.json())
      expect(await (await create()).json()).toMatchObject(created)
      const item = '/' + created.id
      const opened = await get(item)
      expect(opened.status).toBe(200)
      expect(await opened.json()).toMatchObject(created)
      const etag = opened.headers.get('etag') ?? expect.unreachable('Expected the schedule revision')
      const other = await sessions.issue(recipient, { mfaSatisfied: false })
      await sessions.switchTenant(other, tenantId)
      const otherCookie = sessionCookies(other).map(value => value.split(';', 1)[0]).join('; ')
      expect((await app.fetch(new Request(route + item, { headers: { cookie: otherCookie } }))).status).toBe(404)
      const update = (session = cookie, csrf = csrfToken) => app.fetch(new Request(route + item, { method: 'PATCH',
        headers: { cookie: session, origin: publicUrl, 'x-wf-csrf': csrf, 'content-type': 'application/json', 'if-match': etag },
        body: JSON.stringify({ name: 'Renamed paused export' }),
      }))
      expect((await update(otherCookie, other.csrfToken)).status).toBe(404)
      const saved = await update()
      expect(saved.status).toBe(200)
      expect(await saved.json()).toMatchObject({ ...created, name: 'Renamed paused export' })
      expect((await update()).status).toBe(409)
      const listed = v.object({ items: v.array(v.object({ id: v.string() })) }).parse(await (await get()).json())
      expect(listed.items.map(item => item.id)).toEqual([created.id, schedule])
      expect(await authority.query('SELECT id FROM core.export_schedules WHERE tenant_id = $1 ORDER BY id', [tenantId])).toEqual([{ id: schedule }])
      await authority.query("UPDATE core.tenants SET db_target = 'shared' WHERE id = $1", [tenantId])
      try { expect(await dispatcher.dispatchDue(now, signal)).toBe(0) } finally {
        await authority.query('UPDATE core.tenants SET db_target = $2 WHERE id = $1', [tenantId, 'dedicated:' + reference])
      }
    }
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
    if (assigned) expect(await authority.query('SELECT id FROM core.exports WHERE tenant_id = $1', [tenantId])).toEqual([])

    await authority.query("UPDATE core.roles SET permissions = ARRAY['submissions:read'] WHERE tenant_id = $1 AND id = $2", [tenantId, roleId])
    expect(await dispatcher.dispatchDue(new Date('2026-03-29T06:02:00Z'), signal)).toBe(1)
    const [skipped] = await pool.query('SELECT next_at, last_queued_count, last_failure_code FROM core.export_schedules WHERE id = $1 AND tenant_id = $2',
      [schedule, tenantId])
    expect(skipped).toEqual({ next_at: new Date('2026-03-30T06:00:00Z'), last_queued_count: 0, last_failure_code: 'auth.forbidden' })
    expect(await pool.query("SELECT id FROM core.outbox WHERE tenant_id = $1 AND type = 'core.export_requested'", [tenantId])).toHaveLength(2)

    await authority.query('UPDATE core.roles SET permissions = $3::text[] WHERE tenant_id = $1 AND id = $2', [tenantId, roleId, permissions])
    const secondSchedule = newId('esc')
    await pool.query(`INSERT INTO core.export_schedules (id,tenant_id,form_id,created_by,name,cron,time_zone,format,query,recipient_ids,next_at)
      SELECT $3,tenant_id,form_id,created_by,'Second morning export',cron,time_zone,format,query,recipient_ids,next_at
      FROM core.export_schedules WHERE tenant_id = $1 AND id = $2`, [tenantId, schedule, secondSchedule])
    const filler = Array.from({ length: 97 }, () => newId('exp'))
    await pool.query(`INSERT INTO core.exports (id, tenant_id, form_id, form_version_id, format, locale, query,
      latest_number, requested_by, requested_by_kind, status, attempt_id)
      SELECT id,$1,$2,$3,'csv','en','{}',1,$4,'user', 'running','fixture-attempt' FROM unnest($5::text[]) AS id`,
    [tenantId, formId, versionId, owner, filler])
    const retryAt = new Date('2026-03-30T06:02:00Z')
    const scheduled = [schedule, secondSchedule]
    const schedules = () => pool.query(`SELECT next_at, last_run_at, last_queued_count, last_failure_code FROM core.export_schedules
      WHERE tenant_id = $1 AND id = ANY($2::text[]) ORDER BY id`, [tenantId, scheduled])
    const before = await schedules()
    const countExports = () => pool.query(`SELECT count(*)::int AS pending FROM core.exports
      WHERE tenant_id = $1 AND status IN ('queued','running')`, [tenantId])
    const countEvents = () => pool.query(`SELECT count(*)::int AS events FROM core.outbox WHERE tenant_id = $1
      AND type IN ('core.export_requested', 'export.schedule_fired')`, [tenantId])
    const eventsBefore = await countEvents()
    expect(await countExports()).toEqual([{ pending: 99 }])
    expect(await dispatcher.dispatchDue(retryAt, signal)).toBe(0)
    expect(await schedules()).toEqual(before)
    expect(await countEvents()).toEqual(eventsBefore)
    expect(await countExports()).toEqual([{ pending: 99 }])

    async function releaseCapacity(ids: readonly string[]) {
      await pool.query(`UPDATE core.exports SET status = 'failed', attempt_id = NULL, failure_code = 'fixture_complete',
        completed_at = $3 WHERE tenant_id = $1 AND id = ANY($2::text[])`, [tenantId, ids, retryAt])
    }
    await releaseCapacity(filler.slice(0, 1))
    const successes = await Promise.all([dispatcher.dispatchDue(retryAt, signal), dispatcher.dispatchDue(retryAt, signal)])
    expect(successes.reduce((sum, count) => sum + count, 0)).toBe(1)
    expect(await countExports()).toEqual([{ pending: 100 }])
    expect((await schedules()).filter(entry => entry.last_queued_count === 2)).toHaveLength(1)
    expect(await dispatcher.dispatchDue(retryAt, signal)).toBe(0)

    await releaseCapacity(filler.slice(1, 3))
    expect(await dispatcher.dispatchDue(retryAt, signal)).toBe(1)
    expect(await countExports()).toEqual([{ pending: 100 }])
    expect(await schedules()).toEqual(Array.from({ length: 2 }, () => ({ next_at: new Date('2026-03-31T06:00:00Z'),
      last_run_at: retryAt, last_queued_count: 2, last_failure_code: null })))
    expect(await pool.query("SELECT id FROM core.outbox WHERE tenant_id = $1 AND type = 'core.export_requested'", [tenantId])).toHaveLength(6)
  } finally { await realKernel.stop() }
}

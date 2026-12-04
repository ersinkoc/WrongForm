import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createWrongformKernel, emptySchema, EventProcessor, newId, runCoreMigrations } from '@wrongform/kernel'
import { createLocalStorage, createResponseExportJob, registerResponseExportRequests, startResponseExportWorker } from '@wrongform/server'
import { expect, test } from 'vitest'
import { seedRealtimeForm } from './draft-realtime-test-fixture.js'
import { PostgresJobQueue } from './pg-boss.js'
import { withTestDatabase } from './test-database.js'

const runInPostgres = test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')

runInPostgres('completes one export under racing deliveries and honors a live permission change before publication', { timeout: 20_000 }, async () => {
  await withTestDatabase(async ({ pool, url }) => {
    await runCoreMigrations(pool)
    const { database, tenantId, formId, roleId } = await seedRealtimeForm(pool, Buffer.alloc(32, 71))
    const versionId = newId('fv')
    await pool.query(`INSERT INTO core.form_versions (id,tenant_id,form_id,version,schema,schema_hash,plugin_lock,draft_rev,published_by)
      VALUES ($3,$1,$2,1,$4::jsonb,'fixture','{}',0,'fixture')`, [tenantId, formId, versionId, emptySchema('en')])
    await pool.query("UPDATE core.forms SET current_version_id = $3, status = 'published' WHERE tenant_id = $1 AND id = $2", [tenantId, formId, versionId])
    await pool.query(`INSERT INTO core.submissions (id,tenant_id,form_id,form_version_id,number,status,"values",meta)
      SELECT 'sub_' || lpad(i::text,26,'0'), $1, $2, $3, i, 'new', '{}', '{}' FROM generate_series(1,1001) i`, [tenantId, formId, versionId])
    await pool.query("UPDATE core.roles SET permissions = ARRAY['submissions:read','submissions:export'] WHERE tenant_id = $1 AND id = $2", [tenantId, roleId])
    await pool.query(`INSERT INTO core.plugin_installations (plugin_id, version, trust, manifest, status, candidate_digest)
      VALUES ('exports-core', '0.1.0', 'core', '{}', 'installed', 'fixture-job')`)
    await pool.query("INSERT INTO core.tenant_plugins (tenant_id,plugin_id,enabled) VALUES ($1,'exports-core',true)", [tenantId])
    const root = await mkdtemp(join(tmpdir(), 'wrongform-export-job-test-'))
    const kernel = await createWrongformKernel({ directory: process.cwd(), database, plugins: [], hookLogger: { warn() {}, error() {} } })
    try {
      kernel.registries.exports.registerForReload('exports-core', {
        name: 'csv', label: { en: 'CSV' }, mime: 'text/csv', extension: 'csv', async write({ rows }, out) {
          const writer = out.getWriter()
          const encoder = new TextEncoder()
          try {
            for await (const row of rows) await writer.write(encoder.encode(`${row.number}\r\n`))
            await writer.close()
          } finally { writer.releaseLock() }
        },
      })
      const privateStorage = createLocalStorage(root)
      const keys: string[] = []
      let pauseNext: undefined | (() => Promise<void>)
      const driver = { ...privateStorage, put: async (...args: Parameters<typeof privateStorage.put>) => {
        keys.push(args[0])
        const pause = pauseNext
        pauseNext = undefined
        if (pause) await pause()
        await privateStorage.put(...args)
      } }
      const job = createResponseExportJob({ database, kernel: { ...kernel, isCurrentPlugin: (id, candidate) =>
        id === 'exports-core' && candidate === 'fixture-job' }, storage: { name: 'local', driver }, progress: true,
        now: () => new Date('2026-12-03T11:00:00Z'), report: () => expect.unreachable('export worker failed') })
      const signal = new AbortController().signal
      async function requestExport() {
        const id = newId('exp')
        await pool.query(`INSERT INTO core.exports (id,tenant_id,form_id,form_version_id,format,locale,query,latest_number,requested_by,requested_by_kind)
          SELECT $4, tenant_id, id, $3, 'csv', 'en', '{"columns":["number"]}', 1001, created_by, 'user'
          FROM core.forms WHERE tenant_id = $1 AND id = $2`, [tenantId, formId, versionId, id])
        return { tenantId, exportId: id }
      }
      const record = (id: string) => pool.query(`SELECT status, processed_count::int AS processed, row_count::int AS rows, file_id, failure_code
        FROM core.exports WHERE tenant_id = $1 AND id = $2`, [tenantId, id]).then(([row]) => row)
      let releaseFirst = () => {}
      const readyToRace = new Promise<void>(ready => {
        pauseNext = () => new Promise(resolve => { releaseFirst = resolve; ready() })
      })
      const firstJob = await requestExport()
      const first = job.handle(firstJob, signal)
      try {
        await Promise.race([readyToRace, first.then(() => expect.unreachable('missed first private write'))])
        expect(await record(firstJob.exportId)).toMatchObject({ status: 'running', processed: 1000 })
        await job.handle(firstJob, signal)
      } finally { releaseFirst(); await first }
      const ready = await record(firstJob.exportId)
      expect(ready).toMatchObject({ status: 'ready', processed: 1001, rows: 1001 })
      expect(keys).toHaveLength(2)
      const abandoned = keys[0] ?? expect.unreachable('missing older private object')
      const stored = keys[1] ?? expect.unreachable('missing completed private object')
      expect(await driver.head(abandoned)).toBeNull()
      expect(await driver.head(stored)).not.toBeNull()
      const [file] = await pool.query(`SELECT id, owner_id, expires_at FROM core.files WHERE tenant_id = $1 AND owner_type = 'export'`, [tenantId])
      expect(file).toEqual({ id: ready?.file_id, owner_id: firstJob.exportId, expires_at: new Date('2026-12-10T11:00:00Z') })
      expect(await pool.query(`SELECT id FROM core.outbox WHERE tenant_id = $1 AND type = 'export.completed'`, [tenantId])).toHaveLength(1)
      await job.handle(firstJob, signal)
      expect(keys).toHaveLength(2)
      const denied = await requestExport()
      pauseNext = async () => { await pool.query("UPDATE core.roles SET permissions = ARRAY['submissions:read'] WHERE tenant_id = $1 AND id = $2", [tenantId, roleId]) }
      await job.handle(denied, signal)
      expect(await record(denied.exportId)).toMatchObject({ status: 'failed', file_id: null, failure_code: 'auth.forbidden' })
      const deniedKey = keys[2] ?? expect.unreachable('missing denied private write')
      expect(await driver.head(deniedKey)).toBeNull()
      await pool.query("UPDATE core.roles SET permissions = ARRAY['submissions:read','submissions:export'] WHERE tenant_id = $1 AND id = $2", [tenantId, roleId])
      const racingErasure = await requestExport()
      pauseNext = async () => {
        await pool.query(`
          INSERT INTO core.gdpr_requests (id,tenant_id,kind,subject_email_hash,requested_by,requested_by_kind,erase_event_id,erase_applied_at)
          VALUES ($1,$2,'erase',$3,'fixture','user',$4,clock_timestamp())
        `, [newId('gdr'), tenantId, 'f'.repeat(64), newId('evt')])
      }
      await expect(job.handle(racingErasure, signal)).rejects.toMatchObject({ code: 'conflict.gdpr_export_refresh' })
      expect(await record(racingErasure.exportId)).toMatchObject({ status: 'running', file_id: null })
      expect(await driver.head(keys[3] ?? expect.unreachable('missing superseded private write'))).toBeNull()
      await job.handle(racingErasure, signal)
      expect(await record(racingErasure.exportId)).toMatchObject({ status: 'ready' })
      const exhausted = await requestExport()
      await job.markExhausted(exhausted)
      await job.markExhausted(firstJob)
      expect(await record(exhausted.exportId)).toMatchObject({ status: 'failed', failure_code: 'export.write_failed' })
      expect(await record(firstJob.exportId)).toEqual(ready)

      await pool.query("UPDATE core.roles SET permissions = ARRAY['submissions:read','submissions:export'] WHERE tenant_id = $1 AND id = $2", [tenantId, roleId])
      const broker = new PostgresJobQueue(url, () => expect.unreachable('PostgreSQL export queue failure'))
      const stages: string[] = []
      const failed = await requestExport()
      registerResponseExportRequests(kernel.events.consumers, {
        send: (name, data, options) => broker.send(name, data, data.exportId === failed.exportId ? { ...options, retryLimit: 0 } : options),
      })
      const outbox = kernel.events.outbox ?? expect.unreachable('Missing export event outbox')
      const processor = new EventProcessor(outbox, kernel.events.consumers)
      async function handoff(id: string) {
        const event = await outbox.transaction({ tenantId, actor: { kind: 'system' }, now: new Date(), requestId: id }, tx =>
          tx.emit('core.export_requested', {}, { subject: { type: 'export', id } }))
        await processor.consume('core.request-export', event)
      }
      await broker.start()
      try {
        const stop = await startResponseExportWorker(broker, job, stage => { stages.push(stage) })
        try {
          const scheduled = await requestExport()
          await handoff(scheduled.exportId)
          await handoff(scheduled.exportId)
          await expect.poll(() => record(scheduled.exportId), { timeout: 5_000 }).toMatchObject({ status: 'ready', rows: 1001 })
          const scheduledJobs = await pool.query("SELECT id FROM pgboss.job WHERE name = 'core.exports.write' AND data->>'exportId' = $1",
            [scheduled.exportId])
          expect(scheduledJobs).toHaveLength(1)
          pauseNext = async () => { throw new Error('test private storage is unavailable') }
          await handoff(failed.exportId)
          await expect.poll(() => record(failed.exportId), { timeout: 5_000 }).toMatchObject({ status: 'failed', failure_code: 'export.write_failed' })
          expect(stages).toEqual(['write'])
        } finally { await stop() }
      } finally { await broker.close() }
    } finally { await kernel.stop(); await rm(root, { recursive: true, force: true }) }
  })
})

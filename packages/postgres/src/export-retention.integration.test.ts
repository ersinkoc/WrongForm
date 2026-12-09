import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { v } from '@oxog/vld'
import { createWrongformKernel, emptySchema, eventEnvelopeSchema, EventProcessor, newId, Outbox, runCoreMigrations } from '@wrongform/kernel'
import type { DatabasePools, QueueJobHandler } from '@wrongform/kernel'
import { createLocalStorage, startExpiredExportCleanupWorker } from '@wrongform/server'
import { expect, test, vi } from 'vitest'
import { seedRealtimeForm } from './draft-realtime-test-fixture.js'
import { PostgresJobQueue } from './pg-boss.js'
import { identityDatabase } from './identity-test-fixture.js'
import { withTestDatabase } from './test-database.js'

const queueName = 'core.exports.removeExpired'
const runInPostgres = test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')

runInPostgres('removes only expired export objects and preserves one audit record under failures and overlapping runs', { timeout: 25_000 }, async () => {
  await withTestDatabase(async ({ pool, url }) => {
    await runCoreMigrations(pool)
    const { database, tenantId, formId } = await seedRealtimeForm(pool, Buffer.alloc(32, 63))
    let moveAfterScan = false
    const placementRace: DatabasePools = { ...database, withPlatform: (operation, run) => database.withPlatform(operation, tx => run({
      ...tx,
      async query(statement, parameters) {
        const rows = await tx.query(statement, parameters)
        if (moveAfterScan && rows.length && statement.includes('SELECT f.id AS "fileId"')) {
          moveAfterScan = false
          await pool.query("UPDATE core.tenants SET db_target = 'dedicated:fixture' WHERE id = $1", [tenantId])
        }
        return rows
      },
    })) }
    const versionId = newId('fv')
    await pool.query(`INSERT INTO core.form_versions (id,tenant_id,form_id,version,schema,schema_hash,plugin_lock,draft_rev,published_by)
      VALUES ($3,$1,$2,1,$4::jsonb,'fixture','{}',0,'fixture')`, [tenantId, formId, versionId, emptySchema('en')])
    const storeRoot = await mkdtemp(join(tmpdir(), 'wrongform-export-retention-test-'))
    const storage = createLocalStorage(storeRoot)
    const payload = new Uint8Array([105, 100, 10])
    const broker = new PostgresJobQueue(url, () => expect.unreachable('PostgreSQL export cleanup queue failure'))
    let worker: QueueJobHandler | undefined
    const queue = { ensureQueue: broker.ensureQueue.bind(broker), configureCron: broker.configureCron.bind(broker),
      async work(_name: string, handler: QueueJobHandler) {
        worker = handler
        return async () => { worker = undefined }
      },
    }
    const report = vi.fn()
    let refuse = true
    let hold: (() => Promise<void>) | undefined
    const deleteObject = vi.fn(async (key: string) => {
      if (refuse) throw new Error('test temporary storage failure')
      await hold?.()
      await storage.delete(key)
    })
    const selected = { name: 'local', driver: { ...storage, delete: deleteObject } }
    const now = new Date()
    const old = new Date(now.getTime() - 8 * 86_400_000)
    const expired = new Date(now.getTime() - 86_400_000)
    const fresh = new Date(now.getTime() + 86_400_000)
    async function createResult(expiry: Date, options?: { wrongOwner?: boolean; missing?: boolean; adapter?: string; completed?: Date }) {
      const fileId = newId('fil')
      const exportId = newId('exp')
      const key = `t/${tenantId}/2026/12/${fileId}`
      if (!options?.missing) {
        const stream = new ReadableStream<Uint8Array>({ start(controller) { controller.enqueue(payload); controller.close() } })
        await storage.put(key, stream, { size: payload.length, mime: 'text/csv' })
      }
      await pool.query(`INSERT INTO core.files (id,tenant_id,adapter,storage_key,name,mime,size,status,owner_type,owner_id,expires_at)
        VALUES ($1,$2,$3,$4,'fixture.csv','text/csv',3,'clean','export',$5,$6)`,
      [fileId, tenantId, options?.adapter ?? 'local', key, options?.wrongOwner ? newId('exp') : exportId, expiry])
      await pool.query(`INSERT INTO core.exports (id,tenant_id,form_id,form_version_id,format,locale,query,latest_number,
        requested_by,requested_by_kind,status,file_id,row_count,completed_at) SELECT $3,tenant_id,id,$4,'csv','en','{}',0,
        created_by,'user','ready',$5,0,$6 FROM core.forms WHERE tenant_id=$1 AND id=$2`,
      [tenantId, formId, exportId, versionId, fileId, options?.completed ?? old])
      return { fileId, exportId, key, expiry }
    }
    await broker.start()
    try {
      const eligible = await createResult(expired)
      const live = await createResult(fresh)
      const wrongOwner = await createResult(expired, { wrongOwner: true })
      const recent = await createResult(expired, { completed: now })
      const offline = await createResult(expired, { adapter: 'offline' })
      const readStatus = (id: string) => pool.query('SELECT status FROM core.files WHERE tenant_id=$1 AND id=$2', [tenantId, id])
      const run = () => (worker ?? expect.unreachable('Missing cleanup worker'))({ id: 'fixture', data: { kind: 'cron' }, signal: AbortSignal.timeout(10_000) })
      const schedules = () => pool.query('SELECT cron, timezone FROM pgboss.schedule WHERE name = $1', [queueName])
      const disabled = await startExpiredExportCleanupWorker(database, queue, selected, false, report)
      await disabled()
      expect(worker).toBeUndefined()
      expect(await schedules()).toEqual([])
      const stop = await startExpiredExportCleanupWorker(placementRace, queue, selected, true, report)
      try {
        expect(await schedules()).toEqual([{ cron: '0 5 * * *', timezone: 'UTC' }])
        await pool.query("UPDATE core.tenants SET db_target = 'dedicated:fixture' WHERE id = $1", [tenantId])
        await run()
        expect(deleteObject).not.toHaveBeenCalled()
        expect(await readStatus(eligible.fileId)).toEqual([{ status: 'clean' }])
        expect(await storage.head(eligible.key)).not.toBeNull()
        await pool.query("UPDATE core.tenants SET db_target = 'shared' WHERE id = $1", [tenantId])
        moveAfterScan = true
        await run()
        expect(moveAfterScan).toBe(false)
        expect(deleteObject).not.toHaveBeenCalled()
        expect(await storage.head(eligible.key)).not.toBeNull()
        await pool.query("UPDATE core.tenants SET db_target = 'shared' WHERE id = $1", [tenantId])
        await run()
        expect(report).toHaveBeenCalledTimes(1)
        expect(await readStatus(eligible.fileId)).toEqual([{ status: 'clean' }])
        expect(await storage.head(eligible.key)).not.toBeNull()
        refuse = false
        let unhold = () => {}
        let started = () => {}
        const entered = new Promise<void>(resolve => { started = resolve })
        hold = () => new Promise(resolve => { unhold = resolve; started() })
        const first = run()
        try {
          await Promise.race([entered, first.then(() => expect.unreachable('Expected the storage deletion to run'))])
          await run()
        } finally { unhold(); hold = undefined; await first }

        const absent = await createResult(expired, { missing: true })
        await run()
        await run()
        for (const removed of [eligible, absent]) {
          expect(await storage.head(removed.key)).toBeNull()
          expect(await pool.query(`SELECT e.status AS job, f.status AS file, f.name, f.expires_at AS expiry FROM core.exports e
            JOIN core.files f ON f.tenant_id=e.tenant_id AND f.id=e.file_id WHERE e.tenant_id=$1 AND e.id=$2`, [tenantId, removed.exportId]))
            .toEqual([{ job: 'ready', file: 'deleted', name: 'fixture.csv', expiry: removed.expiry }])
          expect(await pool.query(`SELECT data FROM core.audit_log WHERE tenant_id=$1 AND action='export.output_expired' AND subject_id=$2`, [tenantId, removed.exportId]))
            .toEqual([{ data: { fileId: removed.fileId } }])
        }
        for (const kept of [live, wrongOwner, recent, offline]) {
          expect(await storage.head(kept.key)).not.toBeNull()
          expect(await readStatus(kept.fileId)).toEqual([{ status: 'clean' }])
        }
        expect(deleteObject.mock.calls.map(([key]) => key)).toEqual([eligible.key, eligible.key, absent.key])
      } finally { await stop() }
      const disableAgain = await startExpiredExportCleanupWorker(database, queue, selected, false, report)
      await disableAgain()
      expect(await schedules()).toEqual([])
    } finally { await broker.close(); await rm(storeRoot, { recursive: true, force: true }) }
  })
})

runInPostgres('cleans the assigned expired file and records its audit once on primary', { timeout: 25_000 }, async () => {
  await withTestDatabase(async ({ pool: source }) => withTestDatabase(async ({ pool: target }) => {
    await Promise.all([runCoreMigrations(source), runCoreMigrations(target)])
    const { database: primary, tenantId, formId } = await seedRealtimeForm(source, Buffer.alloc(32, 63))
    const [form] = await source.query('SELECT workspace_id, created_by FROM core.forms WHERE tenant_id = $1 AND id = $2', [tenantId, formId])
    const { workspace_id: workspace, created_by: owner } = v.object({ workspace_id: v.string(), created_by: v.string() }).parse(form)
    const reference = 'export-retention-fixture'
    const assign = (value: string) => source.query('UPDATE core.tenants SET db_target = $2 WHERE id = $1', [tenantId, value])
    await assign('dedicated:' + reference)
    await target.query("INSERT INTO core.plans (id,name,limits) VALUES ('realtime-test','Assigned','{}')")
    await target.query("INSERT INTO core.tenants (id,slug,name,plan_id,status) VALUES ($1,'assigned','Assigned','realtime-test','active')", [tenantId])
    await target.query("INSERT INTO core.workspaces (id,tenant_id,name) VALUES ($1,$2,'Assigned')", [workspace, tenantId])
    const schema = emptySchema('en')
    await target.query(`INSERT INTO core.forms (id,tenant_id,workspace_id,slug,title,status,draft_schema,created_by)
      VALUES ($1,$2,$3,'assigned-form','Assigned form','draft',$4,$5)`, [formId, tenantId, workspace, schema, owner])
    const version = newId('fv')
    await target.query(`INSERT INTO core.form_versions (id,tenant_id,form_id,version,schema,schema_hash,plugin_lock,draft_rev,published_by)
      VALUES ($1,$2,$3,1,$4,'fixture','{}',0,$5)`, [version, tenantId, formId, schema, owner])
    const expired = newId('fil')
    const result = newId('exp')
    const storageKey = 't/' + tenantId + '/2026/12/' + expired
    await target.query(`INSERT INTO core.files (id,tenant_id,adapter,storage_key,name,mime,size,status,owner_type,owner_id,expires_at)
      VALUES ($1,$2,'local',$3,'assigned.csv','text/csv',3,'clean','export',$4,now()-interval '1 day')`, [expired, tenantId, storageKey, result])
    await target.query(`INSERT INTO core.exports (id,tenant_id,form_id,form_version_id,format,locale,query,latest_number,
      requested_by,requested_by_kind,status,file_id,row_count,completed_at) VALUES ($1,$2,$3,$4,'csv','en','{}',0,$5,'user','ready',$6,0,now()-interval '8 days')`,
    [result, tenantId, formId, version, owner, expired])
    const directory = await mkdtemp(join(tmpdir(), 'wrongform-assigned-export-retention-'))
    const storage = createLocalStorage(directory)
    const kernel = await createWrongformKernel({ directory, database: primary, plugins: [], hookLogger: { warn() {}, error() {} } })
    try {
      await storage.put(storageKey, new Response('42\n').body ?? expect.unreachable('Expected fixture bytes'), { size: 3, mime: 'text/csv' })
      const content = identityDatabase(target, ['jobs'])
      let moveAfterScan = false
      const database: DatabasePools = { ...content, withPlatform: (operation, run) => content.withPlatform(operation, tx => run({
        ...tx,
        async query(statement, parameters) {
          const rows = await tx.query(statement, parameters)
          if (moveAfterScan && rows.length && statement.includes('SELECT f.id AS "fileId"')) {
            moveAfterScan = false
            await assign('shared')
          }
          return rows
        },
      })) }
      let handler: QueueJobHandler | undefined
      const queue = { async ensureQueue() {}, async configureCron() {}, async work(_name: string, run: QueueJobHandler) {
        handler = run
        return async () => { handler = undefined }
      } }
      const options = { assignment: { primary, tenantId, reference }, catalog: kernel.events.catalog }
      const report = () => expect.unreachable('Assigned export cleanup failed')
      const run = () => (handler ?? expect.unreachable('Missing cleanup worker'))({ id: 'fixture', data: { kind: 'cron' }, signal: AbortSignal.timeout(10_000) })
      const stopDisabled = await startExpiredExportCleanupWorker(database, queue, { name: 'local', driver: storage }, false, report, options)
      await stopDisabled()
      expect(handler).toBeUndefined()
      const stop = await startExpiredExportCleanupWorker(database, queue, { name: 'local', driver: storage }, true, report, options)
      try {
        moveAfterScan = true
        await run()
        expect(moveAfterScan).toBe(false)
        expect(await storage.head(storageKey)).not.toBeNull()
        await assign('dedicated:' + reference)
        await Promise.all([run(), run()])
        expect(await storage.head(storageKey)).toBeNull()
        expect(await target.query(`SELECT e.status AS job, f.status AS file, f.name FROM core.exports e
          JOIN core.files f ON f.tenant_id = e.tenant_id AND f.id = e.file_id WHERE e.tenant_id = $1 AND e.id = $2`, [tenantId, result]))
          .toEqual([{ job: 'ready', file: 'deleted', name: 'assigned.csv' }])
        const [auditEvent] = await target.query("SELECT payload FROM core.outbox WHERE tenant_id = $1 AND type = 'export.output_expired'", [tenantId])
        const event = eventEnvelopeSchema.parse(auditEvent?.payload)
        kernel.events.captureAudit({ id: 'audit', trust: 'core' })
        const processor = new EventProcessor(new Outbox(database, kernel.events.catalog), kernel.events.consumers, undefined, primary)
        await Promise.all([processor.consume('audit.audit-core-events', event), processor.consume('audit.audit-core-events', event)])
        const auditRows = "SELECT data FROM core.audit_log WHERE tenant_id = $1 AND action = 'export.output_expired' AND subject_id = $2"
        expect(await target.query(auditRows, [tenantId, result])).toEqual([])
        expect(await source.query(auditRows, [tenantId, result])).toEqual([{ data: { fileId: expired } }])
      } finally { await stop() }
    } finally { await kernel.stop(); await rm(directory, { recursive: true, force: true }) }
  }))
})

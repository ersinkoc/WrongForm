import { createHash } from 'node:crypto'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { parseRealtimeServerFrame } from '@wrongform/builder-core'
import { createDatabasePools, createTenantContentReader, emptySchema, EventCatalog, EventConsumers, EventDeliveries, eventEnvelopeSchema, EventProcessor, newId, Outbox, OutboxDispatcher, PluginEvents, RequestContextStore, runCoreMigrations } from '@wrongform/kernel'
import type { DatabasePool, DatabasePools } from '@wrongform/kernel'
import { registerWorkflowWorkRequests, startConfiguredServer } from '@wrongform/server'
import { expect, test } from 'vitest'
import { connectRealtime, seedRealtimeForm } from './draft-realtime-test-fixture.js'
import { PostgresJobQueue, postgresOutboxSubscriber, postgresRealtimeSubscriber } from './pg-boss.js'
import { postgresDriver } from './runtime.js'

function roleUrl(connection: string, role: string) {
  const url = new URL(connection)
  url.username = role
  return url.href
}

async function seedEvent(db: DatabasePool, id: string, tenantId: string | null, type: string) {
  const occurredAt = new Date().toISOString()
  await db.query(`INSERT INTO core.outbox (id, tenant_id, type, version, payload, occurred_at)
    VALUES ($1, $2, $3, 1, $4::jsonb, $5)`, [id, tenantId, type, {
    id, tenantId, type, occurredAt, version: 1, correlationId: 'fixture-dispatch', actor: { type: 'system', id: null },
    data: {}, subject: { type: 'form', id: 'fixture' },
  }, occurredAt])
}

async function exercisePrimaryAuthority(primary: { readonly pool: DatabasePool; readonly database: DatabasePools },
  target: { readonly pool: DatabasePool; readonly database: DatabasePools }, owner: string, content: string, management: string) {
  const readEvent = async (id: string) => {
    const [row] = await target.pool.query('SELECT payload FROM core.outbox WHERE tenant_id = $1 AND id = $2', [owner, id])
    return eventEnvelopeSchema.parse(row?.payload)
  }
  const [contentEvent, managementEvent] = await Promise.all([readEvent(content), readEvent(management)])
  const events = new PluginEvents(new RequestContextStore(), target.database)
  const targetOutbox = events.outbox ?? expect.unreachable('Expected the target outbox')
  const processor = new EventProcessor(targetOutbox, events.consumers, undefined, primary.database)
  let markStarted!: () => void
  let releaseHandler!: () => void
  const started = new Promise<void>(resolve => { markStarted = resolve })
  const finish = new Promise<void>(resolve => { releaseHandler = resolve })
  const plugin = events.consumers.register({ id: 'content-fixture', trust: 'core' }, 'form.*', 'authority', async () => {
    markStarted()
    await finish
  })
  const consumption = processor.consume(plugin.id, contentEvent)
  let disable: Promise<unknown> | undefined
  try {
    await Promise.race([started, consumption.then(result => { throw new Error(`The handler did not start: ${result}`) })])
    disable = primary.pool.query(`UPDATE core.tenant_plugins SET enabled = false
      WHERE tenant_id = $1 AND plugin_id = 'content-fixture' /* wf-fixture-preference-lock */`, [owner])
    await expect.poll(async () => (await primary.pool.query(`SELECT EXISTS (
      SELECT FROM pg_catalog.pg_stat_activity WHERE wait_event_type = 'Lock' AND query LIKE $1
    ) AS waiting`, ['%wf-fixture-preference-lock%']))[0]?.waiting, { timeout: 5_000 }).toBe(true)
  } finally { releaseHandler() }
  await expect(consumption).resolves.toBe('consumed')
  await disable
  expect(await processor.consume(plugin.id, { ...contentEvent, id: newId('evt') })).toBe('inactive')
  const consumedBy = (pool: DatabasePool, consumer: string) => pool.query(
    'SELECT event_id FROM core.event_consumptions WHERE tenant_id = $1 AND consumer = $2', [owner, consumer])
  expect(await consumedBy(primary.pool, plugin.id)).toEqual([])
  expect(await consumedBy(target.pool, plugin.id)).toEqual([{ event_id: content }])

  events.captureAudit({ id: 'audit-fixture', trust: 'core' })
  const audit = 'audit-fixture.audit-core-events'
  const primaryProcessor = new EventProcessor(new Outbox(primary.database, events.catalog), events.consumers)
  expect(await primaryProcessor.consume(audit, managementEvent)).toBe('consumed')
  const rollback = new Error('Cancel target after primary audit')
  await expect(target.database.withTenant(owner, async sql => {
    expect(await processor.consumeWithin(audit, contentEvent, sql, new AbortController().signal)).toBe('consumed')
    throw rollback
  })).rejects.toBe(rollback)
  expect(await consumedBy(target.pool, audit)).toEqual([])
  expect(await processor.consume(audit, contentEvent)).toBe('consumed')
  expect(await consumedBy(target.pool, audit)).toEqual([{ event_id: content }])
  expect(await target.pool.query('SELECT id FROM core.audit_log WHERE tenant_id = $1', [owner])).toEqual([])
  expect(await primary.pool.query('SELECT source_event_id FROM core.audit_log WHERE tenant_id = $1 ORDER BY seq', [owner]))
    .toEqual([{ source_event_id: management }, { source_event_id: content }])
  const chain = await primary.pool.query('SELECT hash, previous_hash FROM core.audit_chain WHERE tenant_id = $1 ORDER BY seq', [owner])
  expect(chain).toHaveLength(2)
  expect(chain[1]?.previous_hash).toBe(chain[0]?.hash)
}

test.runIf(process.env.WRONGFORM_DEDICATED_DATABASE_TEST === '1')('dispatches each event only from its owning database', async () => {
  const primaryUrl = process.env.WRONGFORM_TEST_PRIMARY_EVENTS_DATABASE
  const targetUrl = process.env.WRONGFORM_TEST_DEDICATED_EVENTS_DATABASE
  if (!primaryUrl || !targetUrl) expect.unreachable('Two disposable dispatch fixture databases are required')
  const source = postgresDriver({ url: primaryUrl, max: 2 })
  const target = postgresDriver({ url: targetUrl, max: 1 })
  const primaryQueue = new PostgresJobQueue(roleUrl(primaryUrl, 'wrongform_platform'), () => {})
  const targetQueue = new PostgresJobQueue(roleUrl(targetUrl, 'wrongform_platform'), () => {})
  try {
    await Promise.all([runCoreMigrations(source), runCoreMigrations(target)])
    const owner = newId('tnt')
    const shared = newId('tnt')
    const content = newId('evt')
    const management = newId('evt')
    const sharedContent = newId('evt')
    const platform = newId('evt')
    const foreign = newId('evt')
    for (const pool of [source, target]) {
      await pool.query("INSERT INTO core.plans (id, name, limits) VALUES ('fixture','Fixture','{}')")
      await pool.query(`INSERT INTO core.tenants (id, slug, name, plan_id, status, db_target)
        VALUES ($1,'owner','Owner','fixture','active','dedicated:tenant-a')`, [owner])
    }
    await source.query("INSERT INTO core.tenants (id, slug, name, plan_id, status) VALUES ($1,'shared','Shared','fixture','active')", [shared])
    await source.query(`INSERT INTO core.plugin_installations (plugin_id, version, trust, manifest, status)
      VALUES ('content-fixture','1.0.0','core','{}','installed')`)
    await source.query("INSERT INTO core.tenant_plugins (tenant_id,plugin_id,enabled) VALUES ($1,'content-fixture',true)", [owner])
    await Promise.all([
      seedEvent(source, content, owner, 'form.created'), seedEvent(target, content, owner, 'form.created'),
      seedEvent(source, management, owner, 'member.updated'), seedEvent(target, management, owner, 'member.updated'),
      seedEvent(source, sharedContent, shared, 'form.created'), seedEvent(source, platform, null, 'plan.updated'),
      seedEvent(target, foreign, shared, 'form.created'),
    ])
    const connect = (url: string) => createDatabasePools({
      url: roleUrl(url, 'wrongform_app'), platformUrl: roleUrl(url, 'wrongform_platform'), poolSize: 1,
    }, postgresDriver)
    const primary = await connect(primaryUrl)
    try {
      const dedicated = await connect(targetUrl)
      try {
        await Promise.all([primaryQueue.start(), targetQueue.start()])
        const consumers = new EventConsumers()
        const consumed: string[] = []
        const core = consumers.registerCore('*', 'placement-fixture', event => { consumed.push(event.id) })
        const plugin = consumers.register({ id: 'content-fixture', trust: 'core' }, 'form.*', 'collect')
        await Promise.all([primaryQueue.ensureQueue(`evt.${core.id}`), targetQueue.ensureQueue(`evt.${core.id}`), targetQueue.ensureQueue(`evt.${plugin.id}`)])
        const primaryDispatcher = new OutboxDispatcher(primary, consumers, primaryQueue, undefined, { kind: 'primary' })
        const scope = {
          kind: 'dedicated' as const, tenantId: owner, reference: 'tenant-a', primary,
        }
        const dedicatedDispatcher = new OutboxDispatcher(dedicated, consumers, targetQueue, undefined, scope)
        const pending = (pool: DatabasePool) => pool.query('SELECT id FROM core.outbox WHERE dispatched_at IS NULL ORDER BY id')
        const jobs = (pool: DatabasePool) => pool.query("SELECT name, data->'event'->>'id' AS id FROM pgboss.job ORDER BY name,id")
        const failure = new Error('Cancel queue transaction')
        const failing = new OutboxDispatcher(dedicated, consumers, {
          async enqueueBatch(...args) { await targetQueue.enqueueBatch(...args); throw failure },
        }, undefined, scope)
        await expect(failing.runOnce()).rejects.toBe(failure)
        expect(await jobs(target)).toEqual([])
        expect(await pending(target)).toHaveLength(3)

        expect(await Promise.all([primaryDispatcher.runOnce(), dedicatedDispatcher.runOnce()])).toEqual([3, 1])
        expect(await Promise.all([primaryDispatcher.runOnce(), dedicatedDispatcher.runOnce()])).toEqual([0, 0])
        expect(await jobs(source)).toEqual([management, sharedContent, platform].sort().map(id => ({ name: `evt.${core.id}`, id })))
        expect(await jobs(target)).toEqual([{ name: `evt.${plugin.id}`, id: content }, { name: `evt.${core.id}`, id: content }])
        expect(await pending(source)).toEqual([{ id: content }])
        expect(await pending(target)).toEqual([management, foreign].sort().map(id => ({ id })))

        const contentDelivery = newId('job')
        const managementDelivery = newId('job')
        const now = new Date('2026-12-09T01:00:00Z')
        for (const pool of [source, target]) {
          await pool.query(`INSERT INTO core.event_deliveries (id, tenant_id, consumer, event_id, generation, attempt, status, event)
            SELECT CASE WHEN id = $2 THEN $4 ELSE $5 END, tenant_id, $6, id, 2, 10, 'dead', payload
            FROM core.outbox WHERE tenant_id = $1 AND id IN ($2, $3)`,
          [owner, content, management, contentDelivery, managementDelivery, core.id])
        }
        const primaryDeliveries = new EventDeliveries(primary, new EventProcessor(new Outbox(primary, new EventCatalog()), consumers),
          primaryQueue, () => now, { kind: 'primary' })
        const targetDeliveries = new EventDeliveries(dedicated, new EventProcessor(new Outbox(dedicated, new EventCatalog()), consumers),
          targetQueue, () => now, scope)
        const deliveryIds = (rows: readonly { readonly id: string }[]) => rows.map(row => row.id)
        expect(deliveryIds(await primaryDeliveries.listDead())).toEqual([managementDelivery])
        expect(deliveryIds(await targetDeliveries.listDead())).toEqual([contentDelivery])
        expect(await primaryDeliveries.retryDead(contentDelivery)).toBe(false)
        expect(await targetDeliveries.retryDead(managementDelivery)).toBe(false)
        expect(await primaryDeliveries.retryDead(managementDelivery)).toBe(true)
        expect(await targetDeliveries.retryDead(contentDelivery)).toBe(true)
        // The retained copies can also have outstanding retries from before assignment.
        const due = `UPDATE core.event_deliveries SET status = 'retry_wait', next_attempt_at = $3
          WHERE tenant_id = $1 AND id = $2`
        await source.query(due, [owner, contentDelivery, now])
        await target.query(due, [owner, managementDelivery, now])

        expect(await Promise.all([primaryDeliveries.enqueueDue(), targetDeliveries.enqueueDue()])).toEqual([1, 1])
        const attempt = async (pool: DatabasePool) => {
          const [job] = await pool.query("SELECT data FROM pgboss.job WHERE data->>'generation' = '3'")
          return job?.data
        }
        const [primaryAttempt, targetAttempt] = await Promise.all([attempt(source), attempt(target)])
        expect(primaryAttempt).toMatchObject({ event: { id: management }, generation: 3, attempt: 1 })
        expect(targetAttempt).toMatchObject({ event: { id: content }, generation: 3, attempt: 1 })
        expect(await primaryDeliveries.handle(core.id, targetAttempt)).toBe('stale')
        expect(await targetDeliveries.handle(core.id, primaryAttempt)).toBe('stale')
        expect(await primaryDeliveries.handle(core.id, primaryAttempt)).toBe('consumed')
        expect(await targetDeliveries.handle(core.id, targetAttempt)).toBe('consumed')
        expect(consumed).toEqual([management, content])
        const waiting = `SELECT id, generation, attempt FROM core.event_deliveries WHERE tenant_id = $1 AND status = 'retry_wait'`
        expect(await source.query(waiting, [owner])).toEqual([{ id: contentDelivery, generation: 2, attempt: 10 }])
        expect(await target.query(waiting, [owner])).toEqual([{ id: managementDelivery, generation: 2, attempt: 10 }])
        await exercisePrimaryAuthority({ pool: source, database: primary }, { pool: target, database: dedicated }, owner, content, management)

        const [fresh, queued, retry, dead] = [newId('evt'), newId('evt'), newId('evt'), newId('evt')]
        for (const id of [fresh, queued, retry, dead]) await seedEvent(target, id, owner, 'form.created')
        const [queuedJob] = await target.query('SELECT payload AS event FROM core.outbox WHERE tenant_id = $1 AND id = $2', [owner, queued])
        const [retryId, deadId] = [newId('job'), newId('job')]
        await target.query(`INSERT INTO core.event_deliveries
          (id, tenant_id, consumer, event_id, generation, attempt, status, next_attempt_at, event)
          SELECT CASE WHEN id = $2 THEN $4 ELSE $5 END, tenant_id, $6, id, 0,
            CASE WHEN id = $2 THEN 2 ELSE 10 END, CASE WHEN id = $2 THEN 'retry_wait' ELSE 'dead' END,
            CASE WHEN id = $2 THEN $7::timestamptz ELSE NULL END, payload
          FROM core.outbox WHERE tenant_id = $1 AND id IN ($2, $3)`, [owner, retry, dead, retryId, deadId, core.id, now])
        await source.query("UPDATE core.tenants SET db_target = 'shared' WHERE id = $1", [owner])
        const retainedJobs = await jobs(target)
        const retainedOutbox = await pending(target)
        expect(await targetDeliveries.handle(core.id, queuedJob)).toBe('stale')
        expect(await targetDeliveries.enqueueDue()).toBe(0)
        expect(await targetDeliveries.listDead()).toEqual([])
        expect(await targetDeliveries.retryDead(deadId)).toBe(false)
        expect(await dedicatedDispatcher.runOnce()).toBe(0)
        expect(await jobs(target)).toEqual(retainedJobs)
        expect(await pending(target)).toEqual(retainedOutbox)
        expect(await target.query('SELECT status FROM core.event_deliveries WHERE tenant_id = $1 AND id = $2', [owner, retryId]))
          .toEqual([{ status: 'retry_wait' }])

        await source.query("UPDATE core.tenants SET db_target = 'dedicated:tenant-a' WHERE id = $1", [owner])
        let markLocked!: () => void
        let resume!: () => void
        const locked = new Promise<void>(resolve => { markLocked = resolve })
        const proceed = new Promise<void>(resolve => { resume = resolve })
        const paused = new OutboxDispatcher(dedicated, consumers, {
          async enqueueBatch(...args) {
            markLocked()
            await proceed
            await targetQueue.enqueueBatch(...args)
          },
        }, undefined, scope).runOnce()
        try {
          await Promise.race([locked, paused.then(() => { throw new Error('The target dispatcher did not reach the queue') })])
          await expect(source.transaction(tx => tx.query('SELECT id FROM core.tenants WHERE id = $1 FOR UPDATE NOWAIT', [owner])))
            .rejects.toMatchObject({ code: '55P03' })
        } finally { resume() }
        await expect(paused).resolves.toBe(4)
        expect(await targetDeliveries.handle(core.id, queuedJob)).toBe('consumed')

        const workflowQueue = 'core.workflow.work'
        await Promise.all([primaryQueue.ensureQueue(workflowQueue), targetQueue.ensureQueue(workflowQueue)])
        registerWorkflowWorkRequests(consumers, primaryQueue)
        const targetOutbox = new Outbox(dedicated, new EventCatalog())
        const workflowEvent = await targetOutbox.transaction({
          tenantId: owner, actor: { kind: 'system' }, requestId: 'target-workflow-fixture', now,
        }, tx => tx.emit('core.workflow.advance_requested', { inputKey: 'fixture' }, {
          subject: { type: 'workflow_run', id: newId('wfr') },
        }))
        const assignedProcessor = new EventProcessor(targetOutbox, consumers, undefined, primary, targetQueue)
        const assignedDeliveries = new EventDeliveries(dedicated, assignedProcessor, targetQueue, () => now, scope)
        expect(await assignedDeliveries.handle('core.queue-workflow-advance', { event: workflowEvent })).toBe('consumed')
        expect(await assignedDeliveries.handle('core.queue-workflow-advance', { event: workflowEvent })).toBe('stale')
        const workflowJobs = (pool: DatabasePool) => pool.query("SELECT data->>'eventId' AS event FROM pgboss.job WHERE name = $1", [workflowQueue])
        expect(await workflowJobs(target)).toEqual([{ event: workflowEvent.id }])
        expect(await workflowJobs(source)).toEqual([])
      } finally { await dedicated.close() }
    } finally { await primary.close() }
  } finally { await Promise.all([targetQueue.close(), primaryQueue.close(), source.close(), target.close()]) }
}, 35_000)

test.runIf(process.env.WRONGFORM_DEDICATED_DATABASE_TEST === '1')('relays committed edits and response counters from an assigned database over WebSocket', async () => {
  const primaryUrl = process.env.WRONGFORM_TEST_PRIMARY_EVENTS_DATABASE
  const targetUrl = process.env.WRONGFORM_TEST_DEDICATED_EVENTS_DATABASE
  if (!primaryUrl || !targetUrl) expect.unreachable('Two disposable realtime fixture databases are required')
  const runtime = (url: string) => ({ url: roleUrl(url, 'wrongform_app'), platformUrl: roleUrl(url, 'wrongform_platform'), poolSize: 2 })
  const source = postgresDriver({ url: primaryUrl, max: 2 })
  const target = postgresDriver({ url: targetUrl, max: 2 })
  const directory = await mkdtemp(join(tmpdir(), 'wrongform-assigned-realtime-'))
  try {
    await Promise.all([runCoreMigrations(source), runCoreMigrations(target)])
    const secret = Buffer.alloc(32, 63)
    const { tenantId, formId, roleId, cookie } = await seedRealtimeForm(source, secret)
    const workspaceId = newId('ws')
    const databaseTargets = { 'tenant-realtime': { ...runtime(targetUrl), installationUrl: targetUrl } }
    await source.query("UPDATE core.roles SET permissions = array_append(permissions, 'submissions:read') WHERE tenant_id = $1 AND id = $2",
      [tenantId, roleId])
    await source.query("UPDATE core.tenants SET db_target = 'dedicated:tenant-realtime' WHERE id = $1", [tenantId])
    await target.query("INSERT INTO core.plans (id, name, limits) VALUES ('realtime-test', 'Realtime test', '{}')")
    await target.query("INSERT INTO core.tenants (id, slug, name, plan_id, status) VALUES ($1,'realtime-test','Realtime','realtime-test','active')", [tenantId])
    await target.query("INSERT INTO core.dedicated_database_owner (tenant_id, target_ref) VALUES ($1, 'tenant-realtime')", [tenantId])
    await target.query("INSERT INTO core.workspaces (id, tenant_id, name) VALUES ($1, $2, 'Assigned workspace')", [workspaceId, tenantId])
    await source.query("INSERT INTO core.workspaces (id, tenant_id, name) VALUES ($1, $2, 'Assigned workspace')", [workspaceId, tenantId])
    await target.query(`INSERT INTO core.forms (id,tenant_id,workspace_id,title,slug,status,draft_schema,created_by)
      VALUES ($1,$2,$3,'Assigned realtime form','assigned-realtime','draft',$4::jsonb,$5)`,
    [formId, tenantId, workspaceId, emptySchema('en'), newId('usr')])
    await target.query('INSERT INTO core.form_submission_counters (tenant_id,form_id,last_number) VALUES ($1,$2,3)', [tenantId, formId])
    const asset = 'export {}'
    await writeFile(join(directory, 'fixture.js'), asset)
    await writeFile(join(directory, 'manifest.json'), JSON.stringify({ version: 1, entries: { fixture: 'fixture.js' },
      integrity: { 'fixture.js': 'sha256-' + createHash('sha256').update(asset).digest('base64') } }))
    await writeFile(join(directory, 'index.html'), '<html lang="en"><head><title>WrongForm</title><!-- wrongform:import-map --></head><body></body></html>')
    const database = await createDatabasePools(runtime(primaryUrl), postgresDriver)
    const primaryPlatform = runtime(primaryUrl).platformUrl
    const queue = new PostgresJobQueue(primaryPlatform, () => {})
    const content = createTenantContentReader(database, databaseTargets, postgresDriver)
    const origin = 'https://realtime.example.test'
    const subscriptions = postgresRealtimeSubscriber(primaryPlatform)
    const oldComment = newId('cmt')
    let sawSourceSignal!: () => void
    const sourceSignal = new Promise<void>(resolve => { sawSourceSignal = resolve })
    const realtime = {
      ...subscriptions,
      drafts: ((receive, reconnect) => subscriptions.drafts(payload => {
        receive(payload)
        if (payload === formId + ':' + oldComment) sawSourceSignal()
      }, reconnect)) satisfies typeof subscriptions.drafts,
      dedicatedDrafts: { driver: postgresDriver, subscribe: (url: string) => postgresRealtimeSubscriber(url).drafts },
    }
    const server = await startConfiguredServer({
      config: { publicUrl: origin, mode: 'api', database: runtime(primaryUrl), databaseTargets, storage: { default: 'local' },
        masterKey: secret.toString('base64') },
      directory, database, installationPool: source, queue, subscribe: postgresOutboxSubscriber(primaryPlatform), realtime, tenantContent: content,
      closeInfrastructure: async () => { try { await queue.close() } finally { await Promise.all([content.close(), database.close()]) } },
      hookLogger: { warn() {}, error() {} },
      http: { hostname: '127.0.0.1', port: 0, adminDirectory: directory, browserDirectory: directory },
    })
    try {
      const port = server.address?.port ?? expect.unreachable('Expected the realtime listener')
      const editor = connectRealtime(port, cookie, origin)
      const viewer = connectRealtime(port, cookie, origin)
      const receivedComments: string[] = []
      viewer.socket.addEventListener('message', ({ data }) => {
        const parsed = parseRealtimeServerFrame(data)
        if (parsed.success && parsed.data.t === 'comment') receivedComments.push(parsed.data.commentId)
      })
      await Promise.all([editor.open(), viewer.open()])
      try {
        viewer.send({ t: 'watchResponses', formId })
        await viewer.receive('responsesChanged').toMatchObject({ formId, latestNumber: 3 })
        for (const peer of [editor, viewer]) peer.send({ t: 'join', formId, sinceRev: 0 })
        await Promise.all([editor.receive('joined').toMatchObject({ rev: 0 }), viewer.receive('joined').toMatchObject({ rev: 0 })])
        await source.query("SELECT pg_catalog.pg_notify('wf_form', $1)", [formId + ':' + oldComment])
        await sourceSignal
        editor.send({ t: 'tx', formId, baseRev: 0, tx: { txId: 'target-realtime-edit', source: 'user',
          ops: [{ opId: 'target-realtime-op', op: { kind: 'form.set', path: ['print', 'showQr'], value: true } }],
        } })
        await editor.receive('ack').toMatchObject({ txId: 'target-realtime-edit', receipt: { rev: 1 } })
        await viewer.receive('ops').toMatchObject({ formId, rev: 1, items: [{ opId: 'target-realtime-op' }] })
        expect(receivedComments).not.toContain(oldComment)
        await target.transaction(async tx => {
          await tx.query('UPDATE core.form_submission_counters SET last_number = 4 WHERE tenant_id = $1 AND form_id = $2', [tenantId, formId])
          await tx.query("SELECT pg_catalog.pg_notify('wf_form', $1)", [formId + ':responses'])
        })
        await viewer.receive('responsesChanged', event => event.latestNumber === 4).toMatchObject({ formId, latestNumber: 4 })
        expect(await source.query('SELECT draft_rev::int AS revision FROM core.forms WHERE tenant_id = $1 AND id = $2', [tenantId, formId]))
          .toEqual([{ revision: 0 }])
      } finally { editor.socket.close(); viewer.socket.close() }
    } finally { await server.stop() }
  } finally { await Promise.all([source.close(), target.close(), rm(directory, { recursive: true, force: true })]) }
}, 35_000)

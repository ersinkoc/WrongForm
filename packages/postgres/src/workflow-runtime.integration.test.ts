import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  createWrongformKernel, emptySchema, EventDeliveries, EventProcessor, newId, OutboxDispatcher, runCoreMigrations, startEventWorker,
} from '@wrongform/kernel'
import {
  createWorkflowRuntime, createWorkflowStepInvocation, registerWorkflowCoreTriggers, registerWorkflowWorkRequests, startWorkflowWorkQueue,
  writeWorkflowResponseMetadata,
} from '@wrongform/server'
import { expect, test, vi } from 'vitest'
import { seedRealtimeForm } from './draft-realtime-test-fixture.js'
import { PostgresJobQueue, postgresOutboxSubscriber } from './pg-boss.js'
import { withTestDatabase } from './test-database.js'

const plugin = { id: 'workflow-core-steps', package: '@wrongform/plugin-workflow-core-steps', version: '0.1.0', trust: 'core' } as const
const unused = (): never => expect.unreachable('The metadata step requested an unrelated capability')

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')('runs a published response workflow through the outbox, pg-boss and builtin step', async () => {
  await withTestDatabase(async ({ pool, url }) => {
    await runCoreMigrations(pool)
    const { database, tenantId, formId } = await seedRealtimeForm(pool, Buffer.alloc(32, 47))
    const formVersionId = newId('fv')
    const submissionId = newId('sub')
    const workflowId = newId('wfl')
    await pool.query(`INSERT INTO core.form_versions (id, tenant_id, form_id, version, schema, schema_hash, plugin_lock, draft_rev, published_by)
      VALUES ($1,$2,$3,1,$4::jsonb,'fixture','{}',0,'test')`, [formVersionId, tenantId, formId, emptySchema('en')])
    await pool.query("UPDATE core.forms SET current_version_id = $3, status = 'published' WHERE tenant_id = $1 AND id = $2", [tenantId, formId, formVersionId])
    await pool.query(`INSERT INTO core.submissions (id, tenant_id, form_id, form_version_id, number, "values", meta)
      VALUES ($1,$2,$3,$4,1,'{}','{}')`, [submissionId, tenantId, formId, formVersionId])
    const publication = {
      version: 1, start: 'st_status', trigger: { kind: 'submission.created' },
      steps: { st_status: { id: 'st_status', type: 'workflow-core-steps/set-status', name: { en: 'Set status' },
        config: { status: 'in_review' }, transitions: [{ on: 'done', to: '$end' }] } },
      settings: { allowCancel: true, tracking: { enabled: false, showSteps: 'none' } },
    }
    await pool.query("INSERT INTO core.workflows (id, tenant_id, form_id, name, draft) VALUES ($1,$2,$3,'Fixture',$4::jsonb)",
      [workflowId, tenantId, formId, publication])
    await pool.query(`INSERT INTO core.workflow_versions (tenant_id, workflow_id, version, definition, published_by, published_at)
      VALUES ($1,$2,1,$3::jsonb,'test',now() - INTERVAL '1 hour'), ($1,$2,2,$3::jsonb,'test',now() + INTERVAL '1 hour')`,
      [tenantId, workflowId, publication])
    await pool.query("UPDATE core.workflows SET status = 'published', current_version = 2 WHERE tenant_id = $1 AND id = $2", [tenantId, workflowId])

    const directory = await mkdtemp(join(tmpdir(), 'wrongform-workflow-runtime-'))
    try {
      await mkdir(join(directory, 'node_modules', '@wrongform'), { recursive: true })
      await symlink(fileURLToPath(new URL('../../../plugins/workflow-core-steps/', import.meta.url)), join(directory, 'node_modules', plugin.package), 'junction')
      await writeFile(join(directory, 'wrongform.plugins.lock.json'), JSON.stringify({ version: 1, plugins: {
        [plugin.id]: { package: plugin.package, version: plugin.version, trust: plugin.trust, permissions: [] },
      } }))
      const kernel = await createWrongformKernel({ directory, database, installationPool: pool, plugins: [plugin],
        corePackages: new Map([[plugin.id, plugin.package]]), hookLogger: { warn() {}, error() {} } })
      const report = vi.fn()
      const queue = new PostgresJobQueue(url, report)
      try {
        expect(kernel.plugins.status(plugin.id)?.state).toBe('ready')
        await pool.query('INSERT INTO core.tenant_plugins (tenant_id, plugin_id, enabled) VALUES ($1,$2,true)', [tenantId, plugin.id])
        const { consumers, local, outbox } = kernel.events
        if (!outbox) expect.unreachable('Expected the workflow outbox')
        const update = vi.fn(writeWorkflowResponseMetadata).mockImplementationOnce(async (input, id, patch) => {
          await writeWorkflowResponseMetadata(input, id, patch)
          throw new Error('Rollback the first response update')
        })
        const invoke = createWorkflowStepInvocation(kernel.registries, input => ({
          resolveAssignees: unused,
          actions: { notify: unused, classify: unused, generateDocument: unused, postWebhook: unused },
          services: {
            notify: { send: unused }, net: { fetch: unused }, documents: { generate: unused }, ai: { chat: unused }, secrets: { get: unused },
            submissions: {
              get: unused, list: unused, addNote: unused,
              async update(id, patch) {
                const { response } = input
                const changed = await update(input, id, patch)
                return { ...changed, formId, formVersionId, number: response.number, createdAt: response.createdAt.toISOString(), values: {}, meta: {} }
              },
            },
          },
        }))
        const run = createWorkflowRuntime({
          outbox, registries: kernel.registries, invoke, assign: unused, now: () => new Date(Date.now() - 65_000),
        })
        registerWorkflowCoreTriggers(consumers, kernel.registries)
        registerWorkflowWorkRequests(consumers, queue)
        await queue.start()
        await pool.query('GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA pgboss TO wrongform_platform')
        const stopWork = await startWorkflowWorkQueue(queue, async (job, signal) => {
          await run(job, signal)
          if (job.kind === 'step') await run(job, signal)
        }, report)
        try {
          const processor = new EventProcessor(outbox, consumers)
          const stopEvents = await startEventWorker({ consumers, queue, report, subscribe: postgresOutboxSubscriber(url),
            dispatcher: new OutboxDispatcher(database, consumers, queue, local), deliveries: new EventDeliveries(database, processor, queue),
          })
          try {
            const event = await outbox.transaction({ tenantId, actor: { kind: 'system' }, now: new Date(), requestId: newId('req') }, tx =>
              tx.emit('submission.created', { formId, versionId: formVersionId, number: 1, values: {}, meta: {} },
                { subject: { type: 'submission', id: submissionId } }))
            await vi.waitFor(async () => {
              expect(report).not.toHaveBeenCalled()
              expect(await pool.query('SELECT status, workflow_version AS version FROM core.workflow_runs WHERE tenant_id = $1', [tenantId]))
                .toEqual([{ status: 'completed', version: 1 }])
            }, { timeout: 12_000, interval: 50 })
            expect(await processor.consume('core.workflow-created', event)).toBe('duplicate')
            expect(update).toHaveBeenCalledTimes(2)
            expect(await pool.query(`SELECT payload #>> '{data,retry,attempt}' AS attempt FROM core.outbox
              WHERE tenant_id = $1 AND type = 'core.workflow.step_requested' AND payload #> '{data,retry}' IS NOT NULL`, [tenantId]))
              .toEqual([{ attempt: '1' }])
            expect(await pool.query('SELECT status FROM core.submissions WHERE tenant_id = $1 AND id = $2', [tenantId, submissionId]))
              .toEqual([{ status: 'in_review' }])
            expect(await pool.query('SELECT type, actor, data FROM core.submission_events WHERE tenant_id = $1 AND submission_id = $2', [tenantId, submissionId]))
              .toEqual([{ type: 'status_changed', actor: { type: 'system', id: null }, data: { from: 'new', to: 'in_review' } }])
          } finally { await stopEvents() }
        } finally { await stopWork() }
      } finally {
        await queue.close()
        await kernel.stop()
      }
    } finally { await rm(directory, { recursive: true, force: true }) }
  })
}, 30_000)

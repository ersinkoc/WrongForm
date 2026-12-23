import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { v } from '@oxog/vld'
import {
  createIdentitySessions, createRateLimiter, digestOpaqueToken, emptySchema, eventEnvelopeSchema, EventDeliveries, EventProcessor, newId, Outbox, OutboxDispatcher, runCoreMigrations, startEventWorker,
} from '@wrongform/kernel'
import type { DatabasePool } from '@wrongform/kernel'
import {
  assignWorkflowTask, createHttpApp, createWorkflowActionIssuer, createWorkflowActionRoutes, createWorkflowBatchApprovalRoute, createSessionAuthenticator, createWorkflowRuntime, createWorkflowTaskDecisionRoute, createWorkflowTaskListRoute, createWorkflowStepInvocation, registerWorkflowCoreTriggers, registerWorkflowWorkRequests, startWorkflowWorkQueue,
  createDocumentRenderJob, createLocalStorage, createSubmissionTrackingToken, createTrackingAuthorization, createWorkflowDocumentAction, createFormEmailRenderer, enqueueWorkflowInput, createRespondentEditRoutes, createWorkflowNotificationPreferencesRoutes, createWorkflowNotificationRoutes, createWorkflowReviews, createWorkflowTrackingRoute,
  createResponseWorkflowRoutes, createWorkflowDefinitionRoutes,
  registerSubmissionCorrectionDelivery, registerWorkflowActionDelivery, createWorkflowDigestDispatcher, registerWorkflowDigestDelivery, registerWorkflowMemberEmail, registerWorkflowNotifications, registerWorkflowRespondentStatus, sessionCookies, writeWorkflowResponseMetadata,
} from '@wrongform/server'
import { expect, test, vi } from 'vitest'
import { seedRealtimeForm } from './draft-realtime-test-fixture.js'
import { identityDatabase } from './identity-test-fixture.js'
import { PostgresJobQueue, postgresOutboxSubscriber } from './pg-boss.js'
import { withTestDatabase } from './test-database.js'
import { protectVerifiedResponseEmail } from './verified-response-test-fixture.js'
import { withWorkflowKernel } from './workflow-kernel-test-fixture.js'

const unused = (): never => expect.unreachable('The metadata step requested an unrelated capability')

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')('pins and runs the published workflow condition after the active script changes', { timeout: 25_000 }, async () => {
  await withTestDatabase(async ({ pool }) => {
    await runCoreMigrations(pool)
    const masterKey = Buffer.alloc(32, 53)
    const { database, tenantId, formId, roleId, cookie, csrfToken } = await seedRealtimeForm(pool, masterKey)
    const formVersionId = newId('fv')
    const allowed = newId('sub')
    const denied = newId('sub')
    const workflowId = newId('wfl')
    const script = newId('tsc')
    const editor = newId('usr')
    await pool.query(`INSERT INTO core.form_versions (id, tenant_id, form_id, version, schema, schema_hash, plugin_lock, draft_rev, published_by)
      VALUES ($1,$2,$3,1,$4,'fixture','{}',0,'test')`, [formVersionId, tenantId, formId, emptySchema('en')])
    await pool.query("UPDATE core.forms SET current_version_id = $3, status = 'published' WHERE tenant_id = $1 AND id = $2", [tenantId, formId, formVersionId])
    await pool.query(`INSERT INTO core.submissions (id, tenant_id, form_id, form_version_id, number, "values", meta)
      VALUES ($1,$3,$4,$5,1,'{}','{}'),($2,$3,$4,$5,2,'{}','{}')`, [allowed, denied, tenantId, formId, formVersionId])
    await pool.query(`UPDATE core.roles SET permissions = ARRAY['forms:read','workflows:manage','submissions:read']
      WHERE tenant_id = $1 AND id = $2`, [tenantId, roleId])
    const expression = 'tenant.meets_limit($submission.number)'
    const draft = { version: 1, start: 'st_condition', trigger: { kind: 'manual' }, condition: expression,
      steps: { st_condition: { id: 'st_condition', type: 'workflow-core-steps/condition', name: { en: 'Check' }, config: {},
        transitions: [{ on: 'true', when: expression, to: '$end' }, { on: 'false', to: '$end' }] } },
      settings: { allowCancel: true, tracking: { enabled: false, showSteps: 'none' } } }
    await pool.query("INSERT INTO core.workflows (id, tenant_id, form_id, name, draft) VALUES ($1,$2,$3,'Fixture',$4)",
      [workflowId, tenantId, formId, draft])
    await withWorkflowKernel(database, pool, [tenantId], async kernel => {
      const { resolvePermissions } = kernel.authorization ?? expect.unreachable('Missing fixture authorizer')
      const sessions = createIdentitySessions(database, { masterKey })
      const app = createHttpApp({
        version: '1.0.0', readiness: { postgres: () => true, migrations: () => true, criticalPlugins: () => true },
        security: { requests: kernel.requests, authenticate: createSessionAuthenticator({ sessions, resolvePermissions }) },
        routes: [...createWorkflowDefinitionRoutes(kernel), ...createResponseWorkflowRoutes(kernel)],
      })
      const headers = { cookie, 'X-WF-CSRF': csrfToken, 'Content-Type': 'application/json' }
      const target = `http://127.0.0.1/api/v1/forms/${formId}/workflows/${workflowId}`
      const opened = await app.fetch(new Request(target, { headers }))
      const tag = opened.headers.get('etag') ?? expect.unreachable('Missing workflow draft revision')
      const publish = () => app.fetch(new Request(target + '/publish', { method: 'POST', headers: { ...headers, 'If-Match': tag }, body: '{}' }))
      expect((await publish()).status).toBe(422)
      await pool.query(`INSERT INTO core.tenant_scripts (tenant_id, id, kind, name, created_by)
        VALUES ($1,$2,'condition','meets_limit',$3)`, [tenantId, script, editor])
      const source = 'export default ([number]) => number === 1'
      await pool.query(`INSERT INTO core.tenant_script_versions (tenant_id, script_id, version, source, source_hash, created_by)
        VALUES ($1,$2,1,$3,encode(sha256(convert_to($3,'UTF8')),'hex'),$5),
          ($1,$2,2,$4,encode(sha256(convert_to($4,'UTF8')),'hex'),$5)`, [tenantId, script, source, 'export default () => false', editor])
      await pool.query("UPDATE core.tenant_scripts SET status = 'active', active_version = 1 WHERE tenant_id = $1 AND id = $2", [tenantId, script])
      const result = await publish()
      expect(result.status, await result.text()).toBe(201)
      expect(await pool.query('SELECT script_lock FROM core.workflow_versions WHERE tenant_id = $1 AND workflow_id = $2', [tenantId, workflowId]))
        .toEqual([{ script_lock: { 'tenant.meets_limit': { id: script, version: 1, sourceHash: expect.stringMatching(/^[0-9a-f]{64}$/u) } } }])
      await pool.query('UPDATE core.tenant_scripts SET active_version = 2 WHERE tenant_id = $1 AND id = $2', [tenantId, script])
      const workflows = (submission: string) => `http://127.0.0.1/api/v1/submissions/${submission}/workflow-runs`
      const list = (submission: string) => app.fetch(new Request(workflows(submission), { headers }))
      expect((await list(newId('sub'))).status).toBe(404)
      expect(await (await list(allowed)).json()).toMatchObject({ runs: [], available: [{ id: workflowId }] })
      const start = (submission: string) => app.fetch(new Request(workflows(submission),
        { method: 'POST', headers, body: JSON.stringify({ workflowId }) }))
      const run = await start(allowed)
      expect(run.status, await run.clone().text()).toBe(202)
      expect((await start(denied)).status).toBe(422)
      expect(await pool.query('SELECT workflow_version AS version FROM core.workflow_runs WHERE tenant_id = $1', [tenantId])).toEqual([{ version: 1 }])
      const { id: runId } = v.object({ id: v.string() }).parse(await run.json())
      expect(await (await list(allowed)).json()).toMatchObject({ runs: [{ id: runId, workflowId }] })
      const current = await app.fetch(new Request(target, { headers }))
      const revision = current.headers.get('etag') ?? expect.unreachable('Expected the published workflow revision')
      const archive = (etag: string) => app.fetch(new Request(target, { method: 'DELETE', headers: { ...headers, 'If-Match': etag } }))
      expect((await archive(tag)).status).toBe(409)
      const archived = await archive(revision)
      expect(archived.status).toBe(200)
      expect(await archived.json()).toMatchObject({ status: 'archived', currentVersion: 1, draft })
      const archivedTag = archived.headers.get('etag') ?? expect.unreachable('Expected the archived workflow revision')
      expect(archivedTag).not.toBe(revision)
      expect((await archive(archivedTag)).headers.get('etag')).toBe(archivedTag)
      expect(await pool.query(`SELECT type FROM core.outbox WHERE tenant_id = $1 AND type = 'workflow.archived'`, [tenantId]))
        .toEqual([{ type: 'workflow.archived' }])
      const archivedHeaders = { ...headers, 'If-Match': archivedTag }
      expect((await app.fetch(new Request(target, { method: 'PUT', headers: archivedHeaders,
        body: JSON.stringify({ name: 'Archived replacement', draft }) }))).status).toBe(409)
      expect((await app.fetch(new Request(target + '/publish', { method: 'POST', headers: archivedHeaders, body: '{}' }))).status).toBe(409)
      expect(await (await app.fetch(new Request(target + '/versions/1', { headers }))).json()).toMatchObject({ version: 1, definition: draft })
      expect(await (await list(allowed)).json()).toMatchObject({ runs: [{ id: runId, workflowId }], available: [] })
      expect((await start(allowed)).status).toBe(404)
      const outbox = kernel.events.outbox ?? expect.unreachable('Missing workflow outbox')
      const invoke = createWorkflowStepInvocation(kernel, () => ({
        resolveAssignees: unused,
        actions: { notify: unused, classify: unused, generateDocument: unused, postWebhook: unused },
        services: { notify: { send: unused }, net: { fetch: unused }, documents: { generate: unused }, ai: { chat: unused },
          secrets: { get: unused }, submissions: { get: unused, list: unused, update: unused, addNote: unused } },
      }))
      const execute = createWorkflowRuntime({ outbox, registries: kernel.registries, invoke, assign: unused })
      const scope = { tenantId, runId, occurredAt: new Date().toISOString() }
      const signal = new AbortController().signal
      await execute({ ...scope, kind: 'advance', eventId: newId('evt'), inputKey: 'start' }, signal)
      await execute({ ...scope, kind: 'step', eventId: newId('evt'), tokenId: 'tok_1', stepId: 'st_condition' }, signal)
      await execute({ ...scope, kind: 'advance', eventId: newId('evt'), inputKey: 'enter:tok_1' }, signal)
      expect(await pool.query(`SELECT status, state #>> '{history,0,outcome}' AS outcome FROM core.workflow_runs
        WHERE tenant_id = $1 AND id = $2`, [tenantId, runId])).toEqual([{ status: 'completed', outcome: 'true' }])
    })
  })
})

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')('runs a published response workflow through the outbox, pg-boss and builtin step', async () => {
  await withTestDatabase(async ({ pool, url }) => {
    await runCoreMigrations(pool)
    const masterKey = Buffer.alloc(32, 47)
    const { database, tenantId, formId, roleId, cookie, csrfToken } = await seedRealtimeForm(pool, masterKey)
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

    for (const [from, to] of [['in_review', 'new'], ['new', 'in_review']] as const) {
      const followup = newId('wfl')
      const definition = { ...publication, trigger: { kind: 'submission.status_changed', to: [from] },
        steps: { st_status: { ...publication.steps.st_status, config: { status: to } } } }
      await pool.query("INSERT INTO core.workflows (id, tenant_id, form_id, name, draft) VALUES ($1,$2,$3,'Follow-up',$4::jsonb)",
        [followup, tenantId, formId, definition])
      await pool.query(`INSERT INTO core.workflow_versions (tenant_id, workflow_id, version, definition, published_by, published_at)
        VALUES ($1,$2,1,$3::jsonb,'test',now() - INTERVAL '1 hour')`, [tenantId, followup, definition])
      await pool.query("UPDATE core.workflows SET status = 'published', current_version = 1 WHERE tenant_id = $1 AND id = $2", [tenantId, followup])
    }

    await withWorkflowKernel(database, pool, [tenantId], async kernel => {
      const report = vi.fn()
      const queue = new PostgresJobQueue(url, report)
      try {
        const { consumers, local, outbox } = kernel.events
        if (!outbox) expect.unreachable('Expected the workflow outbox')
        const update = vi.fn(writeWorkflowResponseMetadata).mockImplementationOnce(async (input, id, patch) => {
          await writeWorkflowResponseMetadata(input, id, patch)
          throw new Error('Rollback the first response update')
        })
        const invoke = createWorkflowStepInvocation(kernel, input => ({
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
              expect(await pool.query('SELECT status, workflow_version AS version FROM core.workflow_runs WHERE tenant_id = $1 ORDER BY started_at, id', [tenantId]))
                .toEqual(Array.from({ length: 3 }, () => ({ status: 'completed', version: 1 })))
            }, { timeout: 22_000, interval: 50 })
            expect(await processor.consume('core.workflow-created', event)).toBe('duplicate')
            await vi.waitFor(async () => {
              expect(await pool.query(`SELECT e.status FROM core.event_deliveries e JOIN core.outbox o ON o.id = e.event_id
                WHERE o.tenant_id = $1 AND o.type = 'submission.status_changed' AND e.consumer = 'core.workflow-status'`, [tenantId]))
                .toEqual(Array.from({ length: 3 }, () => ({ status: 'finished' })))
            }, { timeout: 8_000, interval: 50 })
            expect(update).toHaveBeenCalledTimes(4)
            expect(await pool.query('SELECT COUNT(*)::int AS runs FROM core.workflow_runs WHERE tenant_id = $1', [tenantId])).toEqual([{ runs: 3 }])
            expect(await pool.query(`SELECT payload #>> '{data,retry,attempt}' AS attempt FROM core.outbox
              WHERE tenant_id = $1 AND type = 'core.workflow.step_requested' AND payload #> '{data,retry}' IS NOT NULL`, [tenantId]))
              .toEqual([{ attempt: '1' }])
            expect(await pool.query('SELECT status FROM core.submissions WHERE tenant_id = $1 AND id = $2', [tenantId, submissionId]))
              .toEqual([{ status: 'in_review' }])
            expect(await pool.query('SELECT type, actor, data FROM core.submission_events WHERE tenant_id = $1 AND submission_id = $2 ORDER BY created_at', [tenantId, submissionId]))
              .toEqual([['new', 'in_review'], ['in_review', 'new'], ['new', 'in_review']].map(([from, to]) =>
                ({ type: 'status_changed', actor: { type: 'system', id: null }, data: { from, to } })))
            await pool.query("UPDATE core.roles SET permissions = ARRAY['workflows:manage'] WHERE tenant_id = $1 AND id = $2", [tenantId, roleId])
            const { resolvePermissions } = kernel.authorization ?? expect.unreachable('Missing fixture authorizer')
            const sessions = createIdentitySessions(database, { masterKey })
            const app = createHttpApp({
              version: '1.0.0', readiness: { postgres: () => true, migrations: () => true, criticalPlugins: () => true },
              security: { requests: kernel.requests, authenticate: createSessionAuthenticator({ sessions, resolvePermissions }) },
              routes: createWorkflowDefinitionRoutes(kernel),
            })
            const target = `http://127.0.0.1/api/v1/forms/${formId}/workflows/${workflowId}`
            const headers = { cookie, 'X-WF-CSRF': csrfToken }
            const opened = await app.fetch(new Request(target, { headers }))
            const tag = opened.headers.get('etag') ?? expect.unreachable('Expected the published workflow revision')
            expect((await app.fetch(new Request(target, { method: 'DELETE', headers: { ...headers, 'If-Match': tag } }))).status).toBe(200)
            const afterArchive = await outbox.transaction({ tenantId, actor: { kind: 'system' }, now: new Date(), requestId: newId('req') }, tx =>
              tx.emit('submission.created', { formId, versionId: formVersionId, number: 1, values: {}, meta: {} },
                { subject: { type: 'submission', id: submissionId } }))
            await vi.waitFor(async () => {
              expect(await pool.query(`SELECT status FROM core.event_deliveries WHERE event_id = $1 AND consumer = 'core.workflow-created'`, [afterArchive.id]))
                .toEqual([{ status: 'finished' }])
            }, { timeout: 8_000, interval: 50 })
            expect(await pool.query('SELECT COUNT(*)::int AS runs FROM core.workflow_runs WHERE tenant_id = $1', [tenantId])).toEqual([{ runs: 3 }])
          } finally { await stopEvents() }
        } finally { await stopWork() }
      } finally {
        await queue.close()
      }
    })
  })
}, 45_000)

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')('member workflow decisions advance first, all and quorum approval under the run lock', async () => {
  await withTestDatabase(async ({ pool, url }) => {
    await runCoreMigrations(pool)
    const key = Buffer.alloc(32, 48)
    const { database, tenantId, formId, roleId, cookie, csrfToken } = await seedRealtimeForm(pool, key)
    const formVersionId = newId('fv')
    const submissionId = newId('sub')
    const [existing] = await pool.query("SELECT user_id AS id FROM core.memberships WHERE tenant_id = $1 AND role_id = $2", [tenantId, roleId])
    if (typeof existing?.id !== 'string') expect.unreachable('Missing fixture approver')
    const first = existing.id
    const second = newId('usr')
    const other = newId('usr')
    await pool.query("UPDATE core.roles SET permissions = permissions || ARRAY['submissions:read','workflows:manage'] WHERE tenant_id = $1 AND id = $2",
      [tenantId, roleId])
    for (const [id, email] of [[second, 'second@example.test'], [other, 'other@example.test']] as const) {
      await pool.query("INSERT INTO core.users (id, name, email) VALUES ($1,'Reviewer',$2)", [id, email])
      await pool.query("INSERT INTO core.memberships (id, tenant_id, user_id, role_id, status) VALUES ($1,$2,$3,$4,'active')",
        [newId('mem'), tenantId, id, roleId])
    }
    await pool.query(`INSERT INTO core.form_versions (id, tenant_id, form_id, version, schema, schema_hash, plugin_lock, draft_rev, published_by)
      VALUES ($1,$2,$3,1,$4::jsonb,'fixture','{}',0,'test')`, [formVersionId, tenantId, formId, emptySchema('en')])
    await pool.query("UPDATE core.forms SET current_version_id = $3, status = 'published' WHERE tenant_id = $1 AND id = $2", [tenantId, formId, formVersionId])
    await pool.query(`INSERT INTO core.submissions (id, tenant_id, form_id, form_version_id, number, "values", meta)
      VALUES ($1,$2,$3,$4,1,'{}','{}')`, [submissionId, tenantId, formId, formVersionId])
    const directory = newId('ds')
    await pool.query(`INSERT INTO core.datasets (id, tenant_id, key, name, columns, row_key_column, active_version, row_count)
      VALUES ($1,$2,'reviewers','Reviewers','[]','team',1,1)`, [directory, tenantId])
    await pool.query('INSERT INTO core.dataset_versions (tenant_id, dataset_id, version, row_count) VALUES ($1,$2,1,1)', [tenantId, directory])
    await pool.query(`INSERT INTO core.dataset_rows (tenant_id, dataset_id, version, row_key, data)
      VALUES ($1,$2,1,'finance',$3::jsonb)`, [tenantId, directory, { manager: 'second@example.test' }])
    for (const [label, mode, users] of [['First', 'any', [first, second]], ['All', 'all', [first, second]],
      ['Quorum', { quorum: 2 }, [first, second]], ['No assignee', 'any', [newId('usr')]], ['Deadline', 'any', [second]]] as const) {
      const id = newId('wfl')
      const assignees = label === 'First'
        ? [{ kind: 'expr', expr: JSON.stringify(first) }, { kind: 'dataset', datasetKey: 'reviewers', keyExpr: '"finance"', column: 'manager' }]
        : label === 'No assignee' ? [{ kind: 'expr', expr: '"outside@example.test"' }] : users.map(userId => ({ kind: 'user', userId }))
      const definition = {
        version: 1, start: 'st_approval', trigger: { kind: 'submission.created' },
        steps: { st_approval: { id: 'st_approval', type: 'workflow-core-steps/approval', name: { en: label },
          config: { mode, allowDelegate: false, requireComment: 'onReject', assignees,
            ...((label === 'All' || label === 'Quorum') && { allowBulk: true }),
            ...(label === 'Deadline' && { sla: { dueIn: 'PT1S', onTimeout: 'outcome' } }) },
          transitions: [{ on: '*', to: '$end' }] } },
        settings: { allowCancel: true, tracking: { enabled: false, showSteps: 'none' } },
      }
      await pool.query("INSERT INTO core.workflows (id, tenant_id, form_id, name, draft) VALUES ($1,$2,$3,$4,$5::jsonb)",
        [id, tenantId, formId, label, definition])
      await pool.query(`INSERT INTO core.workflow_versions (tenant_id, workflow_id, version, definition, published_by, published_at)
        VALUES ($1,$2,1,$3::jsonb,$4,now() - INTERVAL '1 hour')`, [tenantId, id, definition, label === 'No assignee' ? first : 'test'])
      await pool.query("UPDATE core.workflows SET status = 'published', current_version = 1 WHERE tenant_id = $1 AND id = $2", [tenantId, id])
    }

    await withWorkflowKernel(database, pool, [tenantId], async kernel => {
      const { consumers, local, outbox } = kernel.events
      if (!outbox || !kernel.authorization) expect.unreachable('Expected workflow infrastructure')
      const queue = new PostgresJobQueue(url, () => {})
      const report = vi.fn()
      const invoke = createWorkflowStepInvocation(kernel, () => ({
        resolveAssignees: unused,
        actions: { notify: unused, classify: unused, generateDocument: unused, postWebhook: unused },
        services: { notify: { send: unused }, net: { fetch: unused }, documents: { generate: unused }, ai: { chat: unused },
          secrets: { get: unused }, submissions: { get: unused, list: unused, addNote: unused, update: unused } },
      }))
      const sessions = createIdentitySessions(database, { masterKey: key })
      const app = createHttpApp({
        version: '1.0.0', readiness: { postgres: () => true, migrations: () => true, criticalPlugins: () => true },
        security: { requests: kernel.requests, authenticate: createSessionAuthenticator({ sessions, resolvePermissions: kernel.authorization.resolvePermissions }) },
        routes: [...createWorkflowNotificationRoutes(kernel), ...createWorkflowNotificationPreferencesRoutes(database, kernel.requests),
          createWorkflowTaskListRoute(kernel), createWorkflowTaskDecisionRoute(kernel, invoke), createWorkflowBatchApprovalRoute(kernel, invoke)],
      })
      const auth = async (id: string) => {
        const session = await sessions.issue(id, { mfaSatisfied: false })
        await sessions.switchTenant(session, tenantId)
        const token = sessionCookies(session).map(value => value.split(';', 1)[0]).join('; ')
        return { cookie: token, 'X-WF-CSRF': session.csrfToken, 'Content-Type': 'application/json' }
      }
      const left = { cookie, 'X-WF-CSRF': csrfToken, 'Content-Type': 'application/json' }
      const right = await auth(second)
      const unauthorized = await auth(other)
      const preference = (headers: typeof left, inApp?: boolean, email?: boolean, dailyDigest?: boolean) => app.fetch(new Request('http://127.0.0.1/api/v1/me/notification-preferences', {
        headers, ...((inApp !== undefined || email !== undefined || dailyDigest !== undefined) && { method: 'PATCH', body: JSON.stringify({ inApp, email, dailyDigest }) }),
      }))
      expect(await (await preference(left)).json()).toEqual({ inApp: true, email: false, dailyDigest: false })
      const disabled = await preference(right, false)
      expect(disabled.status).toBe(200)
      expect(await disabled.json()).toEqual({ inApp: false, email: false, dailyDigest: false })
      expect(await (await preference(left)).json()).toEqual({ inApp: true, email: false, dailyDigest: false })
      expect(await (await preference(left, undefined, true)).json()).toEqual({ inApp: true, email: true, dailyDigest: false })
      expect(await (await preference(right, undefined, true, true)).json()).toEqual({ inApp: false, email: true, dailyDigest: true })
      const list = (headers: typeof left, filters = 'status=open') =>
        app.fetch(new Request('http://127.0.0.1/api/v1/tasks?mine=true&' + filters, { headers }))
      const complete = (headers: typeof left, id: string, decision = 'approved') =>
        app.fetch(new Request(`http://127.0.0.1/api/v1/tasks/${id}/complete`, { method: 'POST', headers, body: JSON.stringify({ decision }) }))
      const memberMail = vi.fn<Parameters<typeof registerWorkflowMemberEmail>[0]['send']>(async () => {})
      registerWorkflowMemberEmail({ consumers, publicUrl: 'https://forms.example.test', render: await createFormEmailRenderer(), send: memberMail })
      const digestMail = vi.fn<Parameters<typeof registerWorkflowDigestDelivery>[0]['send']>(async () => {})
      registerWorkflowDigestDelivery({ consumers, publicUrl: 'https://forms.example.test', render: await createFormEmailRenderer(), send: digestMail })
      const dispatchDigests = createWorkflowDigestDispatcher(database, outbox)
      registerWorkflowNotifications(consumers, true)
      registerWorkflowCoreTriggers(consumers, kernel.registries)
      registerWorkflowWorkRequests(consumers, queue)
      await queue.start()
      try {
        await pool.query('GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA pgboss TO wrongform_platform')
        const work = createWorkflowRuntime({ outbox, registries: kernel.registries, assign: assignWorkflowTask, invoke })
        const stopWork = await startWorkflowWorkQueue(queue, work, report)
        try {
          const processor = new EventProcessor(outbox, consumers)
          const stopEvents = await startEventWorker({ consumers, queue, report, subscribe: postgresOutboxSubscriber(url),
            dispatcher: new OutboxDispatcher(database, consumers, queue, local), deliveries: new EventDeliveries(database, processor, queue),
          })
          try {
            await outbox.transaction({ tenantId, actor: { kind: 'system' }, now: new Date(), requestId: newId('req') }, tx =>
              tx.emit('submission.created', { formId, versionId: formVersionId, number: 1, values: {}, meta: {} },
                { subject: { type: 'submission', id: submissionId } }))
            await vi.waitFor(async () => {
              expect(report).not.toHaveBeenCalled()
              expect(await pool.query("SELECT status, count(*)::int AS count FROM core.workflow_tasks WHERE tenant_id = $1 GROUP BY status ORDER BY status", [tenantId]))
                .toEqual([{ status: 'expired', count: 1 }, { status: 'open', count: 6 }])
            }, { timeout: 25_000, interval: 50 })
            const notifications = (headers: typeof left) =>
              app.fetch(new Request('http://127.0.0.1/api/v1/notifications', { headers }))
            const inbox = v.object({ items: v.array(v.object({ id: v.string(), kind: v.string(), target: v.record(v.string()) })), unread: v.number() })
            await vi.waitFor(async () => {
              const assigned = inbox.parse(await (await notifications(left)).json())
              expect(assigned.unread).toBe(4)
              expect(assigned.items.map(item => item.kind).sort()).toEqual(['run_failed', 'task_assigned', 'task_assigned', 'task_assigned'])
              expect(assigned.items.find(item => item.kind === 'run_failed')?.target).toEqual({ runId: expect.any(String), submissionId, formId })
            }, { timeout: 12_000, interval: 50 })
            await vi.waitFor(() => {
              expect(memberMail.mock.calls.map(([, message]) => message.content?.subject).sort()).toEqual([
                'A workflow needs attention', 'A workflow task was assigned to you', 'A workflow task was assigned to you', 'A workflow task was assigned to you',
              ])
            }, { timeout: 12_000, interval: 50 })
            for (const [, message] of memberMail.mock.calls) {
              expect(message.content?.text).toContain('https://forms.example.test/admin/forms/' + formId + '/submissions?response=' + submissionId + '&organization=' + tenantId)
              expect(message.template).toBe('workflow-member')
              expect(message.data).toEqual({})
            }
            const batches = () => pool.query(`
              SELECT d.id, d.due_at AS "dueAt", count(item.source_event_id)::int AS count
              FROM core.workflow_email_digests d JOIN core.workflow_email_digest_items item ON item.tenant_id = d.tenant_id AND item.digest_id = d.id
              WHERE d.tenant_id = $1 AND d.user_id = $2 GROUP BY d.id, d.due_at
            `, [tenantId, second])
            await vi.waitFor(async () => { expect(await batches()).toEqual([{ id: expect.any(String), dueAt: expect.any(Date), count: 3 }]) },
              { timeout: 12_000, interval: 50 })
            const digestBatch = v.strictObject({ id: v.string(), dueAt: v.date(), count: v.number() }).parse((await batches())[0])
            expect(digestBatch.dueAt.getUTCHours()).toBe(8)
            const signal = new AbortController().signal
            await dispatchDigests(new Date(digestBatch.dueAt.getTime() - 1), signal)
            expect(digestMail).not.toHaveBeenCalled()
            const [expired] = await pool.query("SELECT id FROM core.workflow_tasks WHERE tenant_id = $1 AND status = 'expired'", [tenantId])
            await pool.query(`
              INSERT INTO core.workflow_email_digest_items (source_event_id, tenant_id, digest_id, notice, subject_id)
              VALUES ($1,$2,$3,'task_assigned',$4)
            `, [newId('evt'), tenantId, digestBatch.id, v.string().parse(expired?.id)])
            await Promise.all([dispatchDigests(digestBatch.dueAt, signal), dispatchDigests(digestBatch.dueAt, signal)])
            await vi.waitFor(() => {
              expect(digestMail).toHaveBeenCalledTimes(1)
              const message = digestMail.mock.calls[0]?.[1]
              expect(message).toMatchObject({ to: 'second@example.test', template: 'workflow-digest', data: {} })
              expect(message?.content?.text).toContain('You have 3 workflow updates.')
              expect(message?.content?.text).toContain('https://forms.example.test/admin/?organization=' + tenantId)
            }, { timeout: 12_000, interval: 50 })
            expect(await pool.query("SELECT count(*)::int AS count FROM core.outbox WHERE tenant_id = $1 AND type = 'core.workflow.member_digest_requested'",
              [tenantId])).toEqual([{ count: 1 }])
            const id = inbox.parse(await (await notifications(left)).json()).items[0]?.id ?? expect.unreachable('Expected notification')
            const read = (headers: typeof left) => app.fetch(new Request(`http://127.0.0.1/api/v1/notifications/${id}`, {
              method: 'PATCH', headers, body: '{"read":true}',
            }))
            expect((await read(unauthorized)).status).toBe(404)
            expect((await read(left)).status).toBe(204)
            expect(await (await notifications(unauthorized)).json()).toEqual({ items: [], unread: 0 })
            expect(inbox.parse(await (await notifications(left)).json()).unread).toBe(3)
            expect(await (await notifications(right)).json()).toEqual({ items: [], unread: 0 })
            expect(await (await preference(right)).json()).toEqual({ inApp: false, email: true, dailyDigest: true })
            expect(await (await preference(right, true, false)).json()).toEqual({ inApp: true, email: false, dailyDigest: true })
            const parse = v.object({ items: v.array(v.object({ id: v.string(), name: v.string(), canApproveInBatch: v.boolean().optional() })) })
            const l = parse.parse(await (await list(left)).json()).items
            const r = parse.parse(await (await list(right)).json()).items
            expect(parse.parse(await (await list(unauthorized)).json()).items).toEqual([])
            const byForm = await list(left, 'status=open&deadline=none&formId=' + formId)
            expect(await byForm.json()).toMatchObject({ items: l.map(({ id }) => ({ id })), forms: [{ id: formId, title: 'Realtime form' }] })
            expect(parse.parse(await (await list(left, 'status=open&deadline=soon')).json()).items).toEqual([])
            expect(parse.parse(await (await list(left, 'status=open&formId=' + newId('frm'))).json()).items).toEqual([])
            expect((await list(left, 'status=unknown')).status).toBe(422)
            const index = (items: typeof l, name: string) => items.find(entry => entry.name === name)?.id ?? expect.unreachable('Expected approval task')
            const reminderId = index(r, 'All')
            const [reminderTarget] = await pool.query('SELECT run_id AS "runId", step_id AS "stepId" FROM core.workflow_tasks WHERE tenant_id = $1 AND id = $2',
              [tenantId, reminderId])
            const reminder = v.strictObject({ runId: v.string(), stepId: v.string() }).parse(reminderTarget)
            await outbox.transaction({ tenantId, actor: { kind: 'system' }, now: new Date(), requestId: newId('req') }, tx =>
              tx.emit('workflow.task.reminded', { ...reminder, dueAt: new Date(Date.now() + 3600_000).toISOString() }, { subject: { type: 'workflow_task', id: reminderId } }))
            await vi.waitFor(async () => {
              const enabled = inbox.parse(await (await notifications(right)).json())
              expect(enabled.items.map(item => item.kind)).toEqual(['task_reminded'])
            }, { timeout: 10_000, interval: 50 })
            expect((await complete(unauthorized, index(l, 'First'))).status).toBe(404)
            expect((await complete(left, index(l, 'All'), 'rejected')).status).toBe(422)
            const batch = (headers: typeof left, taskIds: readonly string[]) =>
              app.fetch(new Request('http://127.0.0.1/api/v1/tasks/approve-batch', { method: 'POST', headers, body: JSON.stringify({ taskIds }) }))
            const allowed = [index(l, 'All'), index(l, 'Quorum')] as const
            expect(l.filter(task => task.canApproveInBatch).map(task => task.id).sort()).toEqual(allowed.toSorted())
            expect((await batch(left, [allowed[0], allowed[0]])).status).toBe(422)
            expect((await batch(unauthorized, allowed)).status).toBe(404)
            expect((await batch(left, [allowed[0], index(l, 'First')])).status).toBe(422)
            expect(parse.parse(await (await list(left)).json()).items.map(task => task.id).sort()).toEqual(l.map(task => task.id).sort())
            expect((await batch(left, allowed)).status).toBe(204)
            const outcomes = await Promise.all([complete(left, index(l, 'First')), complete(right, index(r, 'First'))])
            expect(outcomes.map(result => result.status)).toContain(204)
            expect([404, 409]).toContain(outcomes.find(result => result.status !== 204)?.status)
            for (const name of ['All', 'Quorum']) expect((await complete(right, index(r, name))).status).toBe(204)
            await vi.waitFor(async () => {
              const rows = await pool.query(`SELECT w.name, r.status, r.state #>> '{failure,code}' AS failure
                FROM core.workflow_runs r JOIN core.workflows w ON w.tenant_id = r.tenant_id AND w.id = r.workflow_id
                WHERE r.tenant_id = $1 ORDER BY w.name`, [tenantId])
              expect(rows).toEqual([
                { name: 'All', status: 'completed', failure: null }, { name: 'Deadline', status: 'completed', failure: null },
                { name: 'First', status: 'completed', failure: null },
                { name: 'No assignee', status: 'failed', failure: 'workflow.no_assignees' }, { name: 'Quorum', status: 'completed', failure: null },
              ])
            }, { timeout: 12_000, interval: 50 })
            const historyParser = v.object({ items: v.array(v.object({ id: v.string(), canDelegate: v.boolean(),
              completion: v.object({ decision: v.string(), at: v.iso.datetime() }),
            })) })
            const history = historyParser.parse(await (await list(left, 'status=completed&formId=' + formId)).json()).items
            expect(history.map(task => task.id)).toEqual(expect.arrayContaining([index(l, 'All'), index(l, 'Quorum')]))
            expect(history.every(task => !task.canDelegate && task.completion.decision === 'approved' && l.some(open => open.id === task.id))).toBe(true)
            expect(historyParser.parse(await (await list(unauthorized, 'status=completed')).json()).items).toEqual([])
            expect(await pool.query("SELECT count(*)::int AS count FROM core.workflow_run_inputs WHERE tenant_id = $1 AND input_key LIKE 'task:%'", [tenantId]))
              .toEqual([{ count: 3 }])
            expect(await pool.query(`
              SELECT r.state #>> '{history,0,outcome}' AS outcome FROM core.workflow_runs r
              JOIN core.workflows w ON w.tenant_id = r.tenant_id AND w.id = r.workflow_id AND w.name = 'Deadline'
              WHERE r.tenant_id = $1
            `, [tenantId])).toEqual([{ outcome: 'timeout' }])
            expect(await pool.query("SELECT count(*)::int AS count FROM core.outbox WHERE tenant_id = $1 AND type = 'workflow.sla.breached'", [tenantId]))
              .toEqual([{ count: 1 }])
          } finally { await stopEvents() }
        } finally { await stopWork() }
      } finally { await queue.close() }
    })
  })
}, 80_000)


test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1').each(['ordinary', 'encrypted'] as const)('verified respondent correction advances to one private external email approval with %s contact', async protection => {
  await withTestDatabase(async ({ pool, url }) => {
    await runCoreMigrations(pool)
    const masterKey = Buffer.alloc(32, 49)
    const { database, tenantId, formId } = await seedRealtimeForm(pool, masterKey)
    const versionId = newId('fv')
    const submissionId = newId('sub')
    const unverified = newId('sub')
    const workflowId = newId('wfl')
    const address = 'verified@example.test'
    const external = 'approver@example.test'
    const note = 'Please correct the contact name.'
    const digest = '2'.repeat(64)
    const sessionId = newId('rs')
    const trackingToken = createSubmissionTrackingToken(masterKey)(tenantId, sessionId, submissionId)
    const base = emptySchema('en')
    const fields = ['name', 'code'].map(key => ({
      id: newId('nd'), key, kind: 'field', type: 'core-fields/text', typeVersion: 1, props: {}, layout: { span: 12 },
    }))
    const schema = { ...base, pages: base.pages.map(page => ({ ...page, children: fields.map(node => node.id) })),
      nodes: Object.fromEntries(fields.map(node => [node.id, node])) }
    await pool.query(`INSERT INTO core.form_versions (id, tenant_id, form_id, version, schema, schema_hash, plugin_lock, draft_rev, published_by)
      VALUES ($1,$2,$3,1,$4::jsonb,'fixture','{"core-fields":"1.0.0"}',0,'test')`, [versionId, tenantId, formId, schema])
    await pool.query("UPDATE core.forms SET current_version_id = $3, status = 'published' WHERE tenant_id = $1 AND id = $2", [tenantId, formId, versionId])
    const [accessLink] = await pool.query("SELECT id FROM core.access_links WHERE tenant_id = $1 AND form_id = $2 AND kind = 'public'", [tenantId, formId])
    const linkId = v.string().parse(accessLink?.id)
    await pool.query(`INSERT INTO core.respondent_sessions (id, tenant_id, form_id, form_version_id, link_id, token_hash, now_anchor, locale, expires_at, verified)
      VALUES ($1,$2,$3,$4,$5,$6,now(),'en',now() + interval '1 day',$7::jsonb)`,
    [sessionId, tenantId, formId, versionId, linkId, 'a'.repeat(64), { email: address }])
    await pool.query(`INSERT INTO core.submissions (id, tenant_id, form_id, form_version_id, number, "values", meta, respondent_email, verified_email_hash, tracking_token_hash, session_id)
      VALUES ($1,$3,$4,$5,1,'{"name":"Before","code":"unchanged"}','{}',$6,$7,$8,$9),
        ($2,$3,$4,$5,2,'{"name":"Unverified"}','{}',$6,NULL,NULL,NULL)`, [submissionId, unverified, tenantId, formId, versionId, address, digest, digestOpaqueToken(trackingToken), sessionId])
    const contactKeys = protection === 'encrypted' && await protectVerifiedResponseEmail(database, masterKey, {
      tenantId, formId, versionId, submissionId, address, existingSessionId: sessionId,
    })
    const [identity] = await pool.query('SELECT verified_email_hash AS digest FROM core.submissions WHERE tenant_id = $1 AND id = $2', [tenantId, submissionId])
    const verifiedDigest = v.string().parse(identity?.digest)
    const publication = {
      version: 1, start: 'st_review', trigger: { kind: 'submission.created' },
      steps: {
        st_review: { id: 'st_review', type: 'workflow-core-steps/review', name: { en: 'Review name' }, public: true,
          config: { keys: ['name'], message: { en: note } }, transitions: [{ on: 'resubmitted', to: 'st_approval' }] },
        st_approval: { id: 'st_approval', type: 'workflow-core-steps/approval', name: { en: 'External approval' },
          config: { mode: 'any', assignees: [{ kind: 'email', email: external }], allowDelegate: false, requireComment: 'never' },
          transitions: [{ on: '*', to: '$end' }] },
      },
      settings: { allowCancel: true, tracking: { enabled: true, showSteps: 'all', notifyStatus: true }, endStatus: { completed: 'closed' } },
    }
    await pool.query("INSERT INTO core.workflows (id, tenant_id, form_id, name, draft) VALUES ($1,$2,$3,'Review',$4::jsonb)",
      [workflowId, tenantId, formId, publication])
    await pool.query(`INSERT INTO core.workflow_versions (tenant_id, workflow_id, version, definition, published_by, published_at)
      VALUES ($1,$2,1,$3::jsonb,'test',now() - INTERVAL '1 hour')`, [tenantId, workflowId, publication])
    await pool.query("UPDATE core.workflows SET status = 'published', current_version = 1 WHERE tenant_id = $1 AND id = $2", [tenantId, workflowId])
    await withWorkflowKernel(database, pool, [tenantId], async kernel => {
      await pool.query(`INSERT INTO core.plugin_installations (plugin_id, version, trust, manifest, status)
        VALUES ('core-fields','1.0.0','core','{}','installed')
        ON CONFLICT (plugin_id) DO UPDATE SET status = 'installed'`)
      await pool.query("INSERT INTO core.tenant_plugins (tenant_id, plugin_id, enabled) VALUES ($1,'core-fields',true)", [tenantId])
      const current = { ...kernel, isCurrentPlugin: (id: string, version: string) => id === 'core-fields' || kernel.isCurrentPlugin?.(id, version) === true }
      const text = { name: 'text', kind: 'field', version: 1, propsSchema: v.strictObject({}), valueSchema: () => v.string().nullable(), exprType: 'string' }
      kernel.registries.fields.registerForReload('core-fields', text)
      const { consumers, local } = kernel.events
      const outbox = kernel.events.outbox ?? expect.unreachable('Expected the workflow outbox')
      const report = vi.fn()
      const queue = new PostgresJobQueue(url, report)
      const invoke = createWorkflowStepInvocation(kernel, () => ({
        resolveAssignees: unused,
        actions: { notify: unused, classify: unused, generateDocument: unused, postWebhook: unused },
        services: { notify: { send: unused }, net: { fetch: unused }, documents: { generate: unused }, ai: { chat: unused },
          secrets: { get: unused }, submissions: { get: unused, list: unused, addNote: unused, update: unused } },
      }))
      const mail = vi.fn<Parameters<typeof registerSubmissionCorrectionDelivery>[0]['send']>().mockResolvedValue(undefined)
      const delivery = { consumers, masterKey, send: mail, publicUrl: 'https://forms.example.test', render: await createFormEmailRenderer(), ...(contactKeys && { contactKeys }) }
      registerSubmissionCorrectionDelivery(delivery)
      registerWorkflowActionDelivery(delivery)
      const statusMail = vi.fn<Parameters<typeof registerWorkflowRespondentStatus>[0]['send']>().mockResolvedValue(undefined)
      registerWorkflowRespondentStatus({ ...delivery, send: statusMail })
      const app = createHttpApp({
        version: '1.0.0', readiness: { postgres: () => true, migrations: () => true, criticalPlugins: () => true },
        security: { requests: kernel.requests }, rateLimiter: createRateLimiter(database, { secret: masterKey }),
        routes: [...createRespondentEditRoutes(database, current, undefined, invoke), createWorkflowTrackingRoute(database, masterKey),
          ...createWorkflowActionRoutes(database, current, masterKey, invoke)],
      })
      registerWorkflowCoreTriggers(consumers, kernel.registries)
      registerWorkflowWorkRequests(consumers, queue)
      await queue.start()
      try {
        await pool.query('GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA pgboss TO wrongform_platform')
        const work = createWorkflowRuntime({ outbox, registries: kernel.registries, assign: assignWorkflowTask, invoke,
          prepareReview: createWorkflowReviews(current, masterKey), issueExternalAction: createWorkflowActionIssuer(masterKey) })
        const failure = vi.fn<(error: unknown) => void>()
        const stopWork = await startWorkflowWorkQueue(queue, async (job, signal) => {
          try {
            await work(job, signal)
          } catch (error) {
            failure(error)
            throw error
          }
        }, report)
        try {
          const processor = new EventProcessor(outbox, consumers)
          const stopEvents = await startEventWorker({ consumers, queue, report, subscribe: postgresOutboxSubscriber(url),
            dispatcher: new OutboxDispatcher(database, consumers, queue, local), deliveries: new EventDeliveries(database, processor, queue),
          })
          try {
            for (const [id, number] of [[submissionId, 1], [unverified, 2]] as const) {
              await outbox.transaction({ tenantId, actor: { kind: 'system' }, now: new Date(), requestId: newId('req') }, tx =>
                tx.emit('submission.created', { formId, versionId, number, values: {}, meta: {} },
                  { subject: { type: 'submission', id } }))
            }
            await vi.waitFor(() => {
              expect(failure).not.toHaveBeenCalled()
              expect(report).not.toHaveBeenCalled()
              expect(mail).toHaveBeenCalledTimes(1)
            }, { timeout: 15_000, interval: 50 })
            const message = mail.mock.calls[0]?.[1]
            expect(message).toMatchObject({ to: address, data: {} })
            const token = message?.content?.text.match(/\/e\/review#([A-Za-z0-9_-]{43}\.[A-Za-z0-9_-]{43})/u)?.[1] ?? expect.unreachable('Expected the private correction link')
            const browserTracking = createTrackingAuthorization(masterKey).receipt(trackingToken)
            const bearer = (credential: string) => ({ authorization: 'Bearer ' + credential })
            const track = () => app.fetch(new Request('https://forms.example.test/api/public/v1/response-status', { headers: bearer(browserTracking) }))
            const progress = await track()
            expect(progress.status).toBe(200)
            const displayed = await progress.text()
            expect(JSON.parse(displayed)).toMatchObject({ correctionPending: true, steps: [{ name: { en: 'Review name' }, status: 'waiting' }] })
            for (const secret of [token, address, note, 'fieldKeys']) expect(displayed).not.toContain(secret)
            const url = 'https://forms.example.test/api/public/v1/response-edit'
            expect((await app.fetch(new Request(url, { headers: bearer(token) }))).status).toBe(401)
            const exchanged = await app.fetch(new Request(url + '/authorize', {
              method: 'POST', headers: { ...bearer(token), 'content-type': 'application/json' }, body: '{}',
            }))
            expect(exchanged.status).toBe(200)
            const { editToken } = v.object({ editToken: v.string() }).parse(await exchanged.json())
            const opened = await app.fetch(new Request(url, { headers: bearer(editToken) }))
            expect(opened.status).toBe(200)
            expect(await opened.json()).toMatchObject({ correction: { note, fieldKeys: ['name'] } })
            const tag = opened.headers.get('etag') ?? expect.unreachable('Expected revision')
            const save = (values: object) => app.fetch(new Request(url, { method: 'PUT',
              headers: { ...bearer(editToken), 'if-match': tag, 'content-type': 'application/json' }, body: JSON.stringify({ values }) }))
            expect((await save({ code: 'blocked' })).status).toBe(422)
            expect((await save({ name: 'Corrected' })).status).toBe(200)
            expect((await save({ name: 'Replay' })).status).toBe(401)
            expect(await (await track()).json()).not.toHaveProperty('correctionPending')
            await vi.waitFor(() => {
              expect(failure).not.toHaveBeenCalled()
              expect(report).not.toHaveBeenCalled()
              expect(mail).toHaveBeenCalledTimes(2)
            }, { timeout: 15_000, interval: 50 })
            const approval = mail.mock.calls[1]?.[1]
            expect(approval).toMatchObject({ to: external, data: {} })
            expect(approval?.content?.text).not.toContain('Corrected')
            const action = approval?.content?.text.match(/\/a\/review\?d=approved#([A-Za-z0-9_-]{43}\.[A-Za-z0-9_-]{43})/u)?.[1] ?? expect.unreachable('Expected an approval link')
            const endpoint = 'https://forms.example.test/api/public/v1/workflow-action'
            const overview = await app.fetch(new Request(endpoint, { headers: bearer(action) }))
            expect(overview.status).toBe(200)
            const { csrf } = v.object({ csrf: v.string() }).parse(await overview.json())
            expect(await pool.query("SELECT payload->'data' AS data FROM core.outbox WHERE tenant_id = $1 AND type = 'core.workflow.action_email_requested'", [tenantId]))
              .toEqual([{ data: {} }])
            expect(await pool.query(`SELECT action_token_hash AS locator, action_authorization_digest AS authorization
              FROM core.workflow_tasks WHERE tenant_id = $1 AND kind = 'approval'`, [tenantId]))
              .toEqual([{ locator: digestOpaqueToken(action.slice(0, 43)), authorization: digestOpaqueToken(action) }])
            const approvalResult = await app.fetch(new Request(endpoint, { method: 'POST',
              headers: { ...bearer(action), origin: 'https://forms.example.test', 'content-type': 'application/json' },
              body: JSON.stringify({ decision: 'approved', csrf }) }))
            expect(approvalResult.status).toBe(204)
            await vi.waitFor(async () => {
              expect(await pool.query(`SELECT submission_id, status, state->>'failure' AS failure FROM core.workflow_runs
                WHERE tenant_id = $1 ORDER BY submission_id`, [tenantId])).toEqual(expect.arrayContaining([
                expect.objectContaining({ submission_id: submissionId, status: 'completed' }),
                expect.objectContaining({ submission_id: unverified, status: 'failed' }),
              ]))
            }, { timeout: 10_000, interval: 50 })
            expect(await pool.query(`SELECT task.status, task.decision, task.assignee_id, c.completed_at IS NOT NULL AS finished
              FROM core.workflow_tasks task JOIN core.submission_correction_requests c
                ON c.tenant_id = task.tenant_id AND c.workflow_task_id = task.id
              WHERE task.tenant_id = $1`, [tenantId])).toEqual([{ status: 'completed', decision: 'resubmitted', assignee_id: verifiedDigest, finished: true }])
            expect(await pool.query('SELECT "values" FROM core.submissions WHERE tenant_id = $1 AND id = $2', [tenantId, submissionId]))
              .toEqual([{ values: { name: 'Corrected', code: 'unchanged' } }])
            await vi.waitFor(() => {
              expect(statusMail).toHaveBeenCalledTimes(1)
              const message = statusMail.mock.calls[0]?.[1]
              expect(message).toMatchObject({ to: address, template: 'workflow-respondent-status', data: {} })
              expect(message?.content?.text).toContain('https://forms.example.test/s/status#' + trackingToken + '.')
              expect(message?.content?.text).not.toContain('Corrected')
            }, { timeout: 12_000, interval: 50 })
            expect(await (await track()).json()).toMatchObject({ status: { en: 'Closed' } })
            const notices = await pool.query(`SELECT payload->'data' AS data FROM core.outbox
              WHERE tenant_id = $1 AND type = 'core.workflow.respondent_status_requested'`, [tenantId])
            expect(notices).toEqual([{ data: { runId: expect.any(String), status: 'closed', revision: expect.any(String) } }])

          } finally { await stopEvents() }
        } finally { await stopWork() }
      } finally { await queue.close() }
    })
  })
}, 55_000)


test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1').each(['shared', 'assigned'] as const)(
  'published workflow resumes its private PDF job after redelivery and checks publisher permissions (%s)', async mode => {
    await withTestDatabase(async ({ pool: authority }) => {
      if (mode === 'shared') await exerciseWorkflowDocuments(authority, authority)
      else await withTestDatabase(async ({ pool }) => exerciseWorkflowDocuments(pool, authority))
    })
  }, 25_000)

async function exerciseWorkflowDocuments(pool: DatabasePool, authority: DatabasePool) {
  await runCoreMigrations(authority)
  const { database: primary, tenantId, formId, roleId } = await seedRealtimeForm(authority, Buffer.alloc(32, 54))
  const assignment = pool === authority ? undefined : { primary, tenantId, reference: 'workflow-pdf-fixture' }
  const database = assignment ? identityDatabase(pool, ['outbox', 'tenancy']) : primary
  if (assignment) {
    await runCoreMigrations(pool)
    const [form] = await authority.query('SELECT workspace_id FROM core.forms WHERE tenant_id = $1 AND id = $2', [tenantId, formId])
    const workspaceId = v.string().parse(form?.workspace_id)
    await authority.query("UPDATE core.tenants SET db_target = 'dedicated:workflow-pdf-fixture' WHERE id = $1", [tenantId])
    await pool.query("INSERT INTO core.plans (id,name,limits) VALUES ('assigned','Assigned','{}')")
    await pool.query("INSERT INTO core.tenants (id,slug,name,plan_id,status) VALUES ($1,'assigned','Assigned','assigned','active')", [tenantId])
    await pool.query("INSERT INTO core.workspaces (id,tenant_id,name) VALUES ($1,$2,'Assigned')", [workspaceId, tenantId])
    await pool.query(`INSERT INTO core.forms (id,tenant_id,workspace_id,slug,title,status,draft_schema,created_by)
      VALUES ($1,$2,$3,'assigned-form','Assigned form','draft',$4,'fixture')`, [formId, tenantId, workspaceId, emptySchema('en')])
  }
  const [member] = await authority.query('SELECT user_id AS id FROM core.memberships WHERE tenant_id = $1 AND role_id = $2', [tenantId, roleId])
  const publisher = v.object({ id: v.string() }).parse(member).id
  const permissions = ['submissions:read', 'documents:read', 'documents:generate']
  const setPermissions = (values: string[]) => authority.query('UPDATE core.roles SET permissions = $3 WHERE tenant_id = $1 AND id = $2',
    [tenantId, roleId, values])
  await setPermissions(permissions)
  const versionId = newId('fv')
  const workflowId = newId('wfl')
  await pool.query(`INSERT INTO core.form_versions (id, tenant_id, form_id, version, schema, schema_hash, plugin_lock, draft_rev, published_by)
    VALUES ($1,$2,$3,1,$4::jsonb,'fixture','{}',0,$5)`, [versionId, tenantId, formId, emptySchema('en'), publisher])
  await pool.query("UPDATE core.forms SET current_version_id = $3, status = 'published' WHERE tenant_id = $1 AND id = $2", [tenantId, formId, versionId])
  const publication = {
    version: 1, start: 'st_pdf', trigger: { kind: 'submission.created' }, steps: {
      st_pdf: { id: 'st_pdf', type: 'workflow-core-steps/generate-document', name: { en: 'Archive response' },
        config: { attachToSubmission: true }, transitions: [{ on: 'done', to: '$end' }, { on: 'failed', to: '$end', endOutcome: 'rejected' }] },
    },
    settings: { allowCancel: true, tracking: { enabled: false, showSteps: 'none' } },
  }
  await pool.query("INSERT INTO core.workflows (id, tenant_id, form_id, name, draft) VALUES ($1,$2,$3,'Archive',$4::jsonb)",
    [workflowId, tenantId, formId, publication])
  await pool.query(`INSERT INTO core.workflow_versions (tenant_id, workflow_id, version, definition, published_by, published_at)
    VALUES ($1,$2,1,$3::jsonb,$4,now() - INTERVAL '1 hour')`, [tenantId, workflowId, publication, publisher])
  await pool.query("UPDATE core.workflows SET status = 'published', current_version = 1 WHERE tenant_id = $1 AND id = $2", [tenantId, workflowId])
  const directory = await mkdtemp(join(tmpdir(), 'wrongform-workflow-document-files-'))
  try {
    await withWorkflowKernel(primary, authority, [tenantId], async core => {
      await authority.query(`INSERT INTO core.plugin_installations (plugin_id, version, trust, manifest, status, candidate_digest)
        VALUES ('pdf-chromium','0.1.0','core','{}','installed','fixture-pdf')`)
      await authority.query("INSERT INTO core.tenant_plugins (tenant_id,plugin_id,enabled) VALUES ($1,'pdf-chromium',true)", [tenantId])
      const kernel = { ...core, isCurrentPlugin: (id: string, digest: string | null) =>
        id === 'pdf-chromium' ? digest === 'fixture-pdf' : core.isCurrentPlugin?.(id, digest) === true }
      const bytes = Buffer.from('%PDF-1.7\nSynthetic workflow archive\n%%EOF\n')
      const render = vi.fn(async () => bytes)
      kernel.registries.pdfRenderers.registerForReload('pdf-chromium', { name: 'chromium', configSchema: v.strictObject({}), render })
      const storage = { name: 'local', driver: createLocalStorage(directory) }
      const { consumers } = kernel.events
      const outbox = new Outbox(database, kernel.events.catalog)
      const processor = new EventProcessor(outbox, consumers, undefined, assignment && primary)
      registerWorkflowCoreTriggers(consumers, kernel.registries)
      const generate = createWorkflowDocumentAction(primary, kernel, true)
      const invoke = createWorkflowStepInvocation(kernel, input => ({
        resolveAssignees: unused,
        actions: { notify: unused, classify: unused, generateDocument: request => generate(input, request), postWebhook: unused },
        services: { notify: { send: unused }, net: { fetch: unused }, documents: { generate: unused }, ai: { chat: unused },
          secrets: { get: unused }, submissions: { get: unused, list: unused, addNote: unused, update: unused } },
      }))
      const newWorker = () => createWorkflowRuntime({ outbox, registries: kernel.registries, assign: unused, invoke,
        ...(assignment && { requiredAssignment: assignment }) })
      const signal = new AbortController().signal
      const renderer = createDocumentRenderJob({ database, kernel, storage, publicUrl: 'https://forms.example.test', ...(assignment && { assignment }) })
      async function command(runId: string, kind: 'advance' | 'step', worker: ReturnType<typeof newWorker>) {
        const [row] = await pool.query(`SELECT payload FROM core.outbox WHERE tenant_id = $1
          AND payload #>> '{subject,id}' = $2 AND type = $3 ORDER BY occurred_at DESC, id DESC LIMIT 1`,
        [tenantId, runId, kind === 'advance' ? 'core.workflow.advance_requested' : 'core.workflow.step_requested'])
        const event = eventEnvelopeSchema.parse(row?.payload)
        const base = { tenantId, runId, eventId: event.id, occurredAt: event.occurredAt }
        if (kind === 'advance') {
          const data = v.object({ inputKey: v.string() }).parse(event.data)
          await worker({ ...base, ...data, kind }, signal)
        } else {
          const data = v.object({ tokenId: v.string(), stepId: v.string() }).parse(event.data)
          await worker({ ...base, ...data, kind }, signal)
        }
      }
      async function begin(number: number) {
        const submissionId = newId('sub')
        await pool.query(`INSERT INTO core.submissions (id, tenant_id, form_id, form_version_id, number, "values", meta)
          VALUES ($1,$2,$3,$4,$5,'{}','{}')`, [submissionId, tenantId, formId, versionId, number])
        const event = await outbox.transaction({ tenantId, actor: { kind: 'system' }, now: new Date(), requestId: newId('req') }, tx =>
          tx.emit('submission.created', { formId, versionId, number, values: {}, meta: {} }, { subject: { type: 'submission', id: submissionId } }))
        expect(await processor.consume('core.workflow-created', event)).toBe('consumed')
        const [stored] = await pool.query('SELECT id FROM core.workflow_runs WHERE tenant_id = $1 AND submission_id = $2', [tenantId, submissionId])
        const runId = v.object({ id: v.string() }).parse(stored).id
        const worker = newWorker()
        await command(runId, 'advance', worker)
        await command(runId, 'step', worker)
        await command(runId, 'step', newWorker())
        const requests = await pool.query(`SELECT id, status, receipt_public, requested_by FROM core.document_render_jobs
          WHERE tenant_id = $1 AND workflow_run_id = $2`, [tenantId, runId])
        expect(requests).toEqual([{ id: expect.any(String), status: 'queued', receipt_public: false, requested_by: publisher }])
        const documentId = v.object({ id: v.string() }).parse(requests[0]).id
        return { runId, submissionId, documentId }
      }
      const prepared = await begin(1)
      await renderer.handle({ tenantId, documentId: prepared.documentId }, signal)
      await renderer.handle({ tenantId, documentId: prepared.documentId }, signal)
      await command(prepared.runId, 'step', newWorker())
      await command(prepared.runId, 'advance', newWorker())
      expect(await pool.query(`SELECT status, state #>> '{history,0,outcome}' AS result FROM core.workflow_runs
        WHERE tenant_id = $1 AND id = $2`, [tenantId, prepared.runId])).toEqual([{ status: 'completed', result: 'done' }])
      expect(await pool.query('SELECT id, submission_id FROM core.documents WHERE tenant_id = $1', [tenantId]))
        .toEqual([{ id: prepared.documentId, submission_id: prepared.submissionId }])
      expect(render).toHaveBeenCalledOnce()
      if (assignment) expect(await authority.query('SELECT id FROM core.document_render_jobs WHERE tenant_id = $1', [tenantId])).toEqual([])

      const restricted = await begin(2)
      await setPermissions(['submissions:read', 'documents:read'])
      await renderer.handle({ tenantId, documentId: restricted.documentId }, signal)
      await command(restricted.runId, 'step', newWorker())
      await command(restricted.runId, 'advance', newWorker())
      expect(await pool.query(`SELECT status, state #>> '{history,0,outcome}' AS result FROM core.workflow_runs
        WHERE tenant_id = $1 AND id = $2`, [tenantId, restricted.runId])).toEqual([{ status: 'completed', result: 'failed' }])
      expect(await pool.query('SELECT status FROM core.document_render_jobs WHERE tenant_id = $1 AND id = $2', [tenantId, restricted.documentId]))
        .toEqual([{ status: 'failed' }])
      expect(render).toHaveBeenCalledOnce()

      await setPermissions(permissions)
      const cancelled = await begin(3)
      render.mockImplementationOnce(async () => {
        const now = new Date()
        const actor = { kind: 'user', id: publisher } as const
        await outbox.transaction({ tenantId, actor, now, requestId: newId('req') }, async tx => {
          const scope = { tenantId, runId: cancelled.runId }
          expect(await enqueueWorkflowInput(tx, scope, 'cancel', { occurredAt: now.toISOString(), input: { kind: 'cancel', actor } })).toBe(true)
          await tx.emit('core.workflow.advance_requested', { inputKey: 'cancel' }, { subject: { type: 'workflow_run', id: cancelled.runId } })
        })
        return bytes
      })
      await renderer.handle({ tenantId, documentId: cancelled.documentId }, signal)
      await command(cancelled.runId, 'step', newWorker())
      await command(cancelled.runId, 'advance', newWorker())
      expect(await pool.query('SELECT status FROM core.workflow_runs WHERE tenant_id = $1 AND id = $2', [tenantId, cancelled.runId]))
        .toEqual([{ status: 'cancelled' }])
      expect(await pool.query('SELECT status FROM core.document_render_jobs WHERE tenant_id = $1 AND id = $2', [tenantId, cancelled.documentId]))
        .toEqual([{ status: 'failed' }])
      expect(await pool.query('SELECT id FROM core.documents WHERE tenant_id = $1 AND id = $2', [tenantId, cancelled.documentId])).toEqual([])
    })
  } finally { await rm(directory, { recursive: true, force: true }) }
}

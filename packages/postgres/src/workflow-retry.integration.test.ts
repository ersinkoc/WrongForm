import { createIdentitySessions, createWrongformKernel, emptySchema, newId, runCoreMigrations } from '@wrongform/kernel'
import { createHttpApp, createResponseWorkflowRoutes, createSessionAuthenticator, createWorkflowRuntime } from '@wrongform/server'
import { expect, test, vi } from 'vitest'
import { seedRealtimeForm } from './draft-realtime-test-fixture.js'
import { withTestDatabase } from './test-database.js'

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')('retries one exhausted workflow step under the run lock and retains earlier work', async () => {
  await withTestDatabase(async ({ pool }) => {
    await runCoreMigrations(pool)
    const masterKey = Buffer.alloc(32, 63)
    const { database, tenantId, formId, roleId, cookie, csrfToken } = await seedRealtimeForm(pool, masterKey)
    const versionId = newId('fv')
    const submissionId = newId('sub')
    const workflowId = newId('wfl')
    const runId = newId('wfr')
    const enteredAt = new Date().toISOString()
    const history = [{ stepId: 'st_first', tokenId: 'tok_1', outcome: 'done', at: enteredAt }]
    const definition = {
      version: 1, start: 'st_first', trigger: { kind: 'manual' },
      steps: {
        st_first: { id: 'st_first', type: 'workflow-core-steps/set-status', name: { en: 'First' },
          config: { status: 'new' }, transitions: [{ on: 'done', to: 'st_last' }] },
        st_last: { id: 'st_last', type: 'workflow-core-steps/set-status', name: { en: 'Last' },
          config: { status: 'closed' }, transitions: [{ on: 'done', to: '$end' }] },
      },
      settings: { allowCancel: true, tracking: { enabled: false, showSteps: 'none' } },
    }
    await pool.query(`INSERT INTO core.form_versions (id, tenant_id, form_id, version, schema, schema_hash, plugin_lock, draft_rev, published_by)
      VALUES ($1,$2,$3,1,$4::jsonb,'fixture','{}',0,'test')`, [versionId, tenantId, formId, emptySchema('en')])
    await pool.query(`INSERT INTO core.submissions (id, tenant_id, form_id, form_version_id, number, "values", meta)
      VALUES ($1,$2,$3,$4,1,'{}','{}')`, [submissionId, tenantId, formId, versionId])
    await pool.query("INSERT INTO core.workflows (id, tenant_id, form_id, name, draft) VALUES ($1,$2,$3,'Fixture',$4::jsonb)",
      [workflowId, tenantId, formId, definition])
    await pool.query(`INSERT INTO core.workflow_versions (tenant_id, workflow_id, version, definition, published_by)
      VALUES ($1,$2,1,$3::jsonb,'fixture')`, [tenantId, workflowId, definition])
    const active = { tokens: [{ id: 'tok_2', stepId: 'st_last', status: 'active', enteredAt }], history, forks: [], vars: {}, entries: 2 }
    await pool.query(`INSERT INTO core.workflow_runs (id, tenant_id, workflow_id, workflow_version, submission_id, trigger_key, status, state)
      VALUES ($1,$2,$3,1,$4,'fixture','running',$5::jsonb)`, [runId, tenantId, workflowId, submissionId, active])
    const kernel = await createWrongformKernel({ directory: process.cwd(), database, plugins: [], hookLogger: { warn() {}, error() {} } })
    try {
      const outbox = kernel.events.outbox ?? expect.unreachable('Expected an outbox')
      const authorization = kernel.authorization ?? expect.unreachable('Expected tenant authorization')
      const app = createHttpApp({
        version: '1.0.0', readiness: { postgres: () => true, migrations: () => true, criticalPlugins: () => true },
        security: { requests: kernel.requests, authenticate: createSessionAuthenticator({ sessions: createIdentitySessions(database, { masterKey }),
          resolvePermissions: authorization.resolvePermissions }) },
        routes: createResponseWorkflowRoutes(kernel),
      })
      const request = (key: string) => app.fetch(new Request(`http://127.0.0.1/api/v1/workflow-runs/${runId}/retry`, {
        method: 'POST', headers: { cookie, 'X-WF-CSRF': csrfToken, 'Content-Type': 'application/json', 'Idempotency-Key': key }, body: '{}',
      }))
      const invoke = vi.fn(async () => { throw new Error('Deliberate fixture error') })
      const worker = createWorkflowRuntime({ outbox, registries: kernel.registries, assign: async () => [], invoke })
      const signal = AbortSignal.timeout(20_000)
      const originalEventId = newId('evt')
      const common = { tenantId, runId, occurredAt: enteredAt }
      for (let attempt = 0; attempt < 4; attempt++) {
        await worker({ ...common, kind: 'step', tokenId: 'tok_2', stepId: 'st_last', eventId: attempt === 0 ? originalEventId : newId('evt'),
          ...(attempt > 0 && { retry: { attempt, originalEventId, at: enteredAt } }) }, signal)
      }
      await worker({ ...common, kind: 'advance', eventId: newId('evt'), inputKey: `failed:attempt:${originalEventId}:3` }, signal)
      expect(invoke).toHaveBeenCalledTimes(4)
      const readRun = () => pool.query(`SELECT status, state FROM core.workflow_runs WHERE tenant_id = $1 AND id = $2`, [tenantId, runId])
      expect(await readRun()).toMatchObject([{ status: 'failed', state: { history, failure: { retryable: true } } }])
      expect((await request('retry-fixture')).status).toBe(403)
      await pool.query("UPDATE core.roles SET permissions = ARRAY['submissions:read','workflows:manage'] WHERE tenant_id = $1 AND id = $2", [tenantId, roleId])
      const pair = await Promise.all([request('retry-fixture'), request('retry-fixture')])
      expect(pair.map(result => result.status)).toEqual([202, 202])
      expect((await request('second-retry')).status).toBe(409)
      expect(await readRun()).toMatchObject([{ status: 'running', state: { history, tokens: [{ id: 'tok_3', stepId: 'st_last' }] } }])
      expect(await pool.query("SELECT count(*)::int AS count FROM core.outbox WHERE tenant_id = $1 AND type = 'workflow.run.retried'", [tenantId]))
        .toEqual([{ count: 1 }])
      const resumed = vi.fn(async () => ({ complete: { outcome: 'done' } }))
      const runResumed = createWorkflowRuntime({ outbox, registries: kernel.registries, assign: async () => [], invoke: resumed })
      await runResumed({ ...common, kind: 'step', eventId: newId('evt'), tokenId: 'tok_2', stepId: 'st_last' }, signal)
      await runResumed({ ...common, kind: 'step', eventId: newId('evt'), tokenId: 'tok_3', stepId: 'st_last' }, signal)
      await runResumed({ ...common, kind: 'advance', eventId: newId('evt'), inputKey: 'enter:tok_3' }, signal)
      expect(resumed).toHaveBeenCalledTimes(1)
      expect(await readRun()).toMatchObject([{ status: 'completed', state: { history: [history[0], { tokenId: 'tok_3', stepId: 'st_last' }] } }])
    } finally { await kernel.stop() }
  })
})

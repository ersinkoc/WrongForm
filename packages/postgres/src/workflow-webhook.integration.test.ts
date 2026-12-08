import { createWrongformKernel, emptySchema, EventProcessor, newId, runCoreMigrations, SecretKeyRing } from '@wrongform/kernel'
import { createWorkflowRuntime, planWorkflowWebhook, registerWorkflowWebhookDelivery } from '@wrongform/server'
import { expect, test, vi } from 'vitest'
import { seedRealtimeForm } from './draft-realtime-test-fixture.js'
import { withTestDatabase } from './test-database.js'

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')('delivers the registered workflow webhook once and suppresses stale work', async () => {
  await withTestDatabase(async ({ pool }) => {
    await runCoreMigrations(pool)
    const masterKey = Buffer.alloc(32, 32)
    const { database, tenantId, formId, roleId } = await seedRealtimeForm(pool, masterKey)
    const [membership] = await pool.query('SELECT user_id FROM core.memberships WHERE tenant_id = $1 AND role_id = $2', [tenantId, roleId])
    if (typeof membership?.user_id !== 'string') expect.unreachable('Expected fixture member')
    const publisher = membership.user_id
    const permissions = ['submissions:read', 'workflows:manage', 'webhooks:manage']
    await pool.query('UPDATE core.roles SET permissions = $3 WHERE tenant_id = $1 AND id = $2', [tenantId, roleId, permissions])
    const versionId = newId('fv')
    const submissionId = newId('sub')
    const workflowId = newId('wfl')
    const webhookId = newId('whk')
    const url = 'https://receiver.example.test/workflow'
    await pool.query(`
      INSERT INTO core.form_versions (id, tenant_id, form_id, version, schema, schema_hash, plugin_lock, draft_rev, published_by)
      VALUES ($1,$2,$3,1,$4::jsonb,'fixture','{}',0,$5)
    `, [versionId, tenantId, formId, emptySchema('en'), publisher])
    await pool.query("UPDATE core.forms SET current_version_id = $3, status = 'published' WHERE tenant_id = $1 AND id = $2", [tenantId, formId, versionId])
    await pool.query(`
      INSERT INTO core.submissions (id, tenant_id, form_id, form_version_id, number, "values", meta)
      VALUES ($1,$2,$3,$4,1,'{"secret":"never sent"}','{}')
    `, [submissionId, tenantId, formId, versionId])
    const definition = {
      version: 1, start: 'st_callback', trigger: { kind: 'manual' },
      steps: { st_callback: { id: 'st_callback', type: 'workflow-core-steps/webhook', name: { en: 'Notify' }, config: { url },
        transitions: [{ on: '*', to: '$end' }] } }, settings: { allowCancel: true, tracking: { enabled: false, showSteps: 'none' } },
    }
    await pool.query("INSERT INTO core.workflows (id, tenant_id, form_id, name, draft) VALUES ($1,$2,$3,'Fixture',$4::jsonb)",
      [workflowId, tenantId, formId, definition])
    await pool.query('INSERT INTO core.workflow_versions (tenant_id, workflow_id, version, definition, published_by) VALUES ($1,$2,1,$3::jsonb,$4)',
      [tenantId, workflowId, definition, publisher])
    await pool.query("UPDATE core.workflows SET status = 'published', current_version = 1 WHERE tenant_id = $1 AND id = $2", [tenantId, workflowId])
    await pool.query(`
      INSERT INTO core.webhooks (id, tenant_id, name, url, events, form_ids, status)
      VALUES ($1,$2,'Workflow fixture',$3,ARRAY['form.published'],ARRAY[$4],'active')
    `, [webhookId, tenantId, url, formId])
    const kernel = await createWrongformKernel({ directory: process.cwd(), database, plugins: [],
      secretKeys: new SecretKeyRing(1, [{ version: 1, key: masterKey }]), hookLogger: { warn() {}, error() {} },
    })
    try {
      const outbox = kernel.events.outbox ?? expect.unreachable('Expected workflow outbox')
      await kernel.secrets?.put({ tenantId, owner: 'webhooks', name: webhookId }, 'fixture-signing-key')
      const sender = vi.fn<NonNullable<typeof kernel.services.webhookSender>>(async () => ({ status: 204, elapsedMs: 1 }))
      kernel.services.registerWebhookSender(sender)
      const consumer = registerWorkflowWebhookDelivery({ database, kernel, consumers: kernel.events.consumers })
      const processor = new EventProcessor(outbox, kernel.events.consumers)
      const runtime = createWorkflowRuntime({
        outbox, registries: kernel.registries, assign: async () => [],
        async invoke(input) {
          const sent = await planWorkflowWebhook(input, { url, body: { submissionId } })
          return { complete: { outcome: sent ? 'ok' : 'failed' } }
        },
      })
      const enteredAt = new Date().toISOString()
      const state = { tokens: [{ id: 'tok_1', stepId: 'st_callback', status: 'active', enteredAt }], history: [], forks: [], vars: {}, entries: 1 }
      for (const reason of ['success', 'changed target', 'cancelled', 'authorization revoked'] as const) {
        const runId = newId('wfr')
        await pool.query(`
          INSERT INTO core.workflow_runs (id, tenant_id, workflow_id, workflow_version, submission_id, trigger_key, status, state)
          VALUES ($1,$2,$3,1,$4,$5,'running',$6::jsonb)
        `, [runId, tenantId, workflowId, submissionId, reason, state])
        const work = { kind: 'step', tenantId, runId, eventId: newId('evt'), occurredAt: enteredAt, tokenId: 'tok_1', stepId: 'st_callback' } as const
        await runtime(work, new AbortController().signal)
        await runtime(work, new AbortController().signal)
        const events = await pool.query(`
          SELECT payload FROM core.outbox WHERE tenant_id = $1 AND type = 'core.workflow.webhook_requested' AND payload #>> '{data,runId}' = $2
        `, [tenantId, runId])
        expect(events).toHaveLength(1)
        if (reason === 'changed target') await pool.query('UPDATE core.webhooks SET url = $3 WHERE tenant_id = $1 AND id = $2', [tenantId, webhookId, url + '/new'])
        if (reason === 'cancelled') await pool.query("UPDATE core.workflow_runs SET status = 'cancelled' WHERE tenant_id = $1 AND id = $2", [tenantId, runId])
        if (reason === 'authorization revoked') {
          await pool.query("UPDATE core.roles SET permissions = array_remove(permissions, 'webhooks:manage') WHERE tenant_id = $1 AND id = $2", [tenantId, roleId])
        }
        expect(await processor.consume(consumer.id, events[0]?.payload)).toBe('consumed')
        expect(await processor.consume(consumer.id, events[0]?.payload)).toBe('duplicate')
        expect(await pool.query(`
          SELECT input #>> '{input,result,complete,outcome}' AS result
          FROM core.workflow_run_inputs WHERE tenant_id = $1 AND run_id = $2 AND input_key = 'enter:tok_1'
        `, [tenantId, runId])).toEqual(reason === 'cancelled' ? [] : [{ result: reason === 'success' ? 'ok' : 'failed' }])
        await pool.query('UPDATE core.webhooks SET url = $3 WHERE tenant_id = $1 AND id = $2', [tenantId, webhookId, url])
      }
      expect(sender).toHaveBeenCalledTimes(1)
      expect(sender.mock.calls[0]?.[0]).toMatchObject({
        endpoint: url, body: JSON.stringify({ submissionId }), webhookId,
        deliveryId: expect.stringMatching(/^dlv_/u), secret: 'fixture-signing-key', eventType: 'workflow.webhook',
      })
    } finally { await kernel.stop() }
  })
}, 25_000)

import { v } from '@oxog/vld'
import { createWrongformKernel, emptySchema, EventProcessor, newId, Outbox, runCoreMigrations, SecretKeyRing } from '@wrongform/kernel'
import type { DatabasePool } from '@wrongform/kernel'
import { createWorkflowRuntime, planWorkflowWebhook, registerWorkflowWebhookDelivery } from '@wrongform/server'
import { expect, test, vi } from 'vitest'
import { seedRealtimeForm } from './draft-realtime-test-fixture.js'
import { identityDatabase } from './identity-test-fixture.js'
import { withTestDatabase } from './test-database.js'

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1').each(['shared', 'assigned'] as const)(
  'delivers the registered workflow webhook once and suppresses stale work (%s)', { timeout: 25_000 }, async mode => {
    await withTestDatabase(async ({ pool: authority }) => {
      if (mode === 'shared') await exerciseWebhooks(authority, authority)
      else await withTestDatabase(async ({ pool }) => exerciseWebhooks(pool, authority))
    })
  })

async function exerciseWebhooks(pool: DatabasePool, authority: DatabasePool) {
  await runCoreMigrations(authority)
  const masterKey = Buffer.alloc(32, 32)
  const { database, tenantId, formId, roleId } = await seedRealtimeForm(authority, masterKey)
  const [form] = await authority.query('SELECT workspace_id FROM core.forms WHERE tenant_id = $1 AND id = $2', [tenantId, formId])
  const workspaceId = v.string().parse(form?.workspace_id)
  const reference = 'workflow-webhook'
  const assigned = pool !== authority
  if (assigned) {
    await runCoreMigrations(pool)
    await authority.query('UPDATE core.tenants SET db_target = $2 WHERE id = $1', [tenantId, 'dedicated:' + reference])
    await pool.query("INSERT INTO core.plans (id,name,limits) VALUES ('realtime-test','Assigned','{}')")
    await pool.query("INSERT INTO core.tenants (id,slug,name,plan_id,status) VALUES ($1,'assigned','Assigned','realtime-test','active')", [tenantId])
    await pool.query("INSERT INTO core.workspaces (id,tenant_id,name) VALUES ($1,$2,'Assigned')", [workspaceId, tenantId])
    await pool.query(`INSERT INTO core.forms (id,tenant_id,workspace_id,slug,title,status,draft_schema,created_by)
      VALUES ($1,$2,$3,'assigned-form','Assigned form','draft',$4,'fixture')`, [formId, tenantId, workspaceId, emptySchema('en')])
  }
  const [membership] = await authority.query('SELECT user_id FROM core.memberships WHERE tenant_id = $1 AND role_id = $2', [tenantId, roleId])
  if (typeof membership?.user_id !== 'string') expect.unreachable('Expected fixture member')
  const publisher = membership.user_id
  const permissions = ['submissions:read', 'workflows:manage', 'webhooks:manage']
  await authority.query('UPDATE core.roles SET permissions = $3 WHERE tenant_id = $1 AND id = $2', [tenantId, roleId, permissions])
  const versionId = newId('fv')
  const submissionId = newId('sub')
  const workflowId = newId('wfl')
  const webhookId = newId('whk')
  const url = 'https://receiver.example.test/workflow'
  const draft = emptySchema('en')
  const amount = newId('nd')
  const secret = newId('nd')
  const newerVersion = newId('fv')
  const schema = {
    ...draft, pages: draft.pages.map(page => ({ ...page, children: [amount, secret] })),
    nodes: {
      [amount]: { id: amount, key: 'amount', kind: 'field', type: 'core-fields/number', typeVersion: 1, props: {}, layout: { span: 12 } },
      [secret]: { id: secret, key: 'secret', sensitive: true, kind: 'field', type: 'core-fields/text', typeVersion: 1, props: {}, layout: { span: 12 } },
    },
  }
  const reclassified = { ...schema, nodes: { ...schema.nodes, [amount]: { ...schema.nodes[amount], sensitive: true } } }
  await pool.query(`
    INSERT INTO core.form_versions (id, tenant_id, form_id, version, schema, schema_hash, plugin_lock, draft_rev, published_by)
    VALUES ($1,$2,$3,1,$4::jsonb,'fixture','{}',0,$5)
  `, [versionId, tenantId, formId, schema, publisher])
  await pool.query(`
    INSERT INTO core.form_versions (id, tenant_id, form_id, version, schema, schema_hash, plugin_lock, draft_rev, published_by)
    VALUES ($1,$2,$3,2,$4::jsonb,'fixture2','{}',0,$5)
  `, [newerVersion, tenantId, formId, reclassified, publisher])
  await pool.query("UPDATE core.forms SET current_version_id = $3, status = 'published' WHERE tenant_id = $1 AND id = $2", [tenantId, formId, versionId])
  await pool.query(`
    INSERT INTO core.submissions (id, tenant_id, form_id, form_version_id, number, "values", meta)
    VALUES ($1,$2,$3,$4,1,'{"secret":"never sent","amount":75}','{}')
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
  const payloadDefinition = { ...definition, steps: { st_callback: { ...definition.steps.st_callback, config: { url, payload: { amount: 'amount' } } } } }
  await pool.query('INSERT INTO core.workflow_versions (tenant_id, workflow_id, version, definition, published_by) VALUES ($1,$2,2,$3::jsonb,$4)',
    [tenantId, workflowId, payloadDefinition, publisher])
  await pool.query("UPDATE core.workflows SET status = 'published', current_version = 1 WHERE tenant_id = $1 AND id = $2", [tenantId, workflowId])
  await pool.query(`
    INSERT INTO core.webhooks (id, tenant_id, name, url, events, form_ids, status)
    VALUES ($1,$2,'Workflow fixture',$3,ARRAY['form.published'],ARRAY[$4],'active')
  `, [webhookId, tenantId, url, formId])
  const kernel = await createWrongformKernel({ directory: process.cwd(), database, plugins: [],
    secretKeys: new SecretKeyRing(1, [{ version: 1, key: masterKey }]), hookLogger: { warn() {}, error() {} },
  })
  try {
    const outbox = assigned ? new Outbox(identityDatabase(pool), kernel.events.catalog)
      : kernel.events.outbox ?? expect.unreachable('Expected workflow outbox')
    await kernel.secrets?.put({ tenantId, owner: 'webhooks', name: webhookId }, 'fixture-signing-key')
    const sender = vi.fn<NonNullable<typeof kernel.services.webhookSender>>(async () => ({ status: 204, elapsedMs: 1 }))
    kernel.services.registerWebhookSender(sender)
    const consumer = registerWorkflowWebhookDelivery({ database, kernel, consumers: kernel.events.consumers })
    const processor = new EventProcessor(outbox, kernel.events.consumers, undefined, assigned ? database : undefined)
    const runtime = createWorkflowRuntime({
      outbox, registries: kernel.registries, assign: async () => [],
      ...(assigned && { requiredAssignment: { tenantId, reference, primary: database } }),
      async invoke(input) {
        const sent = await planWorkflowWebhook(input, { url, body: { submissionId } })
        return { complete: { outcome: sent ? 'ok' : 'failed' } }
      },
    })
    const enteredAt = new Date().toISOString()
    const state = { tokens: [{ id: 'tok_1', stepId: 'st_callback', status: 'active', enteredAt }], history: [], forks: [], vars: {}, entries: 1 }
    for (const reason of ['success', 'fields', 'edited', 'reclassified', 'changed target', 'cancelled', 'workspace archived', 'authorization revoked'] as const) {
      const runId = newId('wfr')
      const workflowVersion = reason === 'fields' || reason === 'edited' || reason === 'reclassified' ? 2 : 1
      await pool.query(`
        INSERT INTO core.workflow_runs (id, tenant_id, workflow_id, workflow_version, submission_id, trigger_key, status, state)
        VALUES ($1,$2,$3,$7,$4,$5,'running',$6::jsonb)
      `, [runId, tenantId, workflowId, submissionId, reason, state, workflowVersion])
      const work = { kind: 'step', tenantId, runId, eventId: newId('evt'), occurredAt: enteredAt, tokenId: 'tok_1', stepId: 'st_callback' } as const
      await runtime(work, new AbortController().signal)
      await runtime(work, new AbortController().signal)
      const events = await pool.query(`
        SELECT payload FROM core.outbox WHERE tenant_id = $1 AND type = 'core.workflow.webhook_requested' AND payload #>> '{data,runId}' = $2
      `, [tenantId, runId])
      expect(events).toHaveLength(1)
      expect(JSON.stringify(events[0]?.payload)).not.toContain('never sent')
      expect(JSON.stringify(events[0]?.payload)).not.toContain('"amount"')
      if (reason === 'edited') {
        await pool.query(`UPDATE core.submissions SET "values" = jsonb_set("values", '{amount}', '90'::jsonb)
          WHERE tenant_id = $1 AND id = $2`, [tenantId, submissionId])
      }
      if (reason === 'reclassified') {
        await pool.query('UPDATE core.forms SET current_version_id = $3 WHERE tenant_id = $1 AND id = $2', [tenantId, formId, newerVersion])
      }
      if (reason === 'changed target') await pool.query('UPDATE core.webhooks SET url = $3 WHERE tenant_id = $1 AND id = $2', [tenantId, webhookId, url + '/new'])
      if (reason === 'cancelled') await pool.query("UPDATE core.workflow_runs SET status = 'cancelled' WHERE tenant_id = $1 AND id = $2", [tenantId, runId])
      if (reason === 'workspace archived') await authority.query(
        'UPDATE core.workspaces SET archived_at = now() WHERE tenant_id = $1 AND id = $2', [tenantId, workspaceId])
      if (reason === 'authorization revoked') {
        await authority.query("UPDATE core.roles SET permissions = array_remove(permissions, 'webhooks:manage') WHERE tenant_id = $1 AND id = $2", [tenantId, roleId])
      }
      expect(await processor.consume(consumer.id, events[0]?.payload)).toBe('consumed')
      expect(await processor.consume(consumer.id, events[0]?.payload)).toBe('duplicate')
      const outcomes = await pool.query(`
        SELECT input #>> '{input,result,complete,outcome}' AS result
        FROM core.workflow_run_inputs WHERE tenant_id = $1 AND run_id = $2 AND input_key = 'enter:tok_1'
      `, [tenantId, runId])
      expect(outcomes, reason).toEqual(reason === 'cancelled' || reason === 'workspace archived' ? [] : [{ result: (reason === 'success' || reason === 'fields') ? 'ok' : 'failed' }])
      if (reason === 'workspace archived') await authority.query(
        'UPDATE core.workspaces SET archived_at = NULL WHERE tenant_id = $1 AND id = $2', [tenantId, workspaceId])
      await pool.query('UPDATE core.webhooks SET url = $3 WHERE tenant_id = $1 AND id = $2', [tenantId, webhookId, url])
      await pool.query('UPDATE core.forms SET current_version_id = $3 WHERE tenant_id = $1 AND id = $2', [tenantId, formId, versionId])
    }
    if (assigned) expect(await authority.query('SELECT id FROM core.workflow_webhook_requests WHERE tenant_id = $1', [tenantId])).toEqual([])
    expect(sender).toHaveBeenCalledTimes(2)
    expect(sender.mock.calls[0]?.[0]).toMatchObject({
      endpoint: url, body: JSON.stringify({ submissionId }), webhookId,
      deliveryId: expect.stringMatching(/^dlv_/u), secret: 'fixture-signing-key', eventType: 'workflow.webhook',
    })
    expect(sender.mock.calls[1]?.[0].body).toBe(JSON.stringify({ amount: 75 }))
  } finally { await kernel.stop() }
}

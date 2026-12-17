import { v } from '@oxog/vld'
import {
  createIdentitySessions, emptySchema, EventProcessor, newId, Outbox, readTenantPermissions, runCoreMigrations, SecretKeyRing, SecretStore,
} from '@wrongform/kernel'
import type { DatabasePool } from '@wrongform/kernel'
import {
  createHttpApp, createTenantAuthenticator, createWorkflowCatalogueRoute, createWorkflowDefinitionRoutes, createWorkflowRuntime,
  notifyWorkflowMembers, registerWorkflowSlackDelivery,
} from '@wrongform/server'
import { expect, test, vi } from 'vitest'
import { seedRealtimeForm } from './draft-realtime-test-fixture.js'
import { identityDatabase } from './identity-test-fixture.js'
import { withTestDatabase } from './test-database.js'
import { withWorkflowKernel } from './workflow-kernel-test-fixture.js'

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1').each(['shared', 'assigned'] as const)(
  'delivers Slack workflow outcomes under current tenant authority (%s)', { timeout: 45_000 }, async mode => {
    await withTestDatabase(async ({ pool: authority }) => {
      if (mode === 'shared') await exercise(authority, authority)
      else await withTestDatabase(async ({ pool }) => exercise(pool, authority))
    })
  })

async function exercise(pool: DatabasePool, authority: DatabasePool) {
  await runCoreMigrations(authority)
  const masterKey = Buffer.alloc(32, 63)
  const { database, tenantId, formId, roleId, cookie, csrfToken } = await seedRealtimeForm(authority, masterKey)
  const [form] = await authority.query('SELECT workspace_id, created_by FROM core.forms WHERE tenant_id = $1 AND id = $2', [tenantId, formId])
  const { workspace_id: workspaceId, created_by: publisher } = v.object({ workspace_id: v.string(), created_by: v.string() }).parse(form)
  const assigned = pool !== authority
  const reference = 'workflow-slack'
  if (assigned) {
    await runCoreMigrations(pool)
    await authority.query('UPDATE core.tenants SET db_target = $2 WHERE id = $1', [tenantId, 'dedicated:' + reference])
    await pool.query("INSERT INTO core.plans (id,name,limits) VALUES ('realtime-test','Assigned','{}')")
    await pool.query("INSERT INTO core.tenants (id,slug,name,plan_id,status) VALUES ($1,'assigned','Assigned','realtime-test','active')", [tenantId])
    await pool.query("INSERT INTO core.workspaces (id,tenant_id,name) VALUES ($1,$2,'Assigned')", [workspaceId, tenantId])
    await pool.query(`INSERT INTO core.forms (id,tenant_id,workspace_id,slug,title,status,draft_schema,created_by)
      VALUES ($1,$2,$3,'assigned-form','Assigned form','draft',$4,$5)`, [formId, tenantId, workspaceId, emptySchema('en'), publisher])
  }
  const scopes = ['forms:read', 'submissions:read', 'workflows:manage', 'plugins:manage']
  await authority.query('UPDATE core.roles SET permissions = $3 WHERE tenant_id = $1 AND id = $2', [tenantId, roleId, scopes])
  const formVersionId = newId('fv')
  const submissionId = newId('sub')
  const workflowId = newId('wfl')
  const step = { id: 'st_notify', type: 'workflow-core-steps/notify', name: { en: 'Notify Slack' },
    config: { channel: 'slack', template: 'workflow', recipients: [] },
    transitions: [{ on: 'sent', to: '$end' }, { on: 'failed', to: '$end', endOutcome: 'rejected' }],
  } as const
  const definition = { version: 1, start: step.id, trigger: { kind: 'manual' }, steps: { [step.id]: step },
    settings: { allowCancel: true, tracking: { enabled: false, showSteps: 'none' } } }
  await pool.query(`INSERT INTO core.form_versions (id, tenant_id, form_id, version, schema, schema_hash, plugin_lock, draft_rev, published_by)
    VALUES ($1,$2,$3,1,$4,'fixture','{}',0,$5)`, [formVersionId, tenantId, formId, emptySchema('en'), publisher])
  await pool.query("UPDATE core.forms SET current_version_id = $3, status = 'published' WHERE tenant_id = $1 AND id = $2", [tenantId, formId, formVersionId])
  await pool.query(`INSERT INTO core.submissions (id,tenant_id,form_id,form_version_id,number,"values",meta)
    VALUES ($1,$2,$3,$4,1,'{"secret":"never sent"}','{}')`, [submissionId, tenantId, formId, formVersionId])
  await pool.query("INSERT INTO core.workflows (id, tenant_id, form_id, name, draft) VALUES ($1,$2,$3,'Fixture',$4)",
    [workflowId, tenantId, formId, definition])

  const webhookUrl = 'https://hooks.slack.com/services/TTEST/BTEST/fixture_token'
  const secrets = new SecretStore(database, new SecretKeyRing(1, [{ version: 1, key: masterKey }]))
  const send = vi.fn(async () => ({}))
  const slack = { secrets, provider: () => ({ pluginId: 'notify-slack', fullName: 'notify-slack/channel', name: 'channel',
    configSchema: v.strictObject({ webhookUrl: v.url() }), recipientSchema: v.literal('channel'), send }) }
  await withWorkflowKernel(database, authority, [tenantId], async kernel => {
    await authority.query(`INSERT INTO core.plugin_installations (plugin_id, package_name, version, trust, manifest, status)
      VALUES ('notify-slack','@wrongform/plugin-notify-slack','0.1.0','core','{}','installed')`)
    await authority.query("INSERT INTO core.tenant_plugins (tenant_id, plugin_id, enabled) VALUES ($1,'notify-slack',true)", [tenantId])
    if (!assigned) {
      const { resolvePermissions } = kernel.authorization ?? expect.unreachable('Expected authorization')
      const sessions = createIdentitySessions(database, { masterKey })
      const app = createHttpApp({
        version: '1.0.0', readiness: { postgres: () => true, migrations: () => true, criticalPlugins: () => true },
        security: { requests: kernel.requests, authenticate: createTenantAuthenticator({ database, sessions, resolvePermissions }) },
        routes: [...createWorkflowDefinitionRoutes(kernel, undefined, slack), createWorkflowCatalogueRoute(kernel, undefined, slack)],
      })
      const origin = 'https://example.test'
      const workflowPath = `/api/v1/forms/${formId}/workflows/${workflowId}`
      const cataloguePath = `/api/v1/forms/${formId}/workflow-steps`
      const get = (path: string) => app.fetch(new Request(origin + path, { headers: { cookie } }))
      const draft = await get(workflowPath)
      expect(draft.status).toBe(200)
      const etag = draft.headers.get('etag') ?? expect.unreachable('Expected workflow revision')
      const publish = () => app.fetch(new Request(origin + workflowPath + '/publish', {
        method: 'POST', headers: { cookie, 'If-Match': etag, 'X-WF-CSRF': csrfToken, 'Content-Type': 'application/json' },
        body: '{}',
      }))
      expect(await (await get(cataloguePath)).json()).not.toHaveProperty('slackAvailable')
      expect(await (await publish()).json()).toMatchObject({ issues: [{ code: 'workflow.slack_unavailable' }] })
      await secrets.put({ tenantId, owner: 'notify-slack', name: 'webhook-url' }, webhookUrl)
      await authority.query("UPDATE core.roles SET permissions = array_remove(permissions, 'plugins:manage') WHERE tenant_id = $1 AND id = $2", [tenantId, roleId])
      expect(await (await get(cataloguePath)).json()).not.toHaveProperty('slackAvailable')
      expect((await publish()).status).toBe(403)
      await authority.query('UPDATE core.roles SET permissions = $3 WHERE tenant_id = $1 AND id = $2', [tenantId, roleId, scopes])
      expect(await (await get(cataloguePath)).json()).toMatchObject({ slackAvailable: true })
      const published = await publish()
      expect(published.status, await published.text()).toBe(201)
    } else {
      await secrets.put({ tenantId, owner: 'notify-slack', name: 'webhook-url' }, webhookUrl)
      await pool.query(`INSERT INTO core.workflow_versions (tenant_id, workflow_id, version, definition, published_by)
        VALUES ($1,$2,1,$3,$4)`, [tenantId, workflowId, definition, publisher])
      await pool.query("UPDATE core.workflows SET status = 'published', current_version = 1 WHERE tenant_id = $1 AND id = $2", [tenantId, workflowId])
    }
    expect(await database.withTenant(tenantId, tx => readTenantPermissions(tx, publisher, tenantId)))
      .toMatchObject({ tenant: new Set(scopes) })

    const outbox = new Outbox(identityDatabase(pool), kernel.events.catalog)
    const consumer = registerWorkflowSlackDelivery(kernel.events.consumers, database, slack)
    const processor = new EventProcessor(outbox, kernel.events.consumers, undefined, assigned ? database : undefined)
    const runtime = createWorkflowRuntime({ outbox, registries: kernel.registries, assign: async () => [],
      ...(assigned && { requiredAssignment: { tenantId, reference, primary: database } }),
      async invoke(input) {
        const sent = await notifyWorkflowMembers(input, () => undefined, step.config)
        return { complete: { outcome: sent ? 'sent' : 'failed' } }
      },
    })
    const enteredAt = new Date().toISOString()
    const tokenId = 'tok_1'
    const state = { tokens: [{ id: tokenId, stepId: step.id, status: 'active', enteredAt }], history: [], forks: [], vars: {}, entries: 1 }
    for (const reason of ['success', 'provider failure', 'cancelled', 'authorization revoked'] as const) {
      const runId = newId('wfr')
      await pool.query(`INSERT INTO core.workflow_runs (id, tenant_id, workflow_id, workflow_version, submission_id, trigger_key, status, state)
        VALUES ($1,$2,$3,1,$4,$5,'running',$6)`, [runId, tenantId, workflowId, submissionId, reason, state])
      const work = { kind: 'step', tenantId, runId, eventId: newId('evt'), occurredAt: enteredAt, tokenId, stepId: step.id } as const
      await runtime(work, new AbortController().signal)
      await runtime({ ...work, eventId: newId('evt') }, new AbortController().signal)
      const events = await pool.query(`SELECT payload FROM core.outbox WHERE tenant_id = $1 AND type = 'core.workflow.slack_requested'
        AND payload #>> '{subject,id}' = $2`, [tenantId, runId])
      expect(events).toHaveLength(1)
      expect(events[0]?.payload).toMatchObject({ data: { tokenId } })
      expect(JSON.stringify(events[0]?.payload)).not.toContain('never sent')
      expect(JSON.stringify(events[0]?.payload)).not.toContain(webhookUrl)
      if (reason === 'provider failure') send.mockRejectedValueOnce(new Error('Provider rejected the notification'))
      if (reason === 'cancelled') await pool.query("UPDATE core.workflow_runs SET status = 'cancelled' WHERE tenant_id = $1 AND id = $2", [tenantId, runId])
      if (reason === 'authorization revoked') {
        await authority.query("UPDATE core.roles SET permissions = array_remove(permissions, 'plugins:manage') WHERE tenant_id = $1 AND id = $2", [tenantId, roleId])
      }
      expect(await processor.consume(consumer.id, events[0]?.payload)).toBe('consumed')
      expect(await processor.consume(consumer.id, events[0]?.payload)).toBe('duplicate')
      const outcomes = await pool.query(`SELECT input #>> '{input,result,complete,outcome}' AS result
        FROM core.workflow_run_inputs WHERE tenant_id = $1 AND run_id = $2 AND input_key = 'enter:tok_1'`, [tenantId, runId])
      expect(outcomes, reason).toEqual(reason === 'cancelled' ? [] : [{ result: reason === 'success' ? 'sent' : 'failed' }])
    }
    expect(send).toHaveBeenCalledTimes(2)
    expect(send.mock.calls[0]).toEqual([
      { template: 'workflow-notice', locale: 'en', data: { runId: expect.stringMatching(/^wfr_/u), submissionId }, to: 'channel' },
      { webhookUrl }, { tenantId, signal: expect.any(AbortSignal) },
    ])
  })
}

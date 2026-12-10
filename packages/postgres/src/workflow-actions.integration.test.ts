import { createHash, createHmac, hkdfSync } from 'node:crypto'
import { v } from '@oxog/vld'
import { createOpaqueToken, createRateLimiter, createWrongformKernel, digestOpaqueToken, emptySchema, eventEnvelopeSchema, EventProcessor, newId, Outbox, runCoreMigrations } from '@wrongform/kernel'
import type { DatabasePool, TenantContentRouter } from '@wrongform/kernel'
import { createFormEmailRenderer, createHttpApp, createWorkflowActionRoutes, enqueueWorkflowInput, registerWorkflowActionDelivery } from '@wrongform/server'
import { expect, test, vi } from 'vitest'
import { seedRealtimeForm } from './draft-realtime-test-fixture.js'
import { identityDatabase } from './identity-test-fixture.js'
import { withTestDatabase } from './test-database.js'

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1').each(['shared', 'assigned'] as const)(
  'external approval consumes one task only on the %s database', { timeout: 30_000 }, async mode => {
    await withTestDatabase(async ({ pool: source }) => {
      if (mode === 'shared') await exerciseAction(source, source)
      else await withTestDatabase(async ({ pool }) => exerciseAction(pool, source))
    })
  })

async function exerciseAction(pool: DatabasePool, source: DatabasePool) {
  await runCoreMigrations(source)
  const masterKey = Buffer.alloc(32, 59)
  const { database: primary, tenantId, formId } = await seedRealtimeForm(source, masterKey)
  const assigned = pool !== source
  const [original] = await source.query('SELECT workspace_id FROM core.forms WHERE tenant_id = $1 AND id = $2', [tenantId, formId])
  const workspace = v.string().parse(original?.workspace_id)
  if (assigned) {
    await runCoreMigrations(pool)
    await source.query("UPDATE core.tenants SET db_target = 'dedicated:workflow-action' WHERE id = $1", [tenantId])
    await pool.query("INSERT INTO core.plans (id,name,limits) VALUES ('realtime-test','Assigned','{}')")
    await pool.query("INSERT INTO core.tenants (id,slug,name,plan_id,status) VALUES ($1,'assigned','Assigned','realtime-test','active')", [tenantId])
    await pool.query("INSERT INTO core.workspaces (id,tenant_id,name) VALUES ($1,$2,'Assigned')", [workspace, tenantId])
    await pool.query(`INSERT INTO core.forms (id,tenant_id,workspace_id,slug,title,status,draft_schema,created_by)
      VALUES ($1,$2,$3,'assigned-form','Assigned form','published',$4,'fixture')`, [formId, tenantId, workspace, emptySchema('en')])
  }
  const database = assigned ? identityDatabase(pool) : primary
  const routing: Pick<TenantContentRouter, 'read' | 'write'> | undefined = assigned ? {
    read: (id, _, run) => database.withTenant(id, run, { snapshot: true }),
    write: (id, _, run) => database.withTenant(id, run),
  } : undefined
  const fixture = await prepareApprovalForm(pool, masterKey, tenantId, formId)
  const active = await fixture(1, '1 hour')
  const expired = await fixture(2, '-1 second')
  const cancelled = await fixture(3, '1 hour')
  await database.withTenant(tenantId, tx => enqueueWorkflowInput(tx, { tenantId, runId: cancelled.runId }, 'cancel', {
    occurredAt: new Date().toISOString(), input: { kind: 'cancel', actor: { kind: 'system' } },
  }))
  const kernel = await createWrongformKernel({ directory: process.cwd(), database: primary, plugins: [], hookLogger: { warn() {}, error() {} } })
  try {
    const invoke = vi.fn<Parameters<typeof createWorkflowActionRoutes>[3]>(async input => {
      expect(input.work.kind).toBe('task')
      expect(input.token.id).toBe('tok_1')
      return { complete: { outcome: 'approved' } }
    })
    const app = createHttpApp({
      version: '1.0.0', readiness: { postgres: () => true, migrations: () => true, criticalPlugins: () => true },
      security: { requests: kernel.requests }, rateLimiter: createRateLimiter(primary, { secret: masterKey }),
      routes: createWorkflowActionRoutes(primary, kernel, masterKey, invoke, routing),
    })
    const origin = 'https://forms.example.test'
    const url = origin + '/api/public/v1/workflow-action'
    const legacy = (token: string) => origin + '/api/public/v1/actions/' + token
    const bearer = (token: string) => ({ authorization: 'Bearer ' + token })
    const get = (token: string) => app.fetch(new Request(url, { headers: bearer(token) }))
    const refresh = (locator: string) => app.fetch(new Request(url + '/refresh', {
      method: 'POST', headers: { origin, 'content-type': 'application/json', ...bearer(locator) }, body: '{}',
    }))
    const refreshLegacy = (locator: string) => app.fetch(new Request(legacy(locator) + '/refresh', {
      method: 'POST', headers: { origin, 'content-type': 'application/json' }, body: '{}',
    }))
    expect((await get(expired.token)).status).toBe(404)
    expect((await get(cancelled.token)).status).toBe(404)
    expect((await get(createOpaqueToken())).status).toBe(404)
    expect((await get(active.token)).status).toBe(404)
    await source.query("INSERT INTO core.installation_settings (public_url) VALUES ('https://forms.example.test')")
    const send = vi.fn<Parameters<typeof registerWorkflowActionDelivery>[0]['send']>().mockResolvedValue(undefined)
    const outbox = new Outbox(database, kernel.events.catalog)
    const event = await outbox.transaction({ tenantId, actor: { kind: 'system' }, now: new Date(), requestId: 'external-approval' },
      tx => tx.emit('core.workflow.action_email_requested', {}, { subject: { type: 'workflow_task', id: active.taskId } }))
    const consumer = registerWorkflowActionDelivery({ consumers: kernel.events.consumers, masterKey, send,
      publicUrl: 'https://fallback.example.test', render: await createFormEmailRenderer() })
    const processor = new EventProcessor(outbox, kernel.events.consumers, undefined, assigned ? primary : undefined)
    const emailedToken = (index: number) => {
      const message = send.mock.calls[index]?.[1]
      expect(message).toMatchObject({ to: 'external@example.test', template: 'workflow-approval', data: {} })
      expect(message?.content?.text).toContain(origin + '/a/review?d=approved#' + active.token + '.')
      return message?.content?.text.match(/\/a\/review\?d=approved#([A-Za-z0-9_-]{43}\.[A-Za-z0-9_-]{43})/u)?.[1]
        ?? expect.unreachable('Expected the emailed approval authorization')
    }
    expect(await processor.consume(consumer.id, event)).toBe('consumed')
    expect(await processor.consume(consumer.id, event)).toBe('duplicate')
    expect(send).toHaveBeenCalledTimes(1)
    const oldToken = emailedToken(0)
    expect((await get(oldToken)).status).toBe(200)
    expect((await app.fetch(new Request(legacy(oldToken)))).status).toBe(200)
    expect((await app.fetch(new Request(url + '?token=' + oldToken))).status).toBe(404)
    expect(await pool.query(`SELECT action_authorization_expires_at > clock_timestamp() AS "active",
        action_authorization_expires_at <= clock_timestamp() + interval '10 minutes' AS "bounded"
      FROM core.workflow_tasks WHERE tenant_id = $1 AND id = $2`, [tenantId, active.taskId]))
      .toEqual([{ active: true, bounded: true }])
    expect((await get(active.token)).status).toBe(404)
    const deadline = await pool.query('SELECT action_token_expires_at FROM core.workflow_tasks WHERE tenant_id = $1 AND id = $2', [tenantId, active.taskId])
    await pool.query(`UPDATE core.workflow_tasks SET action_authorization_expires_at = clock_timestamp() - interval '1 second'
      WHERE tenant_id = $1 AND id = $2`, [tenantId, active.taskId])
    expect((await get(oldToken)).status).toBe(404)
    expect((await app.fetch(new Request(legacy(oldToken)))).status).toBe(404)
    for (const locator of [expired.token, cancelled.token, createOpaqueToken(), active.token]) {
      const recovery = await (assigned ? refresh : refreshLegacy)(locator)
      expect(recovery.status).toBe(204)
      expect(await recovery.text()).toBe('')
    }
    const requested = await pool.query(`SELECT payload FROM core.outbox WHERE tenant_id = $1
      AND type = 'core.workflow.action_email_requested' AND id <> $2`, [tenantId, event.id])
    expect(requested).toHaveLength(1)
    expect(await processor.consume(consumer.id, eventEnvelopeSchema.parse(requested[0]?.payload))).toBe('consumed')
    expect(send).toHaveBeenCalledTimes(2)
    const approvalToken = emailedToken(1)
    expect(approvalToken).not.toBe(oldToken)
    expect((await get(oldToken)).status).toBe(404)
    expect(await pool.query('SELECT action_token_expires_at FROM core.workflow_tasks WHERE tenant_id = $1 AND id = $2', [tenantId, active.taskId])).toEqual(deadline)
    const submit = (body: object, source = origin, token = approvalToken) => app.fetch(new Request(url, {
      method: 'POST', headers: { origin: source, 'content-type': 'application/json', ...bearer(token) }, body: JSON.stringify(body),
    }))
    const submitLegacy = (body: object) => app.fetch(new Request(legacy(approvalToken), {
      method: 'POST', headers: { origin, 'content-type': 'application/json' }, body: JSON.stringify(body),
    }))
    const loaded = await get(approvalToken)
    expect(loaded.status).toBe(200)
    expect(loaded.headers.get('cache-control')).toBe('no-store')
    expect(loaded.headers.get('referrer-policy')).toBe('no-referrer')
    const content = await loaded.text()
    for (const hidden of ['private@example.test', 'external@example.test', 'recently sensitive', 'unselected text', 'private-file-reference']) {
      expect(content).not.toContain(hidden)
    }
    expect(v.object({ summary: v.array(v.unknown()) }).parse(JSON.parse(content)).summary).toHaveLength(1)
    const link = v.object({ csrf: v.string() }).parse(JSON.parse(content))
    expect(JSON.parse(content)).toMatchObject({ title: { en: 'Review this request' }, number: 1,
      decisions: ['approved', 'rejected'], requireComment: 'onReject', summary: [{ label: { en: 'Amount' }, value: 125 }] })
    expect((await get(approvalToken)).status).toBe(200)
    expect(invoke).not.toHaveBeenCalled()
    expect(await pool.query('SELECT status, decision FROM core.workflow_tasks WHERE tenant_id = $1 AND id = $2', [tenantId, active.taskId]))
      .toEqual([{ status: 'open', decision: null }])
    expect((await submit({ ...link, decision: 'approved' }, origin, active.token)).status).toBe(404)
    expect((await submit({ ...link, decision: 'approved' }, 'https://outside.example.test')).status).toBe(403)
    expect((await submit({ csrf: createOpaqueToken(), decision: 'approved' })).status).toBe(403)
    expect((await submitLegacy({ csrf: createOpaqueToken(), decision: 'approved' })).status).toBe(403)
    expect((await submit({ ...link, decision: 'rejected' })).status).toBe(422)
    if (assigned) {
      const route = createHash('sha256').update('wrongform.workflow.action-route.v1:' + active.token).digest('hex')
      expect(await source.query('SELECT route_digest FROM core.workflow_action_locations WHERE tenant_id = $1', [tenantId])).toEqual([{ route_digest: route }])
      expect(await pool.query('SELECT route_digest FROM core.workflow_action_locations WHERE tenant_id = $1', [tenantId])).toEqual([])
      await source.query('UPDATE core.workspaces SET archived_at = now() WHERE tenant_id = $1 AND id = $2', [tenantId, workspace])
      expect((await get(approvalToken)).status).toBe(404)
      expect((await submit({ ...link, decision: 'approved' })).status).toBe(404)
      await source.query('UPDATE core.workspaces SET archived_at = NULL WHERE tenant_id = $1 AND id = $2', [tenantId, workspace])
    }
    const decide = assigned ? submit : submitLegacy
    const writes = await Promise.all([decide({ ...link, decision: 'approved' }), decide({ ...link, decision: 'approved' })])
    expect(writes.map(result => result.status).sort()).toEqual([204, 404])
    expect(invoke).toHaveBeenCalledOnce()
    expect((await get(approvalToken)).status).toBe(404)
    expect(await pool.query(`SELECT status, decision, action_authorization_digest, action_authorization_expires_at, action_authorization_nonce
      FROM core.workflow_tasks WHERE tenant_id = $1 AND id = $2`, [tenantId, active.taskId]))
      .toEqual([{ status: 'completed', decision: 'approved', action_authorization_digest: null,
        action_authorization_expires_at: null, action_authorization_nonce: null }])
    expect(await pool.query("SELECT input_key FROM core.workflow_run_inputs WHERE tenant_id = $1 AND run_id = $2", [tenantId, active.runId]))
      .toEqual([{ input_key: 'task:tok_1' }])
    if (assigned) {
      expect(await source.query('SELECT id FROM core.workflow_tasks WHERE tenant_id = $1', [tenantId])).toEqual([])
      expect(await source.query('SELECT input_key FROM core.workflow_run_inputs WHERE tenant_id = $1', [tenantId])).toEqual([])
    }
  } finally { await kernel.stop() }
}

async function prepareApprovalForm(pool: DatabasePool, masterKey: Buffer, tenantId: string, formId: string) {
  const versionId = newId('fv')
  const workflowId = newId('wfl')
  const currentVersion = newId('fv')
  const base = emptySchema('en')
  const fields = ['amount', 'email', 'reclassified', 'unused', 'attachment'].map(key => ({
    id: newId('nd'), key, kind: 'field', type: key === 'attachment' ? 'core-fields/file' : 'core-fields/text',
    typeVersion: 1, props: {}, label: { en: key === 'amount' ? 'Amount' : key }, sensitive: key === 'email', layout: { span: 12 },
  }))
  const schema = (current: boolean) => ({
    ...base, pages: base.pages.map(page => ({ ...page, children: fields.map(field => field.id) })),
    nodes: Object.fromEntries(fields.map(field => [field.id, { ...field, sensitive: field.sensitive || (current && field.key === 'reclassified') }])),
  })
  await pool.query(`INSERT INTO core.form_versions (id, tenant_id, form_id, version, schema, schema_hash, plugin_lock, draft_rev, published_by)
    VALUES ($1,$2,$3,1,$4::jsonb,'fixture','{}',0,'test'), ($5,$2,$3,2,$6::jsonb,'current','{}',0,'test')`,
  [versionId, tenantId, formId, schema(false), currentVersion, schema(true)])
  await pool.query("UPDATE core.forms SET current_version_id = $3, status = 'published' WHERE tenant_id = $1 AND id = $2", [tenantId, formId, currentVersion])
  const definition = {
    version: 1, start: 'st_approval', trigger: { kind: 'manual' },
    steps: { st_approval: { id: 'st_approval', type: 'workflow-core-steps/approval', name: { en: 'Review' },
      config: {}, transitions: [{ on: '*', to: '$end' }] } }, settings: { allowCancel: true, tracking: { enabled: false, showSteps: 'none' } },
  }
  await pool.query("INSERT INTO core.workflows (id, tenant_id, form_id, name, draft) VALUES ($1,$2,$3,'Review',$4::jsonb)",
    [workflowId, tenantId, formId, definition])
  await pool.query(`INSERT INTO core.workflow_versions (tenant_id, workflow_id, version, definition, published_by)
    VALUES ($1,$2,1,$3::jsonb,'test')`, [tenantId, workflowId, definition])
  await pool.query("UPDATE core.workflows SET status = 'published', current_version = 1 WHERE tenant_id = $1 AND id = $2", [tenantId, workflowId])
  const actionKey = Buffer.from(hkdfSync('sha256', masterKey, 'wrongform', 'wrongform.workflow-action-token.v1', 32))
  return async function fixture(number: number, validity: string, {
    amount = 125, recipient = 'external@example.test', title = 'Review this request',
  } = {}) {
    const submissionId = newId('sub')
    const runId = newId('wfr')
    const taskId = newId('wft')
    const token = createHmac('sha256', actionKey).update(JSON.stringify([tenantId, taskId])).digest('base64url')
    await pool.query(`INSERT INTO core.submissions (id, tenant_id, form_id, form_version_id, number, "values", meta)
      VALUES ($1,$2,$3,$4,$5,$6::jsonb,'{}')`, [submissionId, tenantId, formId, versionId, number,
      { amount, email: 'private@example.test', reclassified: 'recently sensitive', unused: 'unselected text',
        attachment: 'private-file-reference' }])
    const state = { tokens: [{ stepId: 'st_approval', status: 'waiting', id: 'tok_1', enteredAt: new Date().toISOString() }],
      forks: [], history: [], entries: 1, vars: {} }
    await pool.query(`INSERT INTO core.workflow_runs (id, tenant_id, workflow_id, workflow_version, submission_id, trigger_key, status, state)
      VALUES ($1,$2,$3,1,$4,$4,'waiting',$5::jsonb)`, [runId, tenantId, workflowId, submissionId, state])
    const spec = { title: { en: title }, summaryKeys: ['amount', 'email', 'reclassified', 'attachment'], allowedDecisions: ['approved', 'rejected'], form: { requireComment: 'onReject' } }
    await pool.query(`INSERT INTO core.workflow_tasks (id, tenant_id, run_id, token_id, step_id, kind, assignee_type, assignee_id, spec,
      action_token_hash, action_token_expires_at)
      VALUES ($1,$2,$3,'tok_1','st_approval','approval','email',$4,$5::jsonb,$6,now() + $7::interval)`,
    [taskId, tenantId, runId, recipient, spec, digestOpaqueToken(token), validity])
    return { token, runId, taskId }
  }
}

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')(
  'keeps external approval decisions and renewal scoped across organizations', { timeout: 30_000 }, async () => {
    await withTestDatabase(async ({ pool }) => {
      await runCoreMigrations(pool)
      const masterKey = Buffer.alloc(32, 59)
      const primary = await seedRealtimeForm(pool, masterKey)
      const otherTenant = newId('tnt')
      const otherWorkspace = newId('ws')
      const otherForm = newId('frm')
      await pool.query("INSERT INTO core.tenants (id, slug, name, plan_id, status) VALUES ($1,'other','Other','realtime-test','active')", [otherTenant])
      await pool.query("INSERT INTO core.workspaces (id, tenant_id, name) VALUES ($1,$2,'Other')", [otherWorkspace, otherTenant])
      await pool.query(`INSERT INTO core.forms (id, tenant_id, workspace_id, title, slug, status, draft_schema, created_by)
        VALUES ($1,$2,$3,'Other form','realtime-form','draft',$4::jsonb,$5)`, [otherForm, otherTenant, otherWorkspace, emptySchema('en'), 'fixture'])
      const organizations = [
        { tenantId: primary.tenantId, formId: primary.formId, amount: 125, recipient: 'first@example.test', title: 'First review', bearer: false },
        { tenantId: otherTenant, formId: otherForm, amount: 250, recipient: 'second@example.test', title: 'Second review', bearer: true },
      ]
      const database = primary.database
      const kernel = await createWrongformKernel({ directory: process.cwd(), database, plugins: [], hookLogger: { warn() {}, error() {} } })
      try {
        const invoke = vi.fn<Parameters<typeof createWorkflowActionRoutes>[3]>(async () => ({ complete: { outcome: 'approved' } }))
        const app = createHttpApp({
          version: '1.0.0', readiness: { postgres: () => true, migrations: () => true, criticalPlugins: () => true },
          security: { requests: kernel.requests }, rateLimiter: createRateLimiter(database, { secret: masterKey }),
          routes: createWorkflowActionRoutes(database, kernel, masterKey, invoke),
        })
        const origin = 'https://forms.example.test'
        await pool.query('INSERT INTO core.installation_settings (public_url) VALUES ($1)', [origin])
        const send = vi.fn<Parameters<typeof registerWorkflowActionDelivery>[0]['send']>().mockResolvedValue(undefined)
        const outbox = new Outbox(database, kernel.events.catalog)
        const consumer = registerWorkflowActionDelivery({ consumers: kernel.events.consumers, masterKey, send, publicUrl: origin,
          render: await createFormEmailRenderer() })
        const processor = new EventProcessor(outbox, kernel.events.consumers)
        const request = (bearer: boolean, token: string, method: 'GET' | 'POST', body?: object, refresh = false, source = origin) => {
          const path = bearer ? '/workflow-action' : '/actions/' + token
          const headers = new Headers(bearer ? { authorization: 'Bearer ' + token } : undefined)
          if (method === 'POST') {
            headers.set('origin', source)
            headers.set('content-type', 'application/json')
          }
          return app.fetch(new Request(origin + '/api/public/v1' + path + (refresh ? '/refresh' : ''), {
            method, headers, body: body === undefined ? null : JSON.stringify(body),
          }))
        }
        const results = []
        for (const organization of organizations) {
          const { tenantId, formId, bearer, recipient, title, amount } = organization
          const fixture = await prepareApprovalForm(pool, masterKey, tenantId, formId)
          const { taskId, runId, token: locator } = await fixture(1, '1 hour', { amount, recipient, title })
          const original = await outbox.transaction({ tenantId, actor: { kind: 'system' }, now: new Date(), requestId: taskId },
            tx => tx.emit('core.workflow.action_email_requested', {}, { subject: { type: 'workflow_task', id: taskId } }))
          const deliver = async (event: typeof original) => {
            const index = send.mock.calls.length
            expect(await processor.consume(consumer.id, event)).toBe('consumed')
            expect(send).toHaveBeenCalledTimes(index + 1)
            const message = send.mock.calls[index]?.[1]
            expect(message).toMatchObject({ to: recipient, template: 'workflow-approval' })
            const authorization = message?.content?.text.match(/\/a\/review\?d=approved#([A-Za-z0-9_-]{43}\.[A-Za-z0-9_-]{43})/u)?.[1]
              ?? expect.unreachable('Expected the emailed approval authorization')
            expect(authorization.split('.')[0]).toBe(locator)
            return authorization
          }
          const expired = await deliver(original)
          await pool.query(`UPDATE core.workflow_tasks SET action_authorization_expires_at = clock_timestamp() - interval '1 second'
            WHERE tenant_id = $1 AND id = $2`, [tenantId, taskId])
          expect((await request(bearer, expired, 'GET')).status).toBe(404)
          const refreshed = await request(bearer, locator, 'POST', {}, true)
          expect(refreshed.status).toBe(204)
          expect(await refreshed.text()).toBe('')
          const pending = await pool.query(`SELECT payload FROM core.outbox WHERE tenant_id = $1
            AND type = 'core.workflow.action_email_requested' AND id <> $2`, [tenantId, original.id])
          expect(pending).toHaveLength(1)
          const token = await deliver(eventEnvelopeSchema.parse(pending[0]?.payload))
          expect((await request(bearer, expired, 'GET')).status).toBe(404)
          const loaded = await request(bearer, token, 'GET')
          expect(loaded.status).toBe(200)
          const content: unknown = await loaded.json()
          expect(content).toMatchObject({ title: { en: title }, summary: [{ label: { en: 'Amount' }, value: amount }] })
          const { csrf } = v.object({ csrf: v.string() }).parse(content)
          results.push({ bearer, token, csrf, tenantId, taskId, runId })
        }
        const [first, second] = results
        if (!first || !second) throw new Error('Expected both organization fixtures')
        const status = ({ tenantId, taskId }: typeof first) =>
          pool.query('SELECT status, decision FROM core.workflow_tasks WHERE tenant_id = $1 AND id = $2', [tenantId, taskId])
        const decide = ({ bearer, token }: typeof first, csrf: string, source = origin) =>
          request(bearer, token, 'POST', { csrf, decision: 'approved' }, false, source)
        for (const [own, other] of [[first, second], [second, first]] as const) {
          expect((await decide(own, other.csrf)).status).toBe(403)
          expect((await decide(own, own.csrf, 'https://outside.example.test')).status).toBe(403)
          expect(await status(own)).toEqual([{ status: 'open', decision: null }])
        }
        expect(invoke).not.toHaveBeenCalled()
        for (const [index, own] of results.entries()) {
          expect((await decide(own, own.csrf)).status).toBe(204)
          expect((await decide(own, own.csrf)).status).toBe(404)
          expect((await request(own.bearer, own.token, 'GET')).status).toBe(404)
          expect(await status(own)).toEqual([{ status: 'completed', decision: 'approved' }])
          expect(await pool.query('SELECT input_key FROM core.workflow_run_inputs WHERE tenant_id = $1 AND run_id = $2', [own.tenantId, own.runId]))
            .toEqual([{ input_key: 'task:tok_1' }])
          expect(invoke).toHaveBeenCalledTimes(index + 1)
          if (own === first) {
            expect(await status(second)).toEqual([{ status: 'open', decision: null }])
            expect((await request(second.bearer, second.token, 'GET')).status).toBe(200)
          }
        }
      } finally { await kernel.stop() }
    })
  },
)

import { createHash, createHmac, hkdfSync } from 'node:crypto'
import { v } from '@oxog/vld'
import { createRateLimiter, createWrongformKernel, digestOpaqueToken, emptySchema, EventProcessor, newId, Outbox, runCoreMigrations } from '@wrongform/kernel'
import type { TenantContentRouter } from '@wrongform/kernel'
import { createFormEmailRenderer, createHttpApp, createWorkflowTrackingRecoveryRoute, createWorkflowTrackingRoute,
  registerWorkflowRespondentStatus, registerWorkflowTrackingRecovery } from '@wrongform/server'
import { expect, test, vi } from 'vitest'
import { seedRealtimeForm } from './draft-realtime-test-fixture.js'
import { identityDatabase } from './identity-test-fixture.js'
import { withTestDatabase } from './test-database.js'
import { protectVerifiedResponseEmail } from './verified-response-test-fixture.js'

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')('sends an assigned status notification only for the current authorized response',
  { timeout: 25_000 }, async () => {
    await withTestDatabase(async ({ pool: source }) => withTestDatabase(async ({ pool: target }) => {
      await Promise.all([runCoreMigrations(source), runCoreMigrations(target)])
      const masterKey = Buffer.alloc(32, 140)
      const { database: primary, tenantId, formId } = await seedRealtimeForm(source, masterKey)
      const [original] = await source.query('SELECT workspace_id FROM core.forms WHERE tenant_id = $1 AND id = $2', [tenantId, formId])
      const workspace = v.string().parse(original?.workspace_id)
      await source.query("UPDATE core.tenants SET db_target = 'dedicated:status-fixture', name = 'Canonical brand' WHERE id = $1", [tenantId])
      await source.query("INSERT INTO core.installation_settings (public_url) VALUES ('https://forms.example.test')")
      await target.query("INSERT INTO core.plans (id,name,limits) VALUES ('realtime-test','Assigned','{}')")
      await target.query("INSERT INTO core.tenants (id,slug,name,plan_id,status) VALUES ($1,'assigned','Retained brand','realtime-test','active')", [tenantId])
      await target.query("INSERT INTO core.workspaces (id,tenant_id,name) VALUES ($1,$2,'Assigned')", [workspace, tenantId])
      const schema = emptySchema('tr')
      const [version, id, workflow, runId] = [newId('fv'), newId('sub'), newId('wfl'), newId('wfr')]
      await target.query(`INSERT INTO core.forms (id,tenant_id,workspace_id,slug,title,status,draft_schema,created_by,current_version_id)
        VALUES ($1,$2,$3,'assigned-form','Assigned form','published',$4,'fixture',$5)`, [formId, tenantId, workspace, schema, version])
      await target.query(`INSERT INTO core.form_versions (id,tenant_id,form_id,version,schema,schema_hash,plugin_lock,draft_rev,published_by)
        VALUES ($1,$2,$3,1,$4,'fixture','{}',0,'fixture')`, [version, tenantId, formId, schema])
      await target.query(`INSERT INTO core.submissions (id,tenant_id,form_id,form_version_id,number,values,meta,status)
        VALUES ($1,$2,$3,$4,1,'{}','{}','in_review')`, [id, tenantId, formId, version])
      const database = identityDatabase(target, ['migrations'])
      const address = 'verified@example.test'
      const contactKeys = await protectVerifiedResponseEmail(database, masterKey, { tenantId, formId, versionId: version, submissionId: id, address }, primary)
      const [response] = await target.query('SELECT session_id FROM core.submissions WHERE tenant_id = $1 AND id = $2', [tenantId, id])
      const sessionId = v.string().parse(response?.session_id)
      const trackingKey = Buffer.from(hkdfSync('sha256', masterKey, 'wrongform', 'wrongform.submission-tracking.v1', 32))
      const token = createHmac('sha256', trackingKey).update(JSON.stringify([tenantId, sessionId, id])).digest('base64url')
      await target.query('UPDATE core.submissions SET tracking_token_hash = $3 WHERE tenant_id = $1 AND id = $2', [tenantId, id, digestOpaqueToken(token)])
      await target.query("INSERT INTO core.workflows (id,tenant_id,form_id,name,draft) VALUES ($1,$2,$3,'Assigned tracker','{}')", [workflow, tenantId, formId])
      const definition = { settings: { tracking: { enabled: true, notifyStatus: true, showSteps: 'none' } } }
      await target.query(`INSERT INTO core.workflow_versions (tenant_id,workflow_id,version,definition,published_by)
        VALUES ($1,$2,1,$3,'fixture')`, [tenantId, workflow, definition])
      await target.query("UPDATE core.workflows SET status = 'published', current_version = 1 WHERE tenant_id = $1 AND id = $2", [tenantId, workflow])
      await target.query(`INSERT INTO core.workflow_runs (id, tenant_id, workflow_id, workflow_version, submission_id, trigger_key, status, state)
        VALUES ($1,$2,$3,1,$4,$1,'waiting','{}')`, [runId, tenantId, workflow, id])
      const [current] = await target.query('SELECT revision::text AS revision FROM core.submissions WHERE tenant_id = $1 AND id = $2', [tenantId, id])
      const revision = v.string().parse(current?.revision)
      const kernel = await createWrongformKernel({ directory: process.cwd(), database: primary, plugins: [], hookLogger: { warn() {}, error() {} } })
      try {
        const outbox = new Outbox(database, kernel.events.catalog)
        const send = vi.fn<Parameters<typeof registerWorkflowRespondentStatus>[0]['send']>().mockResolvedValue(undefined)
        const mail = { consumers: kernel.events.consumers, masterKey, contactKeys, send,
          publicUrl: 'https://fallback.example.test', render: await createFormEmailRenderer() }
        const consumer = registerWorkflowRespondentStatus(mail)
        const recovery = registerWorkflowTrackingRecovery(mail)
        const processor = new EventProcessor(outbox, kernel.events.consumers, undefined, primary)
        const notify = (revision: string) => outbox.transaction({ tenantId, actor: { kind: 'system' }, now: new Date(), requestId: 'assigned-status' },
          tx => tx.emit('core.workflow.respondent_status_requested', { runId, status: 'in_review', revision }, { subject: { type: 'submission', id } }))
        const stale = await notify(String(BigInt(revision) + 1n))
        expect(await processor.consume(consumer.id, stale)).toBe('consumed')
        await source.query('UPDATE core.workspaces SET archived_at = now() WHERE tenant_id = $1 AND id = $2', [tenantId, workspace])
        expect(await processor.consume(consumer.id, await notify(revision))).toBe('consumed')
        expect(send).not.toHaveBeenCalled()
        await source.query('UPDATE core.workspaces SET archived_at = NULL WHERE tenant_id = $1 AND id = $2', [tenantId, workspace])
        const live = await notify(revision)
        expect(await processor.consume(consumer.id, live)).toBe('consumed')
        expect(await processor.consume(consumer.id, live)).toBe('duplicate')
        expect(send).toHaveBeenCalledTimes(1)
        const message = send.mock.calls[0]?.[1]
        expect(message).toMatchObject({ to: address, template: 'workflow-respondent-status', data: {} })
        expect(message?.content?.html).toContain('Canonical brand')
        expect(message?.content?.text).toContain('https://forms.example.test/s/status#' + token)
        const route = createHash('sha256').update('wrongform.response.tracking-route.v1:' + token).digest('hex')
        expect(await source.query('SELECT route_digest FROM core.response_tracking_locations WHERE tenant_id = $1', [tenantId])).toEqual([{ route_digest: route }])
        expect(await target.query('SELECT route_digest FROM core.response_tracking_locations WHERE tenant_id = $1', [tenantId])).toEqual([])
        const content: Pick<TenantContentRouter, 'read' | 'write'> = {
          read: (id, _, run) => database.withTenant(id, run, { snapshot: true }),
          write: (id, _, run) => database.withTenant(id, run),
        }
        const app = createHttpApp({ version: '1.0.0', readiness: { postgres: () => true, migrations: () => true, criticalPlugins: () => true },
          security: { requests: kernel.requests }, rateLimiter: createRateLimiter(primary, { secret: masterKey }),
          routes: [createWorkflowTrackingRoute(primary, masterKey, content, 'header'),
            createWorkflowTrackingRecoveryRoute({ database: primary, kernel, masterKey, contactKeys, content, transport: 'header' }),
            createWorkflowTrackingRecoveryRoute({ database: primary, kernel, masterKey, contactKeys, content })] })
        const api = 'https://forms.example.test/api/public/v1/response-status'
        const bearer = (value: string) => ({ Authorization: 'Bearer ' + value })
        const proof = message?.content?.text.match(/\/s\/status#([A-Za-z0-9_-]{43}\.[0-9]{1,15}\.[A-Za-z0-9_-]{43})/u)?.[1]
          ?? expect.unreachable('Expected the email tracking proof')
        expect((await app.fetch(new Request(api, { headers: bearer(token) }))).status).toBe(404)
        const loaded = await app.fetch(new Request(api, { headers: bearer(proof) }))
        expect(loaded.status).toBe(200)
        expect(await loaded.json()).toMatchObject({ number: 1 })
        const refresh = () => app.fetch(new Request(api + '/refresh', {
          method: 'POST', headers: { 'Content-Type': 'application/json', ...bearer(token) }, body: '{}',
        }))
        const refreshLegacy = () => app.fetch(new Request('https://forms.example.test/api/public/v1/tracking/' + token + '/refresh', {
          method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}',
        }))
        await source.query('UPDATE core.workspaces SET archived_at = now() WHERE tenant_id = $1 AND id = $2', [tenantId, workspace])
        expect((await refresh()).status).toBe(204)
        expect((await refreshLegacy()).status).toBe(204)
        const events = () => target.query("SELECT payload FROM core.outbox WHERE tenant_id = $1 AND type = 'core.workflow.tracking_email_requested'", [tenantId])
        expect(await events()).toEqual([])
        await source.query('UPDATE core.workspaces SET archived_at = NULL WHERE tenant_id = $1 AND id = $2', [tenantId, workspace])
        expect((await refresh()).status).toBe(204)
        const [requested] = await events()
        expect(await processor.consume(recovery.id, requested?.payload)).toBe('consumed')
        expect(send).toHaveBeenCalledTimes(2)
        expect(send.mock.calls[1]?.[1]).toMatchObject({ to: address, template: 'workflow-tracking', data: {} })
        expect((await refreshLegacy()).status).toBe(204)
        expect(await events()).toHaveLength(2)
      } finally { await kernel.stop() }
    }))
  })

import { v } from '@oxog/vld'
import { createRateLimiter, createWrongformKernel, digestOpaqueToken, emptySchema, eventEnvelopeSchema,
  EventProcessor, newId, runCoreMigrations } from '@wrongform/kernel'
import {
  createCustomDomainRouter, createFormEmailRenderer, createHttpApp, createSubmissionTrackingToken,
  createTrackingAuthorization, createWorkflowTrackingRecoveryRoute, createWorkflowTrackingRoute, registerWorkflowTrackingRecovery,
} from '@wrongform/server'
import { expect, test, vi } from 'vitest'
import { identityDatabase } from './identity-test-fixture.js'
import { withTestDatabase } from './test-database.js'
import { protectVerifiedResponseEmail } from './verified-response-test-fixture.js'

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')(
  'isolates response status and recovery on two organization domains', { timeout: 30_000 }, async () => {
    await withTestDatabase(async ({ pool }) => {
      await runCoreMigrations(pool)
      const masterKey = Buffer.alloc(32, 141)
      const database = identityDatabase(pool, ['migrations', 'outbox', 'tenancy'])
      const authorization = createTrackingAuthorization(masterKey)
      const locatorFor = createSubmissionTrackingToken(masterKey)
      const origin = 'https://forms.example.test'
      await pool.query("INSERT INTO core.plans (id, name, limits) VALUES ('tracking','Tracking','{}')")
      await pool.query('INSERT INTO core.installation_settings (public_url) VALUES ($1)', [origin])

      async function seed(slug: string, number: number, transport: 'header' | 'path') {
        const [tenantId, workspaceId, formId, versionId, workflowId, responseId] =
          [newId('tnt'), newId('ws'), newId('frm'), newId('fv'), newId('wfl'), newId('sub')]
        const hostname = slug + '.example.test'
        const address = slug + '@example.test'
        const publicStep = slug + ' review'
        await pool.query("INSERT INTO core.tenants (id,slug,name,plan_id,status) VALUES ($1,$2,$2,'tracking','active')", [tenantId, slug])
        await pool.query('INSERT INTO core.tenant_domains (id,tenant_id,hostname,verification_token_hash,verified_at) VALUES ($1,$2,$3,$4,now())',
          [newId('dom'), tenantId, hostname, '0'.repeat(64)])
        await pool.query("INSERT INTO core.workspaces (id,tenant_id,name) VALUES ($1,$2,'Tracking')", [workspaceId, tenantId])
        const schema = emptySchema('tr')
        await pool.query(`INSERT INTO core.forms (id,tenant_id,workspace_id,slug,title,status,draft_schema,created_by,current_version_id)
          VALUES ($1,$2,$3,'tracking','Response tracker','published',$4,'fixture',$5)`, [formId, tenantId, workspaceId, schema, versionId])
        await pool.query(`INSERT INTO core.form_versions (id,tenant_id,form_id,version,schema,schema_hash,plugin_lock,draft_rev,published_by)
          VALUES ($1,$2,$3,1,$4,'fixture','{}',0,'fixture')`, [versionId, tenantId, formId, schema])
        await pool.query(`INSERT INTO core.submissions (id,tenant_id,form_id,form_version_id,number,values,meta,status)
          VALUES ($1,$2,$3,$4,$5,$6,'{}','in_review')`, [responseId, tenantId, formId, versionId, number, { message: 'private ' + slug }])
        const contactKeys = await protectVerifiedResponseEmail(database, masterKey, { tenantId, formId, versionId, submissionId: responseId, address })
        const [response] = await pool.query('SELECT session_id FROM core.submissions WHERE tenant_id = $1 AND id = $2', [tenantId, responseId])
        const locator = locatorFor(tenantId, v.string().parse(response?.session_id), responseId)
        await pool.query('UPDATE core.submissions SET tracking_token_hash = $3 WHERE tenant_id = $1 AND id = $2',
          [tenantId, responseId, digestOpaqueToken(locator)])
        const definition = { settings: { tracking: { enabled: true, notifyStatus: true, showSteps: 'public' } },
          steps: { st_review: { name: { tr: publicStep }, public: true }, st_internal: { name: { tr: 'Internal ' + slug }, public: false } } }
        await pool.query("INSERT INTO core.workflows (id,tenant_id,form_id,name,draft) VALUES ($1,$2,$3,'Tracker',$4)",
          [workflowId, tenantId, formId, definition])
        await pool.query("INSERT INTO core.workflow_versions (tenant_id,workflow_id,version,definition,published_by) VALUES ($1,$2,1,$3,'fixture')",
          [tenantId, workflowId, definition])
        await pool.query("UPDATE core.workflows SET status = 'published', current_version = 1 WHERE tenant_id = $1 AND id = $2", [tenantId, workflowId])
        const state = { tokens: [], history: [{ stepId: 'st_review', at: '2026-01-01T10:00:00.000Z' },
          { stepId: 'st_internal', at: '2026-01-01T11:00:00.000Z' }] }
        await pool.query(`INSERT INTO core.workflow_runs (id,tenant_id,workflow_id,workflow_version,submission_id,trigger_key,status,state)
          VALUES ($1,$2,$3,1,$4,$4,'waiting',$5)`, [newId('wfr'), tenantId, workflowId, responseId, state])
        return { tenantId, workspaceId, responseId, origin: 'https://' + hostname, address, number, locator, publicStep, transport, contactKeys }
      }

      const first = await seed('first', 17, 'path')
      const second = await seed('second', 42, 'header')
      const kernel = await createWrongformKernel({ directory: process.cwd(), database, plugins: [], hookLogger: { warn() {}, error() {} } })
      try {
        const contactKeys = first.contactKeys
        const send = vi.fn<Parameters<typeof registerWorkflowTrackingRecovery>[0]['send']>().mockResolvedValue(undefined)
        const recovery = registerWorkflowTrackingRecovery({ consumers: kernel.events.consumers, masterKey, contactKeys, send,
          publicUrl: origin, render: await createFormEmailRenderer() })
        const processor = new EventProcessor(kernel.events.outbox ?? expect.unreachable('Expected a transactional outbox'), kernel.events.consumers)
        const app = createHttpApp({
          version: '1.0.0', readiness: { postgres: () => true, migrations: () => true, criticalPlugins: () => true },
          security: { requests: kernel.requests, customDomains: createCustomDomainRouter(database, new URL(origin)) },
          rateLimiter: createRateLimiter(database, { secret: masterKey }),
          routes: (['path', 'header'] as const).flatMap(transport => [
            createWorkflowTrackingRoute(database, masterKey, undefined, transport),
            createWorkflowTrackingRecoveryRoute({ database, kernel, masterKey, contactKeys, transport }),
          ]),
        })
        const request = (organization: typeof first, token: string, host: string, refresh = false) => {
          const bearer = organization.transport === 'header'
          const path = bearer ? '/response-status' : '/tracking/' + token
          const headers = new Headers(bearer ? { Authorization: 'Bearer ' + token } : undefined)
          if (refresh) headers.set('Content-Type', 'application/json')
          return app.fetch(new Request(host + '/api/public/v1' + path + (refresh ? '/refresh' : ''), {
            method: refresh ? 'POST' : 'GET', headers, body: refresh ? '{}' : null,
          }))
        }
        const queued = (tenantId: string) => pool.query("SELECT payload FROM core.outbox WHERE tenant_id = $1 AND type = 'core.workflow.tracking_email_requested'",
          [tenantId])
        async function expectStatus(organization: typeof first, proof: string, host = organization.origin) {
          const result = await request(organization, proof, host)
          expect(result.status).toBe(200)
          expect(result.headers.get('cache-control')).toBe('no-store')
          expect(result.headers.get('referrer-policy')).toBe('no-referrer')
          const content: unknown = await result.json()
          expect(content).toEqual({ number: organization.number, submittedAt: expect.any(String), status: { tr: 'İncelemede' },
            steps: [{ name: { tr: organization.publicStep }, at: '2026-01-01T10:00:00.000Z', status: 'completed' }] })
        }
        for (const [own, other] of [[first, second], [second, first]] as const) {
          const receipt = authorization.receipt(own.locator)
          await expectStatus(own, receipt, origin)
          await expectStatus(own, receipt)
          expect((await request(own, receipt, other.origin)).status).toBe(404)
          expect((await request(own, own.locator, own.origin)).status).toBe(404)
          const expired = authorization.email(own.locator, new Date(Date.now() - 11 * 60_000))
          expect((await request(own, expired, own.origin)).status).toBe(404)
          for (const [credential, host] of [[own.locator, other.origin], [expired, origin]] as const) {
            const denied = await request(own, credential, host, true)
            expect(denied.status).toBe(204)
            expect(await denied.text()).toBe('')
          }
          expect(await queued(own.tenantId)).toEqual([])
          const accepted = await request(own, own.locator, own.origin, true)
          expect(accepted.status).toBe(204)
          expect(await accepted.text()).toBe('')
          const pending = await queued(own.tenantId)
          expect(pending).toHaveLength(1)
          const event = eventEnvelopeSchema.parse(pending[0]?.payload)
          expect(event).toMatchObject({ tenantId: own.tenantId, subject: { type: 'submission', id: own.responseId }, data: {} })
          const index = send.mock.calls.length
          expect(await processor.consume(recovery.id, event)).toBe('consumed')
          expect(await processor.consume(recovery.id, event)).toBe('duplicate')
          expect(send).toHaveBeenCalledTimes(index + 1)
          const [scope, message] = send.mock.calls[index] ?? expect.unreachable('Expected a renewed tracking email')
          expect(scope.tenantId).toBe(own.tenantId)
          expect(message).toMatchObject({ to: own.address, template: 'workflow-tracking', data: {} })
          expect(message.content?.text).toContain(origin + '/s/status#' + own.locator + '.')
          const proof = message.content?.text.match(/\/s\/status#([A-Za-z0-9_-]{43}\.[0-9]{1,15}\.[A-Za-z0-9_-]{43})/u)?.[1]
            ?? expect.unreachable('Expected an expiring tracking proof')
          await expectStatus(own, proof)
          expect((await request(own, proof, other.origin)).status).toBe(404)
        }
        await pool.query('UPDATE core.workspaces SET archived_at = now() WHERE tenant_id = $1 AND id = $2', [first.tenantId, first.workspaceId])
        expect((await request(first, authorization.receipt(first.locator), first.origin)).status).toBe(404)
        expect((await request(first, first.locator, first.origin, true)).status).toBe(204)
        expect(await queued(first.tenantId)).toHaveLength(1)
        await expectStatus(second, authorization.receipt(second.locator))
      } finally { await kernel.stop() }
    })
  },
)

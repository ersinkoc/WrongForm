import { createHash } from 'node:crypto'
import { v } from '@oxog/vld'
import { createIdentitySessions, createRateLimiter, createWrongformKernel, emptySchema, newId, runCoreMigrations, systemRolePermissions } from '@wrongform/kernel'
import type { AiChatRequest, AiChunk } from '@wrongform/kernel'
import { createAskAggregateRoute, createHttpApp, createSessionAuthenticator, createSubmissionAnalysisPreviewRoute,
  createSubmissionExtractionInsightRoute, createSubmissionInsightsRoute, sessionCookies } from '@wrongform/server'
import { expect, test, vi } from 'vitest'
import { identityDatabase } from './identity-test-fixture.js'
import { withTestDatabase } from './test-database.js'

const roles = ['owner', 'admin', 'editor', 'reviewer', 'viewer'] as const
const plugin = 'fixture-analysis-fields'
const planName = 'Invoice'
const sha256 = 'a'.repeat(64)
const previewSummary = 'An invoice is needed.'
const question = { question: 'How many responses are in each status?' }
const aggregatePlan = { mode: 'breakdown', query: { groupBy: [{ field: 'status' }], metrics: [{ op: 'count', as: 'total' }] },
  chart: 'bar', title: 'Responses by status' }
const aggregateAnswer = { answer: 'The report omits small groups.' }

function responseTag(id: string) {
  return `"${createHash('sha256').update(JSON.stringify(['submission', id, '1'])).digest('hex')}"`
}

function analysisRequests(fixture: { formId: string; submissionId: string; fileId: string }) {
  const base = `/submissions/${fixture.submissionId}/ai`
  const query = new URLSearchParams({ name: planName, fileId: fixture.fileId })
  const headers = { 'If-Match': responseTag(fixture.submissionId) }
  return {
    ask: { path: `/forms/${fixture.formId}/ai/ask`, method: 'POST', body: question },
    preview: { path: base + '/preview', method: 'POST', body: { kind: 'summary' }, headers },
    text: { path: base + '/insights', headers },
    document: { path: base + '/extraction?' + query, headers },
  }
}

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')('verifies aggregate queries and current response AI results for every default role', async () => {
  await withTestDatabase(async ({ pool }) => {
    await runCoreMigrations(pool)
    const database = identityDatabase(pool)
    const masterKey = Buffer.alloc(32, 191)
    const kernel = await createWrongformKernel({ directory: process.cwd(), database, plugins: [], hookLogger: { warn() {}, error() {} } })
    try {
      await pool.query("INSERT INTO core.plans (id,name,limits) VALUES ('response-ai-roles','Response AI roles','{}')")
      await pool.query(`INSERT INTO core.plugin_installations (plugin_id,version,trust,manifest,status)
        VALUES ($1,'1.0.0','core','{}','installed')`, [plugin])
      const field = { kind: 'field', version: 1, propsSchema: v.strictObject({}) }
      const fields = [{ ...field, name: 'text', exprType: 'string' }, { ...field, name: 'number', exprType: 'number' },
        { ...field, name: 'file', exprType: 'file' }]
      for (const contribution of fields) kernel.registries.fields.registerForReload(plugin, contribution)
      const chat = vi.fn(async function* (scope: { tenantId: string; prompt?: { id: string } }, input: AiChatRequest): AsyncIterable<AiChunk> {
        const response = input.feature === 'submission.summarize' ? { summary: previewSummary }
          : scope.prompt?.id === 'data.ask.plan' ? aggregatePlan : aggregateAnswer
        yield { type: 'text', delta: JSON.stringify(response) }
        yield { type: 'done' }
      })
      const active = { ...kernel, isCurrentPlugin: (id: string, digest: string | null) =>
        (id === plugin && digest === null) || kernel.isCurrentPlugin?.(id, digest) === true }
      const { resolvePermissions } = kernel.authorization ?? expect.unreachable('Expected PostgreSQL authorization')
      const sessions = createIdentitySessions(database, { masterKey })
      const app = createHttpApp({
        version: '1.0.0', readiness: { postgres: () => true, migrations: () => true, criticalPlugins: () => true },
        security: { requests: kernel.requests, authenticate: createSessionAuthenticator({ sessions, resolvePermissions }) },
        rateLimiter: createRateLimiter(database, { secret: masterKey }),
        routes: [createAskAggregateRoute(active, { chat }), createSubmissionAnalysisPreviewRoute(active, { chat }),
          createSubmissionInsightsRoute(active), createSubmissionExtractionInsightRoute(active)],
      })

      async function seedOrganization(slug: string, count: number) {
        const tenantId = newId('tnt')
        const workspaceId = newId('ws')
        const formId = newId('frm')
        const versionId = newId('fv')
        const submissionId = newId('sub')
        const fileId = newId('fil')
        const story = newId('nd')
        const invoice = newId('nd')
        const total = newId('nd')
        const base = emptySchema('en')
        const fieldNode = (id: string, key: string, type: string) => ({
          id, kind: 'field', key, type: plugin + '/' + type, typeVersion: 1, props: {}, layout: { span: 12 },
        })
        const schema = { ...base, pages: base.pages.map(page => ({ ...page, children: [story, invoice, total] })),
          nodes: { [story]: fieldNode(story, 'story', 'text'), [invoice]: fieldNode(invoice, 'invoice', 'file'),
            [total]: fieldNode(total, 'total', 'number') },
          settings: { ...base.settings, ai: { summarize: { sources: ['story'], maxWords: 8, autoRun: true },
            extract: [{ name: planName, sourceFileKey: 'invoice', targets: [{ key: 'total' }], autoRun: true, autoApply: false }] } } }
        const file = { fileId, name: 'invoice.pdf', mime: 'application/pdf', size: 128 }
        const values = { story: `Invoice request from ${slug}`, invoice: file }
        const text = { kind: 'summary', data: { summary: `Stored ${slug} summary.` } }
        const document = { kind: 'extract', data: { name: planName, values: { total: count * 10 } } }
        await pool.query(`INSERT INTO core.tenants (id,slug,name,plan_id,status)
          VALUES ($1,$2,$2,'response-ai-roles','active')`, [tenantId, slug])
        await pool.query('INSERT INTO core.workspaces (id,tenant_id,name) VALUES ($1,$2,$3)', [workspaceId, tenantId, slug])
        await pool.query(`INSERT INTO core.forms (id,tenant_id,workspace_id,slug,title,status,draft_schema,created_by)
          VALUES ($1,$2,$3,'invoice',$4,'published',$5,'fixture')`, [formId, tenantId, workspaceId, slug, schema])
        await pool.query(`INSERT INTO core.form_versions (id,tenant_id,form_id,version,schema,schema_hash,plugin_lock,draft_rev,published_by)
          VALUES ($1,$2,$3,1,$4,'fixture',$5,0,'fixture')`, [versionId, tenantId, formId, schema, { [plugin]: '1.0.0' }])
        await pool.query('UPDATE core.forms SET current_version_id = $3 WHERE tenant_id = $1 AND id = $2', [tenantId, formId, versionId])
        await pool.query('INSERT INTO core.tenant_plugins (tenant_id,plugin_id,enabled) VALUES ($1,$2,true)', [tenantId, plugin])
        await pool.query(`INSERT INTO core.submissions (id,tenant_id,form_id,form_version_id,number,status,"values",meta)
          SELECT seeded.id,$2,$3,$4,seeded.ordinal,CASE WHEN seeded.ordinal <= $5 THEN 'new' ELSE 'closed' END,
            CASE WHEN seeded.ordinal = 1 THEN $6::jsonb ELSE '{}'::jsonb END,'{}'
          FROM unnest($1::text[]) WITH ORDINALITY AS seeded(id,ordinal)`,
        [[submissionId, ...Array.from({ length: count }, () => newId('sub'))], tenantId, formId, versionId, count, values])
        await pool.query(`INSERT INTO core.files (id,tenant_id,adapter,storage_key,name,mime,size,sha256,status,owner_type,owner_id)
          VALUES ($1,$2,'local',$3,$4,$5,$6,$7,'clean','submission',$8)`,
        [fileId, tenantId, `t/${tenantId}/2026/12/${fileId}`, file.name, file.mime, file.size, sha256, submissionId])
        await pool.query(`INSERT INTO core.submission_insights (id,tenant_id,submission_id,kind,data,model,job_id,
          response_revision,content_revision,source_file_id,source_sha256)
          VALUES ($1,$2,$3,'summary',$4,'fixture',$5,1,1,NULL,NULL),($6,$2,$3,'extract',$7,'fixture',$8,1,1,$9,$10)`,
        [newId('job'), tenantId, submissionId, text.data, newId('job'), newId('job'), document.data, newId('job'), fileId, sha256])
        const users = []
        for (const role of roles) {
          const userId = newId('usr')
          const roleId = newId('rol')
          await pool.query('INSERT INTO core.users (id,name,email) VALUES ($1,$2,$3)', [userId, role, `${role}@${slug}.example.test`])
          await pool.query('INSERT INTO core.roles (id,tenant_id,key,name,permissions,is_system) VALUES ($1,$2,$3,$3,$4,true)',
            [roleId, tenantId, role, systemRolePermissions[role]])
          await pool.query("INSERT INTO core.memberships (id,tenant_id,user_id,role_id,status) VALUES ($1,$2,$3,$4,'active')",
            [newId('mem'), tenantId, userId, roleId])
          const session = await sessions.issue(userId, { mfaSatisfied: false })
          await sessions.switchTenant(session, tenantId)
          const cookie = sessionCookies(session).map(value => value.split(';', 1)[0]).join('; ')
          const request = async ({ path, method = 'GET', body, headers }: {
            path: string; method?: string; body?: object; headers?: Record<string, string>
          }, status: number) => {
            const response = await app.fetch(new Request('https://wrongform.test/api/v1' + path, { method,
              headers: { cookie, 'X-WF-CSRF': session.csrfToken, ...(body && { 'Content-Type': 'application/json' }), ...headers },
              ...(body && { body: JSON.stringify(body) }),
            }))
            const failure = response.status === status ? '' : await response.text()
            expect(response.status, `${role} ${method} ${path} ${failure}`).toBe(status)
            return response
          }
          users.push({ role, request })
        }
        return { tenantId, formId, submissionId, fileId, values, text, document, count, users }
      }

      const north = await seedOrganization('north-responses', 3)
      const south = await seedOrganization('south-responses', 4)
      for (const [current, foreign] of [[north, south], [south, north]] as const) {
        const local = analysisRequests(current)
        const outside = analysisRequests(foreign)
        for (const { role, request } of current.users) {
          const allowed = role === 'owner' || role === 'admin' || role === 'editor'
          const status = allowed ? 200 : 403
          const before = chat.mock.calls.length
          const aggregate = await request(local.ask, status)
          const preview = await request(local.preview, status)
          const text = await request(local.text, status)
          const document = await request(local.document, status)
          if (allowed) {
            for (const response of [aggregate, preview, text, document]) expect(response.headers.get('cache-control')).toBe('no-store')
            expect(await aggregate.json()).toMatchObject({ answer: aggregateAnswer.answer, suppressed: true, rows: [{ status: 'New', total: current.count }] })
            expect(await preview.json()).toEqual({ kind: 'summary', data: { summary: previewSummary } })
            expect(await text.json()).toEqual([current.text])
            expect(await document.json()).toEqual(current.document)
            await request(analysisRequests({ ...current, fileId: foreign.fileId }).document, 404)
            const stale = { 'If-Match': responseTag(foreign.submissionId) }
            for (const entry of [local.preview, local.text, local.document]) await request({ ...entry, headers: stale }, 409)
          }
          for (const entry of Object.values(outside)) await request(entry, allowed ? 404 : 403)
          const calls = chat.mock.calls.slice(before)
          expect(calls.map(([scope, input]) => [scope.tenantId, scope.prompt?.id, input.feature])).toEqual(allowed ? [
            [current.tenantId, 'data.ask.plan', 'data.ask'], [current.tenantId, 'data.ask.answer', 'data.ask'],
            [current.tenantId, 'submission.summarize', 'submission.summarize'],
          ] : [])
          if (allowed) {
            expect(JSON.stringify(calls.slice(0, 2))).not.toContain(current.values.story)
            expect(calls[2]?.[1].responseData).toEqual({ values: { story: current.values.story }, sensitive: [] })
          }
        }
        expect(await pool.query('SELECT revision::int, "values" FROM core.submissions WHERE tenant_id = $1 AND id = $2',
          [current.tenantId, current.submissionId])).toEqual([{ revision: 1, values: current.values }])
        expect(await pool.query('SELECT kind,data FROM core.submission_insights WHERE tenant_id = $1 ORDER BY kind', [current.tenantId]))
          .toEqual([current.document, current.text])
      }
    } finally { await kernel.stop() }
  })
})

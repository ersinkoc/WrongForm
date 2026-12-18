import { fileURLToPath } from 'node:url'
import { v } from '@oxog/vld'
import { askAggregateResponseSchema } from '@wrongform/builder-core/query'
import { createIdentitySessions, createRateLimiter, createWrongformKernel, dashboardAskConfigSchema, dashboardSchema, emptySchema, newId, parsePluginManifest,
  runMigrations, SecretKeyRing } from '@wrongform/kernel'
import type { AiChatRequest, AiChunk, DatabasePool, TenantContentRouter } from '@wrongform/kernel'
import { createAskAggregateRoute, createDashboardRoutes, createHttpApp, createSessionAuthenticator, createTenantAi, sessionCookies } from '@wrongform/server'
import { expect, test, vi } from 'vitest'
import { seedRealtimeForm } from './draft-realtime-test-fixture.js'
import { identityDatabase } from './identity-test-fixture.js'
import { withTestDatabase } from './test-database.js'

const plan = { mode: 'breakdown', query: { groupBy: [{ field: 'status' }], metrics: [{ op: 'count', as: 'total' }] },
  chart: 'bar', title: 'Responses by status' }
const answer = { answer: 'Three responses are new. Small groups were omitted.' }
const provider = 'fixture-ai'
const canary = 'private-ask-canary@example.test'
const origin = 'https://forms.example.test'
const question = 'How many responses are in each status?'
const analytics = { id: 'analytics', version: '0.1.0', dependsOn: {} }
const migrations = { plugins: [{ manifest: analytics, packageDirectory: fileURLToPath(new URL('../../../plugins/analytics', import.meta.url)) }] }

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1').each(['shared', 'assigned'] as const)(
  'authorizes and runs both aggregate model stages through the tenant gateway (%s)', { timeout: 25_000 }, async mode => {
    await withTestDatabase(async ({ pool: authority }) => {
      if (mode === 'shared') await exerciseAsk(authority, authority)
      else await withTestDatabase(async ({ pool }) => exerciseAsk(pool, authority))
    })
  })

async function exerciseAsk(pool: DatabasePool, authority: DatabasePool) {
  await runMigrations(authority, migrations)
  const masterKey = Buffer.alloc(32, 63)
  const { database, tenantId, roleId, formId, cookie, csrfToken } = await seedRealtimeForm(authority, masterKey)
  let content: Pick<TenantContentRouter, 'read' | 'write'> | undefined
  const assign = (value: string) => authority.query('UPDATE core.tenants SET db_target = $2 WHERE id = $1', [tenantId, value])
  if (pool !== authority) {
    await runMigrations(pool, migrations)
    const [original] = await authority.query('SELECT workspace_id FROM core.forms WHERE tenant_id = $1 AND id = $2', [tenantId, formId])
    const workspaceId = v.string().parse(original?.workspace_id)
    await assign('dedicated:ask-fixture')
    await pool.query("INSERT INTO core.plans (id,name,limits) VALUES ('realtime-test','Assigned','{}')")
    await pool.query("INSERT INTO core.tenants (id,slug,name,plan_id,status) VALUES ($1,'assigned','Assigned','realtime-test','active')", [tenantId])
    await pool.query("INSERT INTO core.workspaces (id,tenant_id,name) VALUES ($1,$2,'Assigned')", [workspaceId, tenantId])
    await pool.query(`INSERT INTO core.forms (id,tenant_id,workspace_id,slug,title,status,draft_schema,created_by)
      VALUES ($1,$2,$3,'assigned-form','Assigned form','draft',$4,'fixture')`, [formId, tenantId, workspaceId, emptySchema('en')])
    const target = identityDatabase(pool)
    content = {
      async read(id, primary, run) {
        const [tenant] = await primary.query('SELECT db_target FROM core.tenants WHERE id = $1', [id])
        return tenant?.db_target === 'shared' ? run(primary) : target.withTenant(id, run, { snapshot: true })
      },
      async write(id, _primary, run) { return target.withTenant(id, run) },
    }
  }

  const schema = emptySchema('en')
  const versionId = newId('fv')
  const newerVersion = newId('fv')
  const publications = (sql: DatabasePool) => sql.query(`
    INSERT INTO core.form_versions (id,tenant_id,form_id,version,schema,schema_hash,plugin_lock,draft_rev,published_by)
    VALUES ($1,$3,$4,1,$5::jsonb,'current','{}',0,'fixture'),($2,$3,$4,2,$5::jsonb,'newer','{}',0,'fixture')
  `, [versionId, newerVersion, tenantId, formId, schema])
  const publish = (id: string, sql = pool) => sql.query("UPDATE core.forms SET current_version_id = $1, status = 'published' WHERE tenant_id = $2 AND id = $3",
    [id, tenantId, formId])
  await publications(pool)
  await publish(versionId)
  if (content) {
    await publications(authority)
    await publish(versionId, authority)
  }
  await pool.query(`
    INSERT INTO core.submissions (id,tenant_id,form_id,form_version_id,number,status,"values",meta,respondent_email,created_at)
    SELECT row.id,$2,$3,$4,row.ordinal,CASE WHEN row.ordinal <= 3 THEN 'new' ELSE 'closed' END,
      jsonb_build_object('private', $5::text), '{}', $5, '2026-02-28T23:59:59.9995Z'::timestamptz
    FROM unnest($1::text[]) WITH ORDINALITY AS row(id, ordinal)
  `, [Array.from({ length: 5 }, () => newId('sub')), tenantId, formId, versionId, canary])
  const setPermissions = (permissions: string[]) =>
    authority.query('UPDATE core.roles SET permissions = $3 WHERE tenant_id = $1 AND id = $2', [tenantId, roleId, permissions])
  const configured = ['ai:use', 'submissions:read', 'analytics:read', 'analytics:manage']
  await setPermissions(configured)
  await authority.query("UPDATE core.plans SET limits = '{\"aiTokensPerMonth\":200000}' WHERE id = 'realtime-test'")
  await authority.query("UPDATE core.tenants SET settings = $2::jsonb WHERE id = $1", [tenantId, {
    ai: { provider: provider + '/chat', model: 'fixture' }, aiPrivacy: { requireLocalForSubmissionData: true },
  }])
  await authority.query("INSERT INTO core.plugin_installations (plugin_id, version, status, trust, manifest) VALUES ($1,'1.0.0','installed','core','{}')", [provider])
  await authority.query('INSERT INTO core.tenant_plugins (tenant_id, plugin_id, enabled) VALUES ($1,$2,true)', [tenantId, provider])
  await authority.query(`INSERT INTO core.plugin_installations (plugin_id,version,trust,manifest,status,candidate_digest)
    VALUES ('analytics','0.1.0','core','{}','installed','pinned-question-fixture')`)
  await authority.query("INSERT INTO core.tenant_plugins (tenant_id,plugin_id,enabled) VALUES ($1,'analytics',true)", [tenantId])

  const kernel = await createWrongformKernel({ directory: process.cwd(), database, plugins: [], hookLogger: { warn() {}, error() {} } })
  try {
    kernel.configurations.register(parsePluginManifest({
      id: provider, version: '1.0.0', engine: '*', trust: 'core', author: 'WrongForm', license: 'MIT',
      displayName: { en: 'Fixture AI' }, description: { en: 'Provider fixture' }, entries: {}, integrity: {},
      configScope: 'tenant', config: { type: 'object' },
    }), v.strictObject({}))
    let local = false
    let produce: object[] = [plan, answer]
    let duringCall: (() => Promise<unknown>) | undefined
    const chat = vi.fn<(configuration: object, request: AiChatRequest) => AsyncIterable<AiChunk>>(async function* () {
      await duringCall?.()
      const reply = produce.shift() ?? expect.unreachable('Expected a recorded reply')
      yield { type: 'text', delta: JSON.stringify(reply) }
      yield { type: 'usage', inputTokens: 10, outputTokens: 4 }
      yield { type: 'done' }
    })
    kernel.registries.aiProviders.registerForReload(provider, {
      name: 'chat', configSchema: v.strictObject({}), async listModels() { return [{ id: 'fixture', jsonSchema: true, local }] }, chat,
    })
    kernel.registries.dashboardWidgets.registerForReload('analytics', {
      name: 'ask', label: { en: 'Pinned question' }, icon: 'chart', defaultSize: { w: 8, h: 5 }, configSchema: dashboardAskConfigSchema,
      async query(config) { return config },
    })
    const sessions = createIdentitySessions(database, { masterKey })
    const pinKeys = new SecretKeyRing(1, [{ version: 1, key: masterKey }])
    const reviewer = newId('usr')
    await authority.query("INSERT INTO core.users (id,name,email) VALUES ($1,'Dashboard reviewer','ask-reviewer@example.test')", [reviewer])
    await authority.query("INSERT INTO core.memberships (id,tenant_id,user_id,role_id,status) VALUES ($1,$2,$3,$4,'active')", [newId('mem'), tenantId, reviewer, roleId])
    const reviewerSession = await sessions.issue(reviewer, { mfaSatisfied: false })
    await sessions.switchTenant(reviewerSession, tenantId)
    const reviewerCookie = sessionCookies(reviewerSession).map(item => item.split(';', 1)[0]).join('; ')
    const { resolvePermissions } = kernel.authorization ?? expect.unreachable('Expected authorization')
    const replicaSelected = vi.fn()
    const dashboardKernel = { ...kernel, isCurrentPlugin: (id: string, digest: string) => id === 'analytics' && digest === 'pinned-question-fixture' }
    const app = createHttpApp({
      version: '1.0.0', readiness: { postgres: () => true, migrations: () => true, criticalPlugins: () => true },
      security: { requests: kernel.requests, publicUrl: origin, authenticate: createSessionAuthenticator({ sessions, resolvePermissions }) },
      routes: [createAskAggregateRoute(dashboardKernel, createTenantAi({ database, kernel, rateLimiter: createRateLimiter(database, { secret: masterKey }) }), {
        async withTenantReplica(tenant, run, options) {
          replicaSelected(tenant, options?.requireCurrent, Boolean(options?.primary))
          return { value: await database.withTenant(tenant, run, { snapshot: true }) }
        },
      }, content, pinKeys),
      ...createDashboardRoutes(dashboardKernel, content, pinKeys)],
    })
    const path = `${origin}/api/v1/forms/${formId}/ai/ask`
    const ask = (input = question) => app.fetch(new Request(path, {
      method: 'POST', headers: { Cookie: cookie, origin, 'X-WF-CSRF': csrfToken, 'Content-Type': 'application/json' },
      body: JSON.stringify({ question: input }),
    }))

    await setPermissions(['ai:use'])
    expect((await ask()).status).toBe(403)
    expect(chat).not.toHaveBeenCalled()
    await setPermissions(['submissions:read'])
    expect((await ask()).status).toBe(403)
    expect(chat).not.toHaveBeenCalled()
    await setPermissions(configured)
    expect((await ask('   ')).status).toBe(422)
    expect((await ask()).status).toBe(422)
    expect(chat).not.toHaveBeenCalled()
    expect(replicaSelected).not.toHaveBeenCalled()
    local = true
    const success = await ask()
    expect(success.status).toBe(200)
    expect(success.headers.get('cache-control')).toBe('no-store')
    const successfulAnswer = askAggregateResponseSchema.parse(await success.json())
    expect(successfulAnswer).toMatchObject({
      title: plan.title, chart: 'bar', answer: answer.answer, suppressed: true, rows: [{ status: 'New', total: 3 }],
      columns: [{ key: 'status', role: 'dimension' }, { key: 'total', role: 'metric' }],
    })
    expect(chat).toHaveBeenCalledTimes(2)
    expect(replicaSelected.mock.calls).toEqual(content ? [] : [[tenantId, true, true]])
    const [planning, explaining] = chat.mock.calls.map(([, request]) => request)
    expect(planning).toMatchObject({ feature: 'data.ask', responseFormat: { type: 'json_schema' } })
    expect(explaining).toMatchObject({ feature: 'data.ask', responseFormat: { type: 'json_schema' } })
    expect(planning?.messages.at(-1)?.content).toContain('"status"')
    expect(planning?.messages.at(-1)?.content).toContain('"grouping":"calendar"')
    expect(planning?.messages.at(-1)?.content).toContain('"grouping":"category"')
    expect(planning?.messages.at(-1)?.content).not.toContain('private-ask-canary')
    const outputSchema = JSON.stringify(planning?.responseFormat)
    expect(outputSchema).toContain('"createdAt"')
    expect(outputSchema).toContain('"calendar"')
    expect(outputSchema).toContain('"aggregate"')
    expect(outputSchema).not.toMatch(/respondentEmail|values\.private|private-ask-canary/)
    expect(JSON.stringify(explaining?.messages)).not.toMatch(/Closed|respondentEmail|groupBy|private-ask-canary/)
    expect(JSON.stringify(explaining?.messages)).toContain('New')
    expect(await authority.query("SELECT count(*)::int AS requests FROM core.ai_usage WHERE tenant_id = $1 AND feature = 'data.ask' AND status = 'completed'", [tenantId]))
      .toEqual([{ requests: 2 }])
    expect(await authority.query(`
      SELECT prompt_id, prompt_version FROM core.ai_jobs WHERE tenant_id = $1 AND feature = 'data.ask' ORDER BY prompt_id
    `, [tenantId])).toEqual([
      { prompt_id: 'data.ask.answer', prompt_version: 1 }, { prompt_id: 'data.ask.plan', prompt_version: 7 },
    ])

    const sealed = successfulAnswer.pin ?? expect.unreachable('Expected an authorized pin')
    expect(JSON.stringify(sealed)).not.toContain(question)
    const dashboards = origin + '/api/v1/dashboards'
    const pinDashboard = (pin: typeof sealed, activeCookie = cookie, token = csrfToken) => app.fetch(new Request(dashboards, {
      method: 'POST', headers: { cookie: activeCookie, origin, 'X-WF-CSRF': token, 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'Team metrics', visibility: { kind: 'tenant' },
        layout: [{ widgetId: 'question', x: 0, y: 0, w: 8, h: 5 }],
        widgets: [{ id: 'question', type: 'analytics/ask', config: { formId, pin } }] }),
    }))
    const forged = { ...sealed, ciphertext: (sealed.ciphertext.startsWith('A') ? 'B' : 'A') + sealed.ciphertext.slice(1) }
    expect((await pinDashboard(forged)).status).toBe(422)
    expect((await pinDashboard(sealed, reviewerCookie, reviewerSession.csrfToken)).status).toBe(422)
    const pinned = await pinDashboard(sealed)
    expect(pinned.status, await pinned.clone().text()).toBe(201)
    const saved = await pinned.json()
    expect(JSON.stringify(saved)).not.toMatch(/How many responses|private-ask-canary|Responses by status/)
    const dashboard = dashboards + '/' + dashboardSchema.parse(saved).id
    const getPinned = () => app.fetch(new Request(dashboard + '/widgets/question', { headers: { cookie: reviewerCookie } }))
    const card = await getPinned()
    expect(card.status, await card.clone().text()).toBe(200)
    expect(await card.json()).toMatchObject({ kind: 'ask', title: plan.title, question, suppressed: true, rows: [{ status: 'New', total: 3 }] })
    const changeStatus = (status: string) => pool.query('UPDATE core.submissions SET status = $3 WHERE tenant_id = $1 AND form_id = $2 AND number = 4',
      [tenantId, formId, status])
    await changeStatus('new')
    expect(await (await getPinned()).json()).toMatchObject({ suppressed: true, rows: [{ status: 'New', total: 4 }] })
    await changeStatus('closed')
    await setPermissions(configured.filter(permission => permission !== 'ai:use'))
    expect((await app.fetch(new Request(dashboard, { headers: { cookie: reviewerCookie } }))).status).toBe(200)
    expect((await getPinned()).status).toBe(404)
    await setPermissions(configured)
    await publish(newerVersion)
    expect((await getPinned()).status).toBe(404)
    expect((await pinDashboard(sealed)).status).toBe(422)
    await publish(versionId)
    expect(chat).toHaveBeenCalledTimes(2)

    produce = [{ ...plan, query: { ...plan.query, groupBy: [{ field: 'respondentEmail' }] } }]
    const disallowed = await ask()
    expect(disallowed.status).toBe(422)
    expect(await disallowed.json()).toMatchObject({ code: 'validation.submission_aggregate' })
    expect(chat).toHaveBeenCalledTimes(3)

    produce = [plan, answer]
    duringCall = () => publish(newerVersion)
    const stale = await ask()
    expect(stale.status).toBe(409)
    expect(await stale.json()).toMatchObject({ code: 'conflict.stale' })
    expect(chat).toHaveBeenCalledTimes(4)

    await publish(versionId)
    produce = [plan, answer]
    duringCall = async () => { if (produce.length === 1) await publish(newerVersion) }
    const expiredResult = await ask()
    expect(expiredResult.status).toBe(409)
    expect(await expiredResult.json()).toMatchObject({ code: 'conflict.stale' })
    expect(chat).toHaveBeenCalledTimes(6)

    await publish(versionId)
    duringCall = undefined
    const invalid = { ...plan, query: { invalid: 'do-not-echo-model-output' } }
    produce = [invalid, plan, answer]
    const recovered = await ask()
    expect(recovered.status).toBe(200)
    expect(chat).toHaveBeenCalledTimes(9)
    const corrected = chat.mock.calls[7]?.[1]
    expect(JSON.stringify(corrected?.messages)).toContain('Return a single JSON object')
    expect(JSON.stringify(corrected?.messages)).not.toMatch(/do-not-echo-model-output|private-ask-canary/)

    produce = [invalid, plan, answer]
    duringCall = () => publish(newerVersion)
    expect((await ask()).status).toBe(409)
    expect(chat).toHaveBeenCalledTimes(10)

    await publish(versionId)
    duringCall = undefined
    produce = [invalid, invalid, plan, answer]
    expect((await ask()).status).toBe(500)
    expect(chat).toHaveBeenCalledTimes(12)

    const incompatible = { ...plan, title: 'do-not-echo-incompatible-plan', query: { ...plan.query,
      groupBy: [{ field: 'createdAt' }],
    } }
    chat.mockClear()
    produce = [incompatible, plan, answer]
    const correctedOperand = await ask()
    expect(correctedOperand.status).toBe(200)
    expect(await correctedOperand.json()).toMatchObject({ suppressed: true, rows: [{ status: 'New', total: 3 }] })
    expect(chat).toHaveBeenCalledTimes(3)
    const correction = JSON.stringify(chat.mock.calls[1]?.[1].messages)
    expect(correction).toContain('Use a bucket for dates')
    expect(correction).not.toMatch(/do-not-echo-incompatible-plan|private-ask-canary/)

    chat.mockClear()
    produce = [{ ...incompatible, query: { ...incompatible.query,
      filter: { field: 'createdAt', op: 'eq', value: 'invalid-time' },
      groupBy: [{ field: 'respondentEmail' }],
    } }, plan, answer]
    expect((await ask()).status).toBe(422)
    expect(chat).toHaveBeenCalledTimes(1)

    chat.mockClear()
    produce = [invalid, incompatible, plan, answer]
    expect((await ask()).status).toBe(422)
    expect(chat).toHaveBeenCalledTimes(2)

    const february = { ...plan, mode: 'summary', calendar: { kind: 'month', month: 2, year: 2026 },
      query: { metrics: [{ aggregate: 'count', as: 'total' }] },
    }
    chat.mockClear()
    produce = [february, answer]
    const count = await ask('How many responses were submitted in February 2026?')
    expect(count.status).toBe(200)
    expect(await count.json()).toMatchObject({ rows: [{ total: 5 }], suppressed: false })
    expect(chat).toHaveBeenCalledTimes(2)

    chat.mockClear()
    const duplicate = { ...february, query: { ...february.query, filter: { field: 'createdAt', op: 'isNotEmpty' } } }
    produce = [duplicate, february, answer]
    const correctedPeriod = await ask('How many responses were submitted in February 2026?')
    expect(correctedPeriod.status).toBe(200)
    expect(await correctedPeriod.json()).toMatchObject({ rows: [{ total: 5 }] })
    expect(chat).toHaveBeenCalledTimes(3)
    if (content) {
      chat.mockClear()
      produce = [plan, answer]
      duringCall = async () => { if (produce.length === 1) await assign('shared') }
      try {
        expect((await ask()).status).toBe(409)
        expect(chat).toHaveBeenCalledTimes(2)
      } finally { await assign('dedicated:ask-fixture') }
    }
  } finally { await kernel.stop() }
}

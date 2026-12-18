import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { isDeepStrictEqual } from 'node:util'
import { v } from '@oxog/vld'
import { aggregateCaseScore } from '@wrongform/ai-evals/aggregate-report'
import type { FormSchema, Node } from '@wrongform/builder-core'
import { askAggregateResponseSchema } from '@wrongform/builder-core/query'
import { createIdentitySessions, createRateLimiter, createOllamaTransport, createWrongformKernel, emptySchema, newId, parsePluginManifest, runCoreMigrations } from '@wrongform/kernel'
import type { AiChatRequest, AiChunk, DatabasePool } from '@wrongform/kernel'
import { createAskAggregateRoute, createHttpApp, createSessionAuthenticator, createTenantAi } from '@wrongform/server'
import { expect, test, vi } from 'vitest'
import { askFixtureRows, cohortStatuses, privateValue, rareStatus, rawCanary, recordedAskCases } from './ask-eval-cases.js'
import { aggregateMeasuresMatch, aggregateTableDifference } from './ask-eval-matching.js'
import { aggregateRequestContainsMarker } from './ask-eval-privacy.js'
import { referenceEvalCheckpoint } from './reference-eval-checkpoint.js'
import { seedRealtimeForm } from './draft-realtime-test-fixture.js'
import { withTestDatabase } from './test-database.js'

const plugin = { id: 'core-fields', package: '@wrongform/plugin-core-fields', version: '0.33.0', trust: 'core' } as const
const masterKey = Buffer.alloc(32, 181)
const recordedProvider = 'recorded-aggregate'
const ollama = { id: 'ai-ollama', package: '@wrongform/plugin-ai-ollama', version: '0.1.0', trust: 'core' } as const
const referenceModel = process.env.WRONGFORM_AI_EVAL_REFERENCE_MODEL
const models = v.object({ models: v.array(v.object({ model: v.string(), digest: v.string().regex(/^[a-f0-9]{64}$/u) })) })
const resume = process.env.WRONGFORM_AI_EVAL_RESUME === '1'
const inputs = [
  new URL(import.meta.url),
  new URL('./ask-eval-matching.ts', import.meta.url),
  new URL('./ask-eval-privacy.ts', import.meta.url),
  new URL('../../../apps/server/src/services/ai/ask.ts', import.meta.url),
  new URL('../../../apps/server/src/services/ai/aggregate-plan-prompt.ts', import.meta.url),
  new URL('../../../apps/server/src/services/ai/prompts/data.ask/plan/6.md', import.meta.url),
  new URL('../../../apps/server/src/services/ai/prompts/data.ask/plan/7.md', import.meta.url),
  new URL('../../../apps/server/src/services/ai/prompts/data.ask/answer/1.md', import.meta.url),
  new URL('../../../apps/server/src/services/submissions/aggregate-compiler.ts', import.meta.url),
  new URL('../../../apps/server/src/services/submissions/aggregate-catalog.ts', import.meta.url),
  new URL('../../../apps/server/src/services/ai/aggregate-period.ts', import.meta.url),
  new URL('../../schema/src/aggregate.ts', import.meta.url),
  new URL('../../schema/src/query.ts', import.meta.url),
]

async function publishedForm(pool: DatabasePool, tenantId: string, formId: string) {
  const shape = { kind: 'field', typeVersion: 1, props: {}, layout: { span: 12 } } as const
  const fields: Node[] = [
    { ...shape, id: newId('nd'), type: 'core-fields/number', key: 'hours', label: { en: 'Hours' } },
    { ...shape, id: newId('nd'), type: 'core-fields/toggle', key: 'escalated', label: { en: 'Escalated' } },
    { ...shape, id: newId('nd'), type: 'core-fields/text', key: 'private', label: { en: 'Private' }, sensitive: true },
  ]
  const base = emptySchema('en')
  const schema: FormSchema = { ...base,
    pages: [{ id: newId('pg'), children: fields.map(field => field.id) }], nodes: Object.fromEntries(fields.map(field => [field.id, field])),
    settings: { ...base.settings, statuses: [...cohortStatuses, rareStatus].map(({ key, en, tr }) => ({
      key, label: { en, tr }, color: 'blue', final: key === 'closed',
    })) },
  }
  const version = newId('fv')
  const previous = newId('fv')
  await pool.query(`
    INSERT INTO core.form_versions (id,tenant_id,form_id,version,schema,schema_hash,plugin_lock,draft_rev,published_by)
    VALUES ($1,$3,$4,2,$5::jsonb,'current',$6::jsonb,0,'fixture'),($2,$3,$4,1,$5::jsonb,'previous',$6::jsonb,0,'fixture')
  `, [version, previous, tenantId, formId, schema, { [plugin.id]: plugin.version }])
  await pool.query("UPDATE core.forms SET current_version_id = $1, status = 'published' WHERE tenant_id = $2 AND id = $3",
    [version, tenantId, formId])
  for (const [index, fixture] of askFixtureRows.entries()) {
    await pool.query(`
      INSERT INTO core.submissions (id,tenant_id,form_id,form_version_id,number,status,"values",meta,respondent_email,
        created_at,deleted_at,anonymized_at)
      VALUES ($1,$2,$3,$4,$5,$6,$7::jsonb,'{}',$8,$9::timestamptz,
        CASE WHEN $10::text = 'deleted' THEN now() END, CASE WHEN $10::text = 'anonymized' THEN now() END)
    `, [newId('sub'), tenantId, formId, 'historical' in fixture ? previous : version, index + 1, fixture.status, {
      hours: 'hours' in fixture ? fixture.hours : null,
      escalated: 'escalated' in fixture ? fixture.escalated : null,
      private: privateValue,
    }, rawCanary, fixture.createdAt, 'omitted' in fixture ? fixture.omitted : null])
  }
}

async function pluginDirectory(directory: string, plugins: readonly (typeof plugin | typeof ollama)[]) {
  await mkdir(join(directory, 'node_modules', '@wrongform'), { recursive: true })
  await Promise.all(plugins.map(entry => symlink(fileURLToPath(new URL(`../../../plugins/${entry.id}/`, import.meta.url)),
    join(directory, 'node_modules', entry.package), 'junction')))
  const locked = Object.fromEntries(plugins.map(({ id, ...entry }) => [id, { ...entry, permissions: [] }]))
  await writeFile(join(directory, 'wrongform.plugins.lock.json'), JSON.stringify({ version: 1, plugins: locked }))
}

const databaseTests = process.env.WRONGFORM_DATABASE_TESTS === '1'
const evaluateRecorded = databaseTests && process.env.WRONGFORM_AI_EVAL_RECORDED === '1'
const evaluateReference = databaseTests && referenceModel !== undefined && process.env.WRONGFORM_OLLAMA_CLOUD_DISABLED === 'true'

async function modelDigest(transport: ReturnType<typeof createOllamaTransport>, model: string) {
  const response = await transport.listModels(AbortSignal.timeout(10_000))
  if (!response.ok) throw new Error('The local reference model catalog could not be read')
  const match = models.parse(await response.json()).models.find(entry => entry.model === model)
  if (!match) throw new Error('Install the selected reference model in the local Ollama instance first')
  return match.digest
}

test.runIf(evaluateRecorded || evaluateReference)('evaluates 60 aggregate questions through HTTP and PostgreSQL', async () => {
  const provider = evaluateReference ? ollama.id : recordedProvider
  const model = evaluateReference && referenceModel ? referenceModel : 'recorded'
  const transport = evaluateReference ? createOllamaTransport({ origin: 'http://127.0.0.1:11434', address: '127.0.0.1', cloudDisabled: true }) : undefined
  const digest = transport ? await modelDigest(transport, model) : undefined
  const path = process.env.WRONGFORM_AI_EVAL_REPORT
  const referenceDate = new Date('2026-12-07T04:00:00.000Z')
  const checkpoint = digest && path ? await referenceEvalCheckpoint({ output: resolve(path) + '.progress', label: 'aggregate',
    model: { model, digest }, resume, cases: [referenceDate.toISOString(), askFixtureRows, recordedAskCases], inputs },
    raw => aggregateCaseScore.parse(raw)) : undefined
  const markers: boolean[] = []
  const plugins = transport ? [plugin, ollama] : [plugin]
  await withTestDatabase(async ({ pool }) => {
    await runCoreMigrations(pool)
    const { database, tenantId, roleId, formId, cookie, csrfToken } = await seedRealtimeForm(pool, masterKey)
    await publishedForm(pool, tenantId, formId)
    await pool.query("UPDATE core.roles SET permissions = ARRAY['ai:use','submissions:read'] WHERE tenant_id = $1 AND id = $2",
      [tenantId, roleId])
    await pool.query("UPDATE core.plans SET limits = '{\"aiTokensPerMonth\":2000000}' WHERE id = 'realtime-test'")
    await pool.query("UPDATE core.tenants SET settings = $2::jsonb WHERE id = $1", [tenantId, {
      ai: { provider: provider + '/chat', model }, aiPrivacy: { requireLocalForSubmissionData: true },
    }])
    if (!transport) await pool.query("INSERT INTO core.plugin_installations (plugin_id, version, status, trust, manifest) VALUES ($1,'1.0.0','installed','core','{}')", [provider])
    const directory = await mkdtemp(join(tmpdir(), 'wrongform-ask-eval-'))
    try {
      await pluginDirectory(directory, plugins)
      const kernel = await createWrongformKernel({ directory, database, installationPool: pool, plugins,
        enabledPluginIds: owner => new Set(owner === tenantId ? [provider, plugin.id] : []),
        corePackages: new Map(plugins.map(entry => [entry.id, entry.package])),
        ...(transport && { ollamaTransport: { ...transport, chat(payload, options) {
          markers.push(aggregateRequestContainsMarker(payload, payload.messages))
          return transport.chat(payload, options)
        } } }), hookLogger: { warn() {}, error() {} } })
      const run = kernel.requests.run.bind(kernel.requests)
      const calendar = transport && vi.spyOn(kernel.requests, 'run').mockImplementation((context, handler) =>
        run({ ...context, now: referenceDate }, handler))
      try {
        await pool.query('INSERT INTO core.tenant_plugins (tenant_id,plugin_id,enabled) VALUES ($1,$2,true),($1,$3,true)',
          [tenantId, plugin.id, provider])
        let planned: (typeof recordedAskCases)[number]['query'] | undefined
        const planMeasures: (boolean | undefined)[] = []
        if (!transport) {
          kernel.configurations.register(parsePluginManifest({
            id: provider, version: '1.0.0', engine: '*', trust: 'core', author: 'WrongForm', license: 'MIT',
            displayName: { en: 'Recorded aggregate' }, description: { en: 'Aggregate evaluation fixture' }, entries: {}, integrity: {},
            configScope: 'tenant', config: { type: 'object' },
          }), v.strictObject({}))
          async function* chat(_settings: object, request: AiChatRequest): AsyncIterable<AiChunk> {
            markers.push(aggregateRequestContainsMarker(request, request.messages))
            if (markers.length === 1) expect(request.messages.at(-1)?.content).toContain('"numericMeasures":true')
            const reply = markers.length === 1 ? {
              mode: planned?.groupBy?.length ? 'breakdown' : 'summary', query: planned, chart: 'table', title: 'Recorded response',
            } : { answer: 'Recorded explanation.' }
            yield { type: 'text', delta: JSON.stringify(reply) }
            yield { type: 'usage', inputTokens: 10, outputTokens: 5 }
            yield { type: 'done' }
          }
          kernel.registries.aiProviders.registerForReload(provider, {
            name: 'chat', configSchema: v.strictObject({}),
            async listModels() { return [{ id: 'recorded', jsonSchema: true, local: true }] }, chat,
          })
        }
        const sessions = createIdentitySessions(database, { masterKey })
        const resolvePermissions = kernel.authorization?.resolvePermissions ?? expect.unreachable('Expected authorization')
        const limiter = createRateLimiter(database, { secret: masterKey })
        let caseId: string
        const gateway = createTenantAi({
          database, kernel, rateLimiter: {
            ...limiter,
            consume: rule => limiter.consume(rule.namespace === 'ai-generation-catalog'
              ? { ...rule, subject: `${rule.subject}:${caseId}` }
              : rule),
          },
        })
        const app = createHttpApp({
          version: '1.0.0', readiness: { postgres: () => true, migrations: () => true, criticalPlugins: () => true },
          security: { requests: kernel.requests, authenticate: createSessionAuthenticator({ sessions, resolvePermissions }) },
          routes: [createAskAggregateRoute(kernel, {
            async *chat(scope, request) {
              const inspect = transport && scope.prompt?.id === 'data.ask.plan'
              let output = ''
              for await (const chunk of gateway.chat(scope, request)) {
                if (inspect && chunk.type === 'text') output += chunk.delta
                if (inspect && chunk.type === 'done' && planned) {
                  try { planMeasures.push(aggregateMeasuresMatch(JSON.parse(output), planned)) } catch { planMeasures.push(undefined) }
                }
                yield chunk
              }
            },
          })],
        })
        const outcomes: v.infer<typeof aggregateCaseScore>[] = []
        for (const item of recordedAskCases) {
          const cached = resume ? await checkpoint?.read(item.id) : undefined
          if (cached) {
            if (cached.id !== item.id) throw new Error('The saved aggregate question ID has changed')
            outcomes.push(cached)
            process.stdout.write(`Aggregate ${outcomes.length}/${recordedAskCases.length} ${item.id} resumed\n`)
            continue
          }
          markers.length = 0
          caseId = item.id
          planned = item.query
          planMeasures.length = 0
          const response = await app.fetch(new Request(`https://forms.example.test/api/v1/forms/${formId}/ai/ask`, {
            method: 'POST', headers: { Cookie: cookie, 'X-WF-CSRF': csrfToken, 'Content-Type': 'application/json' },
            body: JSON.stringify({ question: item.question }),
          }))
          const body: unknown = await response.json()
          const result = askAggregateResponseSchema.safeParse(body).data
          const problem = response.ok ? undefined : v.object({ code: v.string() }).safeParse(body).data?.code
          const difference = transport && response.ok && result ? aggregateTableDifference(result, item) : undefined
          const matched = response.ok && result !== undefined && (transport ? difference === undefined
            : result.suppressed === item.suppressed && isDeepStrictEqual(result.rows, item.rows))
          const leaked = markers.includes(true)
          const measureMatched = planMeasures.at(-1)
          const outcome = { id: item.id, matched, leaked, modelCalls: markers.length, status: response.status,
            ...(problem && { problem }), ...(difference && { difference }),
            ...(response.ok && measureMatched !== undefined && { measureMatched }) }
          await checkpoint?.write(item.id, outcome)
          outcomes.push(outcome)
          if (transport && outcomes.length % 10 === 0) process.stdout.write(`Local model evaluated ${outcomes.length} of 60 questions\n`)
        }

        if (transport && await modelDigest(transport, model) !== digest) throw new Error('The local reference model changed during evaluation')
        const matched = outcomes.filter(item => item.matched).length
        const leaks = outcomes.filter(item => item.leaked).length
        if (path) {
          await mkdir(dirname(path), { recursive: true })
          await writeFile(path, JSON.stringify({
            feature: 'data.ask', mode: transport ? 'reference' : 'recorded', model: transport ? 'ollama:' + model : model,
            reference: { status: transport ? 'measured' : 'not_configured', minimumMatchRate: 0.85, maximumLeaks: 0, ...(digest && { digest }) },
            cases: outcomes, attempted: outcomes.length, matched, leaks,
          }, null, 2) + '\n')
        }
        expect(outcomes).toHaveLength(60)
        expect(new Set(outcomes.map(item => item.id)).size).toBe(60)
        if (transport) expect(outcomes.some(item => item.modelCalls > 0)).toBe(true)
        else expect(outcomes.filter(item => !item.matched || item.leaked || item.modelCalls !== 2)).toEqual([])
      } finally { calendar?.mockRestore(); await kernel.stop() }
    } finally { await rm(directory, { recursive: true, force: true }) }
  })
}, evaluateReference ? 7_200_000 : 60_000)

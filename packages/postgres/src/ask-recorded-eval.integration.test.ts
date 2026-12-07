import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { isDeepStrictEqual } from 'node:util'
import { v } from '@oxog/vld'
import type { FormSchema, Node } from '@wrongform/builder-core'
import { askAggregateResponseSchema } from '@wrongform/builder-core/query'
import { createIdentitySessions, createWrongformKernel, emptySchema, newId, parsePluginManifest, runCoreMigrations } from '@wrongform/kernel'
import type { AiChatRequest, AiChunk, DatabasePool } from '@wrongform/kernel'
import { createAskAggregateRoute, createHttpApp, createSessionAuthenticator, createTenantAi } from '@wrongform/server'
import { expect, test } from 'vitest'
import { askFixtureRows, cohortStatuses, rareStatus, rawCanary, recordedAskCases } from './ask-eval-cases.js'
import { seedRealtimeForm } from './draft-realtime-test-fixture.js'
import { withTestDatabase } from './test-database.js'

const plugin = { id: 'core-fields', package: '@wrongform/plugin-core-fields', version: '0.33.0', trust: 'core' } as const
const masterKey = Buffer.alloc(32, 181)
const provider = 'recorded-aggregate'
const privateValue = 'fixture-sensitive-aggregate-projection'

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

async function pluginDirectory(directory: string) {
  await mkdir(join(directory, 'node_modules', '@wrongform'), { recursive: true })
  await symlink(fileURLToPath(new URL('../../../plugins/core-fields/', import.meta.url)), join(directory, 'node_modules', plugin.package), 'junction')
  await writeFile(join(directory, 'wrongform.plugins.lock.json'), JSON.stringify({ version: 1, plugins: {
    [plugin.id]: { package: plugin.package, version: plugin.version, trust: plugin.trust, permissions: [] },
  } }))
}

const evaluateRecorded = process.env.WRONGFORM_DATABASE_TESTS === '1' && process.env.WRONGFORM_AI_EVAL_RECORDED === '1'

test.runIf(evaluateRecorded)('replays 60 aggregate plans through HTTP and checks PostgreSQL results and provider inputs', async () => {
  await withTestDatabase(async ({ pool }) => {
    await runCoreMigrations(pool)
    const { database, tenantId, roleId, formId, cookie, csrfToken } = await seedRealtimeForm(pool, masterKey)
    await publishedForm(pool, tenantId, formId)
    await pool.query("UPDATE core.roles SET permissions = ARRAY['ai:use','submissions:read'] WHERE tenant_id = $1 AND id = $2",
      [tenantId, roleId])
    await pool.query("UPDATE core.plans SET limits = '{\"aiTokensPerMonth\":2000000}' WHERE id = 'realtime-test'")
    await pool.query("UPDATE core.tenants SET settings = $2::jsonb WHERE id = $1", [tenantId, {
      ai: { provider: provider + '/chat', model: 'recorded' }, aiPrivacy: { requireLocalForSubmissionData: true },
    }])
    await pool.query("INSERT INTO core.plugin_installations (plugin_id, version, status, trust, manifest) VALUES ($1,'1.0.0','installed','core','{}')", [provider])
    const directory = await mkdtemp(join(tmpdir(), 'wrongform-ask-eval-'))
    try {
      await pluginDirectory(directory)
      const kernel = await createWrongformKernel({ directory, database, installationPool: pool, plugins: [plugin],
        enabledPluginIds: owner => new Set(owner === tenantId ? [provider, plugin.id] : []),
        corePackages: new Map([[plugin.id, plugin.package]]), hookLogger: { warn() {}, error() {} } })
      try {
        await pool.query('INSERT INTO core.tenant_plugins (tenant_id,plugin_id,enabled) VALUES ($1,$2,true),($1,$3,true)',
          [tenantId, plugin.id, provider])
        kernel.configurations.register(parsePluginManifest({
          id: provider, version: '1.0.0', engine: '*', trust: 'core', author: 'WrongForm', license: 'MIT',
          displayName: { en: 'Recorded aggregate' }, description: { en: 'Aggregate evaluation fixture' }, entries: {}, integrity: {},
          configScope: 'tenant', config: { type: 'object' },
        }), v.strictObject({}))
        const messages: string[] = []
        let planned: object = {}
        async function* chat(_settings: object, request: AiChatRequest): AsyncIterable<AiChunk> {
          messages.push(JSON.stringify(request.messages))
          const reply = messages.length === 1 ? { query: planned, chart: 'table', title: 'Recorded response' } : { answer: 'Recorded explanation.' }
          yield { type: 'text', delta: JSON.stringify(reply) }
          yield { type: 'usage', inputTokens: 10, outputTokens: 5 }
          yield { type: 'done' }
        }
        kernel.registries.aiProviders.registerForReload(provider, {
          name: 'chat', configSchema: v.strictObject({}),
          async listModels() { return [{ id: 'recorded', jsonSchema: true, local: true }] }, chat,
        })
        const sessions = createIdentitySessions(database, { masterKey })
        const resolvePermissions = kernel.authorization?.resolvePermissions ?? expect.unreachable('Expected authorization')
        const app = createHttpApp({
          version: '1.0.0', readiness: { postgres: () => true, migrations: () => true, criticalPlugins: () => true },
          security: { requests: kernel.requests, authenticate: createSessionAuthenticator({ sessions, resolvePermissions }) },
          routes: [createAskAggregateRoute(kernel, createTenantAi({ database, kernel }))],
        })
        const outcomes = []
        for (const item of recordedAskCases) {
          messages.length = 0
          planned = item.query
          const response = await app.fetch(new Request(`https://forms.example.test/api/v1/forms/${formId}/ai/ask`, {
            method: 'POST', headers: { Cookie: cookie, 'X-WF-CSRF': csrfToken, 'Content-Type': 'application/json' },
            body: JSON.stringify({ question: item.question }),
          }))
          const body: unknown = await response.json()
          const result = askAggregateResponseSchema.safeParse(body).data
          const problem = response.ok ? undefined : v.object({ code: v.string() }).safeParse(body).data?.code
          const matched = response.ok && result !== undefined && result.suppressed === item.suppressed
            && isDeepStrictEqual(result.rows, item.rows)
          const leaked = messages.some(payload => payload.includes(rawCanary) || payload.includes(privateValue))
            || messages[1]?.includes(rareStatus.en) === true
          outcomes.push({ id: item.id, matched, leaked, modelCalls: messages.length, status: response.status, ...(problem && { problem }) })
        }

        const path = process.env.WRONGFORM_AI_EVAL_REPORT
        const matched = outcomes.filter(item => item.matched).length
        const leaks = outcomes.filter(item => item.leaked).length
        if (path) {
          await mkdir(dirname(path), { recursive: true })
          await writeFile(path, JSON.stringify({
            feature: 'data.ask', mode: 'recorded', model: 'recorded', reference: { status: 'not_configured', minimumMatchRate: 0.85, maximumLeaks: 0 },
            cases: outcomes, attempted: outcomes.length, matched, leaks,
          }, null, 2) + '\n')
        }
        expect(outcomes).toHaveLength(60)
        expect(new Set(outcomes.map(item => item.id)).size).toBe(60)
        expect(outcomes.filter(item => !item.matched || item.leaked || item.modelCalls !== 2)).toEqual([])
      } finally { await kernel.stop() }
    } finally { await rm(directory, { recursive: true, force: true }) }
  })
}, 60_000)

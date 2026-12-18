import { v } from '@oxog/vld'
import { createWrongformKernel, createRateLimiter, newId, parsePluginManifest, runCoreMigrations, SecretKeyRing, SecretStore } from '@wrongform/kernel'
import type { AiChatRequest } from '@wrongform/kernel'
import { createAiQuota, createTenantAi, estimateAiTokens } from '@wrongform/server'
import { expect, test, vi } from 'vitest'
import { identityDatabase } from './identity-test-fixture.js'
import { withTestDatabase } from './test-database.js'

const request: AiChatRequest = { feature: 'builder.generate', messages: [{ role: 'user', content: 'Synthetic form data' }], stream: true, maxOutputTokens: 20 }
const target = { provider: 'fixture-ai/chat', model: 'fixture-model' }

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')('bounds concurrent AI attempts across providers, including BYOK, without retaining abandoned slots', async () => {
  await withTestDatabase(async ({ pool }) => {
    await runCoreMigrations(pool)
    const tenantId = newId('tnt')
    const other = newId('tnt')
    await pool.query(`INSERT INTO core.plans (id, name, limits) VALUES ('ai-slots','AI slots','{"byokUnlimited":true}')`)
    await pool.query(`INSERT INTO core.tenants (id,name,slug,status,plan_id) VALUES
      ($1,'AI slots','ai-slots','active','ai-slots'),($2,'Other AI slots','ai-other-slots','active','ai-slots')`, [tenantId, other])
    const database = identityDatabase(pool)
    const quotas = [createAiQuota(database), createAiQuota(database)] as const
    const begin = (index: number, id = tenantId) => quotas[index % 2 === 0 ? 0 : 1].reserve({ tenantId: id, requestId: `slot-${index}` },
      { ...target, provider: index % 2 === 0 ? target.provider : 'fixture-other/chat', usesTenantKey: true }, request)
    const outcomes = await Promise.allSettled(Array.from({ length: 6 }, (_, index) => begin(index)))
    const opened = outcomes.filter(outcome => outcome.status === 'fulfilled').map(outcome => outcome.value)
    expect(opened).toHaveLength(4)
    expect(outcomes.filter(outcome => outcome.status === 'rejected')).toMatchObject([
      { reason: { code: 'ai.busy' } }, { reason: { code: 'ai.busy' } },
    ])
    expect(await pool.query('SELECT id FROM core.ai_jobs WHERE tenant_id = $1', [tenantId])).toHaveLength(4)
    expect(await pool.query('SELECT id FROM core.ai_usage WHERE tenant_id = $1 AND quota_exempt', [tenantId])).toHaveLength(4)
    expect(await pool.query('SELECT tenant_id FROM core.usage_counters WHERE tenant_id = $1', [tenantId])).toEqual([])

    const independent = await begin(6, other)
    await independent.settle({ status: 'completed', usage: { inputTokens: 1, outputTokens: 1 } })
    await opened[0]?.settle({ status: 'cancelled', usage: undefined })
    const replacement = await begin(7)
    await expect(begin(8)).rejects.toMatchObject({ code: 'ai.busy' })
    await pool.query(`UPDATE core.ai_jobs SET created_at = statement_timestamp() - INTERVAL '11 minutes'
      WHERE tenant_id = $1 AND request_id = 'slot-7'`, [tenantId])
    const recovered = await begin(9)
    await expect(begin(10)).rejects.toMatchObject({ code: 'ai.busy' })
    await Promise.all([...opened.slice(1), replacement, recovered].map(entry => entry.settle({ status: 'cancelled', usage: undefined })))
    expect(await pool.query("SELECT id FROM core.ai_jobs WHERE tenant_id = $1 AND status = 'reserved'", [tenantId])).toEqual([])
    expect(await pool.query('SELECT id FROM core.ai_usage WHERE tenant_id = $1', [tenantId])).toHaveLength(6)
  })
}, 25_000)

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')('reserves and settles tenant AI quota atomically in the original month', async () => {
  await withTestDatabase(async ({ pool }) => {
    await runCoreMigrations(pool)
    const tenantId = newId('tnt')
    const other = newId('tnt')
    const estimate = estimateAiTokens(request)
    const reserved = estimate.inputTokens + estimate.outputTokens
    await pool.query(`INSERT INTO core.plans (id, name, limits) VALUES ('ai-fixture', 'AI fixture', $1::jsonb)`, [{ aiTokensPerMonth: reserved * 2 }])
    await pool.query(`INSERT INTO core.tenants (id, name, slug, status, plan_id)
      VALUES ($1, 'AI team', 'ai-team', 'active', 'ai-fixture'), ($2, 'Other AI team', 'ai-other', 'active', 'ai-fixture')`, [tenantId, other])
    const database = identityDatabase(pool)
    let now = new Date('2026-12-31T23:59:59.000Z')
    const quota = createAiQuota(database, { now: () => now, pricing: () => ({ inputMicrosPerMillion: 1_000_000n, outputMicrosPerMillion: 2_000_000n }) })
    const begin = (tenantId: string) => quota.reserve({ tenantId, requestId: newId('req') }, target, request)
    const outcomes = await Promise.allSettled(Array.from({ length: 3 }, () => begin(tenantId)))
    const opened = outcomes.filter(outcome => outcome.status === 'fulfilled').map(outcome => outcome.value)
    expect(opened).toHaveLength(2)
    expect(outcomes.find(outcome => outcome.status === 'rejected')).toMatchObject({ reason: { code: 'quota.ai_tokens' } })
    const usage = (tenantId: string) => pool.query(`SELECT period, value::text FROM core.usage_counters
      WHERE tenant_id = $1 AND metric = 'ai_tokens' ORDER BY period`, [tenantId])
    expect(await usage(tenantId)).toEqual([{ period: '2026-12', value: String(reserved * 2) }])
    expect(await database.withTenant(other, sql => sql.query('SELECT id FROM core.ai_usage'))).toEqual([])
    expect(await database.withTenant(other, sql => sql.query('SELECT id FROM core.ai_jobs'))).toEqual([])
    expect(await pool.query(`
      SELECT j.status, j.completed_at FROM core.ai_jobs j JOIN core.ai_usage u ON u.tenant_id = j.tenant_id AND u.job_id = j.id
      WHERE j.tenant_id = $1
    `, [tenantId])).toEqual([{ status: 'reserved', completed_at: null }, { status: 'reserved', completed_at: null }])

    now = new Date('2027-01-01T00:00:01.000Z')
    const completed = { status: 'completed', usage: { inputTokens: 4, outputTokens: 2 } } as const
    const first = opened[0] ?? expect.unreachable('Missing quota reservation')
    const second = opened[1] ?? expect.unreachable('Missing quota reservation')
    await Promise.all([first.settle(completed), first.settle(completed), second.settle({ status: 'cancelled', usage: undefined })])
    expect(await usage(tenantId)).toEqual([{ period: '2026-12', value: String(reserved + 6) }])
    expect(await pool.query(`SELECT period, provider, model, input_tokens, output_tokens, cost_micros::text AS cost,
      usage_reported, priced, settled_at FROM core.ai_usage WHERE tenant_id = $1 AND status = 'completed'`, [tenantId])).toEqual([{
      period: '2026-12', ...target, input_tokens: 4, output_tokens: 2, cost: '8', usage_reported: true, priced: true, settled_at: expect.any(Date),
    }])
    expect(await pool.query(`SELECT usage_reported, priced FROM core.ai_usage WHERE tenant_id = $1 AND status = 'cancelled'`, [tenantId]))
      .toEqual([{ usage_reported: false, priced: false }])
    const next = await begin(tenantId)
    await next.settle({ status: 'failed', usage: { inputTokens: 5, outputTokens: 0 } })
    expect(await usage(tenantId)).toEqual([{ period: '2026-12', value: String(reserved + 6) }, { period: '2027-01', value: '5' }])
    const otherRun = await begin(other)
    await otherRun.settle({ status: 'completed', usage: { inputTokens: 3, outputTokens: 0 } })
    expect(await usage(other)).toEqual([{ period: '2027-01', value: '3' }])
    expect(await database.withTenant(other, sql => sql.query('SELECT tenant_id FROM core.ai_usage'))).toEqual([{ tenant_id: other }])

    await pool.query(`UPDATE core.plans SET limits = '{"aiTokensPerMonth":0,"byokUnlimited":true}' WHERE id = 'ai-fixture'`)
    const prepaid = await quota.reserve({ tenantId, requestId: 'exempt-before-plan-change' }, { ...target, usesTenantKey: true }, request)
    await pool.query(`UPDATE core.plans SET limits = '{"aiTokensPerMonth":0}' WHERE id = 'ai-fixture'`)
    await prepaid.settle(completed)
    expect(await usage(tenantId)).toEqual([{ period: '2026-12', value: String(reserved + 6) }, { period: '2027-01', value: '5' }])
    expect(await pool.query(`SELECT uses_tenant_key, quota_exempt, cost_micros::text AS cost FROM core.ai_usage
      WHERE tenant_id = $1 AND request_id = 'exempt-before-plan-change'`, [tenantId]))
      .toEqual([{ uses_tenant_key: true, quota_exempt: true, cost: '8' }])
  })
}, 25_000)

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')('selects tenant AI and prepares its request with the installed provider and encrypted secret', async () => {
  await withTestDatabase(async ({ pool }) => {
    await runCoreMigrations(pool)
    const tenantId = newId('tnt')
    const other = newId('tnt')
    const providerId = 'fixture-ai'
    const config = v.strictObject({ url: v.string().min(1) })
    const runtimeConfig = config.extend({ apiKey: v.string().min(1) })
    const database = identityDatabase(pool)
    const masterKey = Buffer.alloc(32, 54)
    const secretKeys = new SecretKeyRing(1, [{ version: 1, key: masterKey }])
    const keys = new SecretStore(database, secretKeys)
    const storedSettings = { ai: target }
    await pool.query("INSERT INTO core.plans (id, name, limits) VALUES ('ai-settings', 'AI settings', '{\"aiTokensPerMonth\":4096}')")
    await pool.query(`INSERT INTO core.tenants (id, name, slug, status, plan_id, settings)
      VALUES ($1, 'AI team', 'ai-team', 'active', 'ai-settings', $3::jsonb),
             ($2, 'Other AI team', 'ai-other', 'active', 'ai-settings', $3::jsonb)`, [tenantId, other, storedSettings])
    await pool.query(`INSERT INTO core.plugin_installations (plugin_id, version, status, trust, manifest)
      VALUES ($1, '1.0.0', 'installed', 'core', '{}')`, [providerId])
    await pool.query(`INSERT INTO core.tenant_plugins (tenant_id, plugin_id, config, enabled)
      VALUES ($1, $3, '{"url":"https://provider.example.test"}', true), ($2, $3, '{"url":"https://other.example.test"}', false)`,
    [tenantId, other, providerId])
    await keys.put({ tenantId, owner: providerId, name: 'api-key' }, 'synthetic-tenant-key')
    await keys.put({ tenantId: other, owner: providerId, name: 'api-key' }, 'synthetic-other-key')
    const kernel = await createWrongformKernel({ directory: process.cwd(), database, plugins: [], secretKeys, hookLogger: { warn() {}, error() {} } })
    try {
      const manifest = parsePluginManifest({ id: providerId, version: '1.0.0', engine: '*', trust: 'core', author: 'WrongForm',
        license: 'MIT', displayName: { en: 'AI' }, description: { en: 'AI fixture' }, entries: {}, integrity: {},
        configScope: 'tenant', config: { type: 'object' } })
      kernel.configurations.register(manifest, config)
      const received = vi.fn<(configuration: unknown, request: AiChatRequest & { model: string }) => void>()
      kernel.registries.aiProviders.registerForReload(providerId, {
        name: 'chat', configSchema: runtimeConfig, async listModels() { return [] },
        async *chat(configuration, input) {
          received(configuration, input)
          yield { type: 'text', delta: 'Ready' }
          yield { type: 'usage', inputTokens: 3, outputTokens: 2 }
          yield { type: 'done' }
        },
      })
      const before = vi.fn<() => void>()
      kernel.hooks.on({ id: providerId, trust: 'core' }, 'ai.beforeRequest', ({ feature, request: input }, scope) => {
        before()
        expect(feature).toBe('builder.generate')
        expect(scope.tenantId).toBe(tenantId)
        expect(Object.keys(input)).toEqual(['messages'])
        return { request: { messages: [{ role: 'user', content: 'Sanitized text' }] } }
      })
      const gateway = createTenantAi({ database, kernel, rateLimiter: createRateLimiter(database, { secret: masterKey }), pricing: () => ({ inputMicrosPerMillion: 1_000_000n, outputMicrosPerMillion: 2_000_000n }) })
      async function call(id: string, requestId: string = newId('req')) {
        const chunks = []
        for await (const chunk of gateway.chat({ tenantId: id, requestId, prompt: { id: 'builder.generate', version: 1 } }, {
          feature: 'builder.generate', messages: [{ role: 'user', content: 'Fixture prompt' }], stream: true, signal: new AbortController().signal,
        })) chunks.push(chunk)
        return chunks
      }
      await expect(call(other)).rejects.toMatchObject({ code: 'ai.provider_unavailable' })
      await expect(call(tenantId)).resolves.toEqual([
        { type: 'text', delta: 'Ready' }, { type: 'usage', inputTokens: 3, outputTokens: 2 }, { type: 'done' },
      ])
      expect(before).toHaveBeenCalledOnce()
      expect(received).toHaveBeenCalledExactlyOnceWith({ url: 'https://provider.example.test', apiKey: 'synthetic-tenant-key' },
        expect.objectContaining({ model: target.model, maxOutputTokens: 1_024, messages: [{ role: 'user', content: 'Sanitized text' }],
          feature: 'builder.generate', stream: true, signal: expect.any(AbortSignal) }))
      const [receipt] = await pool.query(`SELECT row_to_json(u) AS row FROM core.ai_usage u WHERE u.tenant_id = $1`, [tenantId])
      expect(receipt?.row).toMatchObject({ ...target, status: 'completed', input_tokens: 3, output_tokens: 2, cost_micros: 7,
        uses_tenant_key: true, quota_exempt: false })
      expect(JSON.stringify(receipt)).not.toMatch(/Fixture prompt|Sanitized text|synthetic-tenant-key/u)

      await pool.query(`UPDATE core.plans SET limits = '{"aiTokensPerMonth":0}' WHERE id = 'ai-settings'`)
      await expect(call(tenantId)).rejects.toMatchObject({ code: 'quota.ai_tokens' })
      expect(received).toHaveBeenCalledOnce()
      await pool.query(`UPDATE core.plans SET limits = '{"aiTokensPerMonth":0,"byokUnlimited":true}' WHERE id = 'ai-settings'`)
      await expect(call(tenantId)).resolves.toContainEqual({ type: 'done' })

      const backupId = 'fixture-ai-backup'
      const backup = { provider: backupId + '/chat', model: 'backup' }
      await pool.query(`INSERT INTO core.plugin_installations (plugin_id, version, status, trust, manifest)
        VALUES ($1,'1.0.0','installed','core','{}')`, [backupId])
      await pool.query('INSERT INTO core.tenant_plugins (tenant_id,plugin_id,enabled) VALUES ($1,$2,true)', [tenantId, backupId])
      await pool.query('UPDATE core.tenants SET settings = $2::jsonb WHERE id = $1', [tenantId, { ai: { ...target, fallback: backup } }])
      kernel.configurations.register(parsePluginManifest({ ...manifest, id: backupId }), v.strictObject({}))
      const alternate = vi.fn<(configuration: unknown) => void>()
      kernel.registries.aiProviders.registerForReload(backupId, {
        name: 'chat', configSchema: v.strictObject({ apiKey: v.string().exactOptional() }), async listModels() { return [] },
        async *chat(configuration) {
          alternate(configuration)
          yield { type: 'usage', inputTokens: 2, outputTokens: 1 }
          yield { type: 'done' }
        },
      })
      const transient = () => { throw Object.assign(new Error('Synthetic transport failure'), { code: 'ai.provider_http_error', status: 503 }) }
      received.mockImplementationOnce(transient)
      await expect(call(tenantId)).rejects.toMatchObject({ code: 'quota.ai_tokens' })
      expect(alternate).not.toHaveBeenCalled()
      await keys.put({ tenantId, owner: backupId, name: 'api-key' }, 'synthetic-backup-key')
      received.mockImplementationOnce(transient)
      const fallbackRequest = newId('req')
      await expect(call(tenantId, fallbackRequest)).resolves.toContainEqual({ type: 'done' })
      expect(alternate).toHaveBeenCalledExactlyOnceWith({ apiKey: 'synthetic-backup-key' })
      const attempts = await pool.query(`
        SELECT j.id, j.prompt_id, j.prompt_version, j.provider, j.model, j.status, j.completed_at, u.status AS usage_status
        FROM core.ai_jobs j JOIN core.ai_usage u ON u.tenant_id = j.tenant_id AND u.job_id = j.id
        WHERE j.tenant_id = $1 AND j.request_id = $2 ORDER BY j.status DESC
      `, [tenantId, fallbackRequest])
      expect(attempts).toEqual([
        { id: expect.any(String), prompt_id: 'builder.generate', prompt_version: 1, ...target,
          status: 'failed', usage_status: 'failed', completed_at: expect.any(Date) },
        { id: expect.any(String), prompt_id: 'builder.generate', prompt_version: 1, ...backup,
          status: 'completed', usage_status: 'completed', completed_at: expect.any(Date) },
      ])
      expect(attempts[0]?.id).not.toBe(attempts[1]?.id)
      expect(JSON.stringify(await pool.query('SELECT j.* FROM core.ai_jobs j WHERE j.tenant_id = $1', [tenantId])))
        .not.toMatch(/Fixture prompt|Sanitized text|synthetic-tenant-key|Ready/u)
      await expect(pool.query(`
        INSERT INTO core.ai_usage (id, tenant_id, job_id, feature, provider, model, request_id, period, reserved_input_tokens, reserved_output_tokens)
        VALUES ($1,$2,$3,'builder.generate',$4,$5,'cross-tenant-job','2026-01',0,0)
      `, [newId('aiu'), other, v.string().parse(attempts[0]?.id), target.provider, target.model]))
        .rejects.toMatchObject({ code: '23503', constraint_name: 'ai_usage_job_fkey' })
      expect(await pool.query(`SELECT provider, quota_exempt, uses_tenant_key, cost_micros::text AS cost
        FROM core.ai_usage WHERE tenant_id = $1 AND status = 'completed' ORDER BY id`, [tenantId])).toEqual([
        { provider: target.provider, quota_exempt: false, uses_tenant_key: true, cost: '7' },
        { provider: target.provider, quota_exempt: true, uses_tenant_key: true, cost: '7' },
        { provider: backup.provider, quota_exempt: true, uses_tenant_key: true, cost: '4' },
      ])
      expect(await pool.query(`SELECT value::text AS tokens FROM core.usage_counters WHERE tenant_id = $1 AND metric = 'ai_tokens'`, [tenantId]))
        .toEqual([{ tokens: '5' }])
      expect(await pool.query(`SELECT value::text AS cost FROM core.usage_counters WHERE tenant_id = $1 AND metric = 'ai_cost_micros'`, [tenantId]))
        .toEqual([{ cost: '18' }])

      await pool.query('UPDATE core.tenant_plugins SET enabled = false WHERE tenant_id = $1 AND plugin_id = $2', [tenantId, providerId])
      await expect(call(tenantId)).rejects.toMatchObject({ code: 'ai.provider_unavailable' })
      expect(received).toHaveBeenCalledTimes(4)
    } finally { await kernel.stop() }
  })
}, 25_000)

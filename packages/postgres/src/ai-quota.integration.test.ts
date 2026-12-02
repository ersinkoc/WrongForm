import { newId, runCoreMigrations } from '@wrongform/kernel'
import type { AiChatRequest } from '@wrongform/kernel'
import { createAiQuota, estimateAiTokens } from '@wrongform/server'
import { expect, test } from 'vitest'
import { identityDatabase } from './identity-test-fixture.js'
import { withTestDatabase } from './test-database.js'

const request: AiChatRequest = { feature: 'builder.generate', messages: [{ role: 'user', content: 'Synthetic form data' }], stream: true, maxOutputTokens: 20 }
const target = { provider: 'fixture-ai/chat', model: 'fixture-model' }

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
  })
}, 25_000)

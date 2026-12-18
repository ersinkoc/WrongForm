import { v } from '@oxog/vld'
import { newId, WfError } from '@wrongform/kernel'
import type { AiChatRequest, DatabasePools } from '@wrongform/kernel'
import { storedLimits } from '../tenancy/platform-records.js'
import type { AiGatewayDependencies, AiUsage } from './gateway.js'
import { aiCostMicros, readAiRates } from './pricing.js'
import type { AiRates } from './pricing.js'

export const defaultAiOutputTokens = 1_024
const concurrentAiAttempts = 4
const tokenCount = v.number().int().min(0).max(2_147_483_647)
const plan = v.object({ limits: storedLimits })
const record = v.strictObject({ period: v.string(), status: v.enum(['reserved', 'completed', 'failed', 'cancelled']),
  reserved_input_tokens: tokenCount, reserved_output_tokens: tokenCount, quota_exempt: v.boolean() })

export function estimateAiTokens(request: AiChatRequest): AiUsage {
  let imageBytes = 0
  const messages = request.messages.map(message => typeof message.content === 'string' ? message : {
    ...message, content: message.content.map(part => {
      if (part.type === 'text') return part
      imageBytes += part.data.byteLength
      return { type: 'image', mime: part.mime }
    }),
  })
  const encoded = JSON.stringify({ messages, tools: request.tools, toolChoice: request.toolChoice, responseFormat: request.responseFormat })
  const inputTokens = Buffer.byteLength(encoded) + imageBytes + 128
  const outputTokens = request.maxOutputTokens ?? defaultAiOutputTokens
  if (!tokenCount.safeParse(inputTokens).success || !tokenCount.safeParse(outputTokens).success || outputTokens === 0) {
    throw new WfError('validation.ai_tokens', 'The AI request exceeds supported token bounds')
  }
  return { inputTokens, outputTokens }
}

interface QuotaOptions {
  readonly now?: () => Date
  readonly pricing?: (target: Parameters<AiGatewayDependencies['reserve']>[1]) => AiRates | undefined | Promise<AiRates | undefined>
}

export function createAiQuota(database: Pick<DatabasePools, 'withTenant'>, { now = () => new Date(), pricing }: QuotaOptions = {}): {
  readonly reserve: AiGatewayDependencies['reserve']
} {
  const reserve: AiGatewayDependencies['reserve'] = async ({ tenantId, requestId, prompt }, target, request) => {
    const period = now().toISOString().slice(0, 7)
    const { inputTokens, outputTokens } = estimateAiTokens(request)
    const required = inputTokens + outputTokens
    const usesTenantKey = target.usesTenantKey === true
    const overrideRates = await pricing?.(target)
    const id = newId('aiu')
    const jobId = newId('aij')
    const rates = await database.withTenant(tenantId, async sql => {
      const [row] = await sql.query(`SELECT p.limits FROM core.tenants t JOIN core.plans p ON p.id = t.plan_id
        WHERE t.id = $1 AND t.status = 'active'`, [tenantId])
      if (!row) throw new WfError('auth.forbidden', 'An active organization is required')
      const { aiTokensPerMonth: limit, byokUnlimited } = plan.parse(row).limits
      const quotaExempt = usesTenantKey && byokUnlimited === true
      await sql.query("SELECT pg_advisory_xact_lock(hashtextextended('wrongform:ai-attempts:' || $1::text, 0))", [tenantId])
      const [active] = await sql.query(`SELECT count(*)::int AS count FROM (
        SELECT 1 FROM core.ai_jobs WHERE tenant_id = $1 AND status = 'reserved'
          AND created_at > statement_timestamp() - INTERVAL '10 minutes' LIMIT $2
      ) attempts`, [tenantId, concurrentAiAttempts])
      if (v.number().int().parse(active?.count) >= concurrentAiAttempts) {
        throw new WfError('ai.busy', 'The organization has four active AI requests. Try again when an active request ends.')
      }
      if (!quotaExempt) {
        if (limit !== null && required > limit) throw new WfError('quota.ai_tokens', 'Monthly AI capacity exhausted')
        const [counter] = await sql.query(`
          INSERT INTO core.usage_counters (tenant_id, period, metric, value) VALUES ($1, $2, 'ai_tokens', $3::bigint)
          ON CONFLICT (tenant_id, period, metric) DO UPDATE SET value = core.usage_counters.value + EXCLUDED.value
          WHERE $4::bigint IS NULL OR core.usage_counters.value <= $4::bigint - EXCLUDED.value
          RETURNING metric
        `, [tenantId, period, required, limit])
        if (!counter) throw new WfError('quota.ai_tokens', 'Monthly AI capacity exhausted')
      }
      await sql.query(`INSERT INTO core.ai_jobs (
        id, tenant_id, feature, request_id, provider, model, prompt_id, prompt_version
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
      [jobId, tenantId, request.feature, requestId, target.provider, target.model, prompt?.id ?? null, prompt?.version ?? null])
      await sql.query(`INSERT INTO core.ai_usage (
        id, tenant_id, job_id, feature, provider, model, request_id, period, reserved_input_tokens, reserved_output_tokens, uses_tenant_key, quota_exempt
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)`,
      [id, tenantId, jobId, request.feature, target.provider, target.model, requestId, period, inputTokens, outputTokens, usesTenantKey, quotaExempt])
      return pricing ? overrideRates : readAiRates(sql, target)
    })
    return {
      settle: ({ status, usage }) => database.withTenant(tenantId, async sql => {
        const [row] = await sql.query(`SELECT period, status, reserved_input_tokens, reserved_output_tokens, quota_exempt FROM core.ai_usage
          WHERE tenant_id = $1 AND id = $2 FOR UPDATE`, [tenantId, id])
        if (!row) throw new WfError('db.invalid_ai_reservation', 'The AI reservation was not found')
        const previous = record.parse(row)
        if (previous.status !== 'reserved') return
        const input = tokenCount.parse(usage?.inputTokens ?? 0)
        const output = tokenCount.parse(usage?.outputTokens ?? 0)
        if (usage && !previous.quota_exempt) {
          const change = input + output - previous.reserved_input_tokens - previous.reserved_output_tokens
          const [counter] = await sql.query(`UPDATE core.usage_counters SET value = value + $3::bigint
            WHERE tenant_id = $1 AND period = $2 AND metric = 'ai_tokens' RETURNING metric`, [tenantId, previous.period, change])
          if (!counter) throw new WfError('db.invalid_ai_reservation', 'The AI usage counter was not found')
        }
        const cost = usage && rates ? aiCostMicros({ inputTokens: input, outputTokens: output }, rates) : 0n
        await sql.query(`UPDATE core.ai_usage SET status = $3, input_tokens = $4, output_tokens = $5, cost_micros = $6::bigint,
          usage_reported = $7, priced = $8, settled_at = statement_timestamp() WHERE tenant_id = $1 AND id = $2`,
        [tenantId, id, status, input, output, cost.toString(), usage !== undefined, usage !== undefined && rates !== undefined])
        const [job] = await sql.query(`UPDATE core.ai_jobs SET status = $3, completed_at = statement_timestamp()
          WHERE tenant_id = $1 AND id = $2 AND status = 'reserved' RETURNING id`, [tenantId, jobId, status])
        if (!job) throw new WfError('db.invalid_ai_reservation', 'The AI provider attempt was not found or was already settled')
      }),
    }
  }
  return { reserve }
}

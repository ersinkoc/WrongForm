import { v } from '@oxog/vld'
import type { SqlExecutor } from '@wrongform/kernel'
import reference from '../ai-gateway/pricing.json' with { type: 'json' }
import type { AiUsage } from './gateway.js'

export interface AiRates {
  readonly inputMicrosPerMillion: bigint
  readonly outputMicrosPerMillion: bigint
}

export const aiProviderName = v.string().regex(/^[a-z0-9][a-z0-9-]*\/[a-z0-9][a-z0-9_.-]*$/u).max(180)
export const aiModelId = v.string().trim().min(1).max(240)
const rate = v.string().regex(/^(?:0|[1-9][0-9]{0,11})$/u)
const rates = v.strictObject({ inputMicrosPerMillion: rate, outputMicrosPerMillion: rate })
export const priceSchema = rates.extend({ provider: aiProviderName, model: aiModelId })
const effectivePrice = priceSchema.extend({ source: v.enum(['reference', 'platform']) })
export const pricingSchema = v.strictObject({ items: v.array(effectivePrice) })
export const pricingOverrideLimit = 250
export const pricingOverrides = v.array(priceSchema).max(pricingOverrideLimit)
type Price = v.infer<typeof priceSchema>
const defaults = pricingOverrides.parse(reference)
const million = 1_000_000n

function sameModel(target: Pick<Price, 'provider' | 'model'>) {
  return (price: Pick<Price, 'provider' | 'model'>) => price.provider === target.provider && price.model === target.model
}

export function effectiveAiPricing(overrides: readonly Price[]): v.infer<typeof pricingSchema> {
  const items = [
    ...defaults.filter(entry => !overrides.some(sameModel(entry))).map(price => ({ ...price, source: 'reference' as const })),
    ...overrides.map(price => ({ ...price, source: 'platform' as const })),
  ]
  items.sort((a, b) => a.provider.localeCompare(b.provider, 'en') || a.model.localeCompare(b.model, 'en'))
  return { items }
}

export async function readAiRates(sql: SqlExecutor, target: Pick<Price, 'provider' | 'model'>): Promise<AiRates | undefined> {
  const [override] = await sql.query(`
    SELECT price."inputMicrosPerMillion", price."outputMicrosPerMillion"
    FROM core.ai_pricing p CROSS JOIN jsonb_to_recordset(p.overrides)
      AS price(provider text, model text, "inputMicrosPerMillion" text, "outputMicrosPerMillion" text)
    WHERE p.singleton AND price.provider = $1 AND price.model = $2
  `, [target.provider, target.model])
  const price = override ? rates.parse(override) : defaults.find(sameModel(target))
  if (price) return {
    inputMicrosPerMillion: BigInt(price.inputMicrosPerMillion),
    outputMicrosPerMillion: BigInt(price.outputMicrosPerMillion),
  }
}

export function aiCostMicros(usage: AiUsage, rates: AiRates): bigint {
  const cost = BigInt(usage.inputTokens) * rates.inputMicrosPerMillion + BigInt(usage.outputTokens) * rates.outputMicrosPerMillion
  return (cost + million - 1n) / million
}

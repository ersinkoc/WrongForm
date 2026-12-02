import type { AiUsage } from './gateway.js'

export interface AiRates {
  readonly inputMicrosPerMillion: bigint
  readonly outputMicrosPerMillion: bigint
}

const million = 1_000_000n

export function aiCostMicros(usage: AiUsage, rates: AiRates): bigint {
  const cost = BigInt(usage.inputTokens) * rates.inputMicrosPerMillion + BigInt(usage.outputTokens) * rates.outputMicrosPerMillion
  return (cost + million - 1n) / million
}

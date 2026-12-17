import { v } from '@oxog/vld'
import { aggregateChartSchema, aggregateQuerySchema, aggregateTitle, askAggregateInputSchema } from '@wrongform/builder-core/query'
import type { AggregateQuery, AskAggregateResponse } from '@wrongform/builder-core/query'
import { sealedAggregatePlanSchema } from '@wrongform/kernel'
import type { SealedAggregatePlan, SecretKeyRing } from '@wrongform/kernel'

export type AggregatePinKeys = Pick<SecretKeyRing, 'encrypt' | 'decrypt'>
interface Recipe extends Pick<AskAggregateResponse, 'chart' | 'title'> {
  readonly question: string
  readonly ownerId: string
  readonly workspaceId: string
  readonly versionId: string
  readonly query: AggregateQuery
}
const recipeSchema: v.Schema<Recipe, unknown, unknown> = askAggregateInputSchema.extend({
  ownerId: v.string(), workspaceId: v.string(), versionId: v.string(),
  query: aggregateQuerySchema, chart: aggregateChartSchema, title: aggregateTitle,
})
const address = (tenantId: string, formId: string) => ({ tenantId, owner: 'analytics', name: `pinned-aggregate:${formId}` })

export function sealAggregatePlan(keys: AggregatePinKeys, tenantId: string, formId: string, recipe: Recipe) {
  const { ciphertext, keyVersion } = keys.encrypt(address(tenantId, formId), JSON.stringify(recipe))
  return sealedAggregatePlanSchema.safeParse({ keyVersion, ciphertext: Buffer.from(ciphertext).toString('base64url') }).data
}

export function openAggregatePlan(keys: AggregatePinKeys | undefined, tenantId: string, formId: string, pin: SealedAggregatePlan): Recipe | undefined {
  if (!keys) return
  const bytes = Buffer.from(pin.ciphertext, 'base64url')
  if (bytes.toString('base64url') !== pin.ciphertext) return
  try {
    const data: unknown = JSON.parse(keys.decrypt(address(tenantId, formId), bytes, pin.keyVersion))
    return recipeSchema.safeParse(data).data
  } catch { return undefined }
}

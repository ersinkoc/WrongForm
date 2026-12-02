import { v } from '@oxog/vld'
import { WfError } from '@wrongform/kernel'
import type { DatabasePools, SqlExecutor, WrongformKernel } from '@wrongform/kernel'
import { jsonBodyRoute, jsonResponse } from '../../http/json.js'
import type { HttpRoute } from '../../http/route.js'
import { noStore, platformPath } from '../tenancy/platform-records.js'
import { checkRevision, etagHeader, ifMatch, recordTag, revisionColumn } from '../tenancy/record-revision.js'
import { effectiveAiPricing, priceSchema, pricingOverrideLimit, pricingOverrides, pricingSchema } from './pricing.js'

const catalogRow = v.strictObject({
  overrides: pricingOverrides, revision: v.string().regex(/^[1-9][0-9]{0,18}$/u),
})

async function readCatalog(sql: SqlExecutor, lock = false) {
  const [row] = await sql.query(`SELECT overrides, ${revisionColumn} FROM core.ai_pricing WHERE singleton ${lock ? 'FOR UPDATE' : ''}`)
  if (!row) throw new WfError('db.ai_pricing_unavailable', 'The model price catalog is unavailable')
  return catalogRow.parse(row)
}

function representation({ overrides, revision }: v.infer<typeof catalogRow>) {
  const body = effectiveAiPricing(overrides)
  return { body, etag: recordTag(['ai-pricing', revision, body]) }
}

const pricePath = `${platformPath}/ai/pricing`
const response = { 200: { description: 'Model price catalog', schema: pricingSchema, headers: etagHeader } }

export function createAiPriceRoutes(database: Pick<DatabasePools, 'withPlatform'>, kernel: Pick<WrongformKernel, 'requests' | 'events'>): readonly HttpRoute[] {
  const outbox = kernel.events.outbox
  if (!outbox) throw new WfError('event.outbox_unavailable', 'Model price updates require a transactional outbox')
  return [{
    path: pricePath, method: 'get', operationId: 'getAiPricing', summary: 'Read model prices',
    authentication: 'platform', responses: response,
    async handler() {
      const current = await database.withPlatform('tenancy', async sql => representation(await readCatalog(sql)))
      return jsonResponse(current.body, 200, { ...noStore, ETag: current.etag })
    },
  }, jsonBodyRoute({
    path: pricePath, method: 'patch', operationId: 'updateAiPrice', summary: 'Set a model price',
    authentication: 'platform', parameters: [ifMatch], body: priceSchema, maxBodyBytes: 4_096, responses: response,
  }, async ({ request }, input) => {
    const { actor, now, requestId, tenantId } = kernel.requests.require()
    if (tenantId !== null || actor?.kind !== 'user') throw new WfError('auth.forbidden', 'A platform session is required')
    const result = await database.withPlatform('tenancy', async sql => {
      const current = await readCatalog(sql, true)
      const revision = representation(current)
      checkRevision(request, revision.etag)
      const overrides = [...current.overrides]
      const existing = overrides.findIndex(({ provider, model }) => provider === input.provider && model === input.model)
      const prior = overrides[existing]
      if (prior?.inputMicrosPerMillion === input.inputMicrosPerMillion && prior.outputMicrosPerMillion === input.outputMicrosPerMillion) return revision
      if (existing < 0) {
        if (overrides.length >= pricingOverrideLimit) throw new WfError('validation.ai_pricing_limit', 'The model price catalog is full')
        overrides.push(input)
      } else overrides[existing] = input
      const [updated] = await sql.query(`
        UPDATE core.ai_pricing SET overrides = $1::text::jsonb, revision = revision + 1 WHERE singleton
        RETURNING overrides, ${revisionColumn}
      `, [JSON.stringify(overrides)])
      await outbox.bind(sql, { tenantId: null, requestId, now, actor: { kind: 'user', id: actor.id } })
        .emit('ai.pricing_updated', input, { subject: { type: 'ai_pricing', id: 'models' } })
      return representation(catalogRow.parse(updated))
    })
    return jsonResponse(result.body, 200, { ...noStore, ETag: result.etag })
  })]
}

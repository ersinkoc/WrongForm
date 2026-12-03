import { v } from '@oxog/vld'
import type { ExprValue } from '@wrongform/engine'
import type { WrongformKernel } from '@wrongform/kernel'
import { respondentOptionsSchema } from '../../api/schemas/respondent.js'
import { enabledValidators } from '../builder-catalog/contributions.js'
import type { dataSourceDefinition } from '../builder-catalog/contributions.js'
import { runPublishedContribution, unavailableContribution } from './published-contributions.js'

type ContributionContext = { readonly tenantId: string; readonly locale: string }
type DataSourceDefinition = NonNullable<ReturnType<typeof dataSourceDefinition>>
const maxValidatorResultBytes = 65_536
const maxOptionBytes = 262_144
const maxValidatorTimeoutMs = 15_000
const maxSourceTimeoutMs = 5_000
const registeredRemote = v.object({
  timeoutMs: v.number().int().positive(),
  run: v.custom<(params: unknown, context: ContributionContext & { signal: AbortSignal }) => Promise<unknown>>(value => typeof value === 'function'),
})
const pluginResult = v.strictObject({
  valid: v.boolean(), data: v.record(v.json<ExprValue>()).exactOptional(), messageKey: v.string().min(1).max(160).exactOptional(),
})

export function remoteValidatorDefinition(registries: WrongformKernel['registries'], id: string) {
  const contribution = registries.remoteValidators.get(id)
  if (!contribution) return
  const validator = enabledValidators(registries, new Set([contribution.pluginId])).get(id)
  const definition = registeredRemote.safeParse(contribution)
  if (validator?.kind === 'remote' && definition.success) {
    return { ...definition.data, pluginId: contribution.pluginId, paramsSchema: validator.paramsSchema }
  }
}

export async function executeRemoteValidator(definition: NonNullable<ReturnType<typeof remoteValidatorDefinition>>, params: unknown,
  context: ContributionContext, parent: AbortSignal) {
  try {
    const raw = await runPublishedContribution(parent, Math.min(definition.timeoutMs, maxValidatorTimeoutMs),
      signal => definition.run(params, { ...context, signal }))
    const { valid, data, messageKey } = pluginResult.parse(raw)
    const result = { status: 'done' as const, valid, data: data ?? null, ...(messageKey && { messageKey }) }
    if (new TextEncoder().encode(JSON.stringify(result)).length > maxValidatorResultBytes) return unavailableContribution()
    return result
  } catch { return unavailableContribution() }
}

export async function executeDataSource(definition: DataSourceDefinition, params: unknown, context: ContributionContext, parent: AbortSignal) {
  try {
    const raw = await runPublishedContribution(parent, maxSourceTimeoutMs, signal => definition.fetch(params, { ...context, signal }))
    const options = respondentOptionsSchema.parse(raw)
    if (new TextEncoder().encode(JSON.stringify(options)).length > maxOptionBytes) return unavailableContribution()
    return options
  } catch { return unavailableContribution() }
}

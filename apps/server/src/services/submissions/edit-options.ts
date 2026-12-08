import type { v } from '@oxog/vld'
import { WfError } from '@wrongform/kernel'
import type { Actor, SqlExecutor, WrongformKernel } from '@wrongform/kernel'
import type { respondentDatasetSchema } from '../../api/schemas/respondent.js'
import { dataSourceDefinition } from '../builder-catalog/contributions.js'
import { respondentDatasetOptions, unknownDatasetSource } from '../datasets/respondent-options.js'
import { executeDataSource } from '../respondent/contribution-executors.js'
import { publishedFieldAtPath, unavailableContribution } from '../respondent/published-contributions.js'
import { readPublishedTenantFunctions } from '../scripts/published-functions.js'
import type { EditScope } from './edit-scope.js'
import { createSubmissionEngine } from './submission-engine.js'

export async function prepareSubmissionEditOptions(tx: SqlExecutor, registries: WrongformKernel['registries'],
  { originalValues, respondent, timezone, enabled }: EditScope, { path, q, values }: v.infer<typeof respondentDatasetSchema>, signal: AbortSignal) {
  const { form, session, link: { tenantId } } = respondent
  if (!publishedFieldAtPath(form.schema, path) || session.lockedKeys.some(key => key === path[0])) return unknownDatasetSource()
  const pinned = await readPublishedTenantFunctions(tx, tenantId, respondent.scriptLock)
  const engine = createSubmissionEngine({ ...respondent, ...(pinned && { tenantFunctions: pinned.functions }) },
    registries, enabled, timezone, { ...originalValues, ...values })
  const projection = engine.prepareDatasetOptions(path)
  pinned?.assertAvailable(engine.getState().diagnostics)
  if (projection) {
    const options = await respondentDatasetOptions(tx, tenantId, projection, q, signal)
    pinned?.assertAvailable(engine.getState().diagnostics)
    return { kind: 'dataset', options } as const
  }
  const source = engine.prepareDataSourceOptions(path)
  pinned?.assertAvailable(engine.getState().diagnostics)
  if (!source) return unknownDatasetSource()
  const definition = dataSourceDefinition(registries.dataSources.get(source.id))
  if (!definition || !enabled.has(definition.pluginId)) return unavailableContribution()
  const input = definition.paramsSchema.safeParse(source.params)
  if (!input.success) throw new WfError('validation.source_params', 'Invalid parameters for the published data source')
  return { kind: 'plugin', definition, input: input.data, tenantId, locale: session.locale } as const
}

export function resolveSubmissionEditOptions(requests: WrongformKernel['requests'], prepared: Awaited<ReturnType<typeof prepareSubmissionEditOptions>>,
  actor: Actor, signal: AbortSignal) {
  if (prepared.kind === 'dataset') return prepared.options
  const { definition, input, tenantId, locale } = prepared
  return requests.run({ ...requests.require(), tenantId, actor, locale },
    () => executeDataSource(definition, input, { tenantId, locale }, signal))
}

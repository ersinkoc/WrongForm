import { createCache } from '@oxog/cachekeeper'
import type { ValuePath } from '@wrongform/engine'
import type { SubmissionFormEngine } from '@wrongform/engine/submission'
import { WfError } from '@wrongform/kernel'
import type { Actor, DatabasePools, WrongformKernel } from '@wrongform/kernel'
import { dataSourceDefinition } from '../builder-catalog/contributions.js'
import { canonicalJsonHash } from '../canonical-json.js'
import { submittedDatasetOptions } from '../datasets/respondent-options.js'
import type { DatasetRevision } from '../datasets/respondent-options.js'
import { executeDataSource, executeRemoteValidator, remoteValidatorDefinition } from '../respondent/contribution-executors.js'
import { unavailableContribution } from '../respondent/published-contributions.js'
import type { StoredRespondent } from '../respondent/session-access.js'

type ScopedRespondent = {
  readonly link: Pick<StoredRespondent['link'], 'tenantId'>
  readonly form: Pick<StoredRespondent['form'], 'versionId' | 'pluginLock'>
  readonly session: Pick<StoredRespondent['session'], 'id' | 'locale'>
}
type ContributionTarget = Pick<SubmissionFormEngine, 'setOptions' | 'setRemote'>
type ContributionEngine = ContributionTarget & Pick<SubmissionFormEngine, 'getPendingSubmissionContribution' | 'prepareDatasetOptions'>
export type RestoreSubmissionContributions = (target: ContributionTarget) => void

const maxContributionSteps = 128
const contributionDeadlineMs = 15_000

function invalidParams(kind: 'source' | 'remote', path: ValuePath): never {
  const code = kind === 'source' ? 'validation.source_params' : 'validation.remote_params'
  const message = 'Invalid parameters for the published form contribution'
  throw new WfError(code, message, { issues: [{ code, message, path }] })
}

export function createSubmissionContributionResolver({ registries, requests }: Pick<WrongformKernel, 'registries' | 'requests'>,
  database?: Pick<DatabasePools, 'withTenant'>) {
  const validated = createCache<Awaited<ReturnType<typeof executeRemoteValidator>>>({
    strategy: 'lru', maxSize: 256, ttl: 600_000, checkInterval: 0,
  })
  return async (engine: ContributionEngine, { link, form, session }: ScopedRespondent, enabled: ReadonlySet<string>, parent: AbortSignal,
    datasetRevisions: readonly DatasetRevision[] = [], actorOverride?: Actor): Promise<RestoreSubmissionContributions> => {
    const { tenantId } = link
    const { locale, id } = session
    const context = { tenantId, locale }
    const actor = actorOverride ?? { kind: 'respondent', id } as const
    const signal = AbortSignal.any([parent, AbortSignal.timeout(contributionDeadlineMs)])
    const applied: RestoreSubmissionContributions[] = []
    function apply(result: RestoreSubmissionContributions) {
      result(engine)
      applied.push(result)
    }
    await requests.run({ ...requests.require(), ...context, actor }, async () => {
      for (let step = 0; ; step++) {
        if (signal.aborted) return unavailableContribution()
        const next = engine.getPendingSubmissionContribution()
        if (!next) return
        if (step === maxContributionSteps) return unavailableContribution()
        if (next.kind === 'options') {
          const { path, request } = next
          if (request.kind === 'dataset') {
            const projection = engine.prepareDatasetOptions(path)
            if (!database || !projection) return unavailableContribution()
            const expected = datasetRevisions.find(record => record.key === request.key) ?? null
            const code = 'validation.dataset_option'
            const message = 'Choose an available option for this field'
            const rejected = () => new WfError(code, message, { issues: [{ code, message: code, path }] })
            if (!projection.validSelection) throw rejected()
            const options = await database.withTenant(tenantId, tx => submittedDatasetOptions(tx, tenantId, projection, expected, signal))
              .catch((error: unknown) => { throw error instanceof WfError && error.code === 'respondent.source.not_found' ? rejected() : error })
            if (new Set(projection.selected).size !== options.length) throw rejected()
            apply(target => { target.setOptions(path, { ...request, options }) })
            continue
          }
          const source = dataSourceDefinition(registries.dataSources.get(request.id))
          if (!source || !enabled.has(source.pluginId) || !Object.hasOwn(form.pluginLock, source.pluginId)) return unavailableContribution()
          const params = source.paramsSchema.safeParse(request.params)
          if (!params.success) return invalidParams('source', path)
          const options = await executeDataSource(source, params.data, context, signal)
          apply(target => { target.setOptions(path, { ...request, options }) })
        } else {
          const { request } = next
          const { validatorId, path } = request
          const validator = remoteValidatorDefinition(registries, validatorId)
          if (!validator || !enabled.has(validator.pluginId) || !Object.hasOwn(form.pluginLock, validator.pluginId)) return unavailableContribution()
          const params = validator.paramsSchema.safeParse(request.params)
          if (!params.success) return invalidParams('remote', path)
          const key = canonicalJsonHash({ tenantId, locale, sessionId: id, versionId: form.versionId, validatorId,
            pluginVersion: form.pluginLock[validator.pluginId], params: request.params })
          let result = validated.get(key)
          if (!result) {
            result = await executeRemoteValidator(validator, params.data, context, signal)
            if (signal.aborted) return unavailableContribution()
            validated.set(key, result)
          }
          const completed = result
          apply(target => { target.setRemote(validatorId, path, completed, request) })
        }
      }
    })
    return (target: ContributionTarget) => {
      for (const result of applied) result(target)
    }
  }
}

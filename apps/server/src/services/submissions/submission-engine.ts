import { v } from '@oxog/vld'
import { analyzeForm } from '@wrongform/engine'
import type { EngineRegistry, EngineValidator, ExprFunctionDef, ExprRecord, FieldData } from '@wrongform/engine'
import { createSubmissionFormEngine } from '@wrongform/engine/submission'
import type { SqlExecutor, WrongformKernel } from '@wrongform/kernel'
import { enabledFields, enabledFunctions, enabledLocaleFieldData, enabledValidators, engineFields } from '../builder-catalog/contributions.js'
import { effectivePluginInstallations } from '../plugins/effective-installations.js'
import { servesPublication, unavailableContribution } from '../respondent/published-contributions.js'
import type { PublicationPluginKernel } from '../respondent/published-contributions.js'
import type { StoredRespondent } from '../respondent/session-access.js'

const runtimeValidator = v.custom<EngineValidator['validate']>(value => typeof value === 'function')
const argumentIndex = v.number().int().nonnegative()
const runtimeFunction = v.object({
  impl: v.custom<ExprFunctionDef['impl']>(value => typeof value === 'function'),
  lazy: v.array(argumentIndex).exactOptional(),
  lazyRest: argumentIndex.exactOptional(),
})

interface SubmissionPublication {
  readonly link: Pick<StoredRespondent['link'], 'tenantId'>
  readonly form: Pick<StoredRespondent['form'], 'pluginLock'>
}

interface SubmissionEngineContext {
  readonly form: Pick<StoredRespondent['form'], 'id' | 'version' | 'title' | 'schema'>
  readonly session: Pick<StoredRespondent['session'], 'id' | 'locale' | 'nowAnchor' | 'linkContext' | 'lockedKeys' | 'initialValues'>
  readonly verified: StoredRespondent['verified']
  readonly tenantScripts?: {
    readonly functions: ReadonlyMap<string, ExprFunctionDef>
    readonly validators: ReadonlyMap<string, EngineValidator>
  }
}

export async function pinnedSubmissionPlugins(tx: SqlExecutor, { link, form }: SubmissionPublication, kernel: PublicationPluginKernel) {
  const installed = await effectivePluginInstallations(tx, link.tenantId)
  const enabled = new Set<string>()
  for (const [id, version] of Object.entries(form.pluginLock)) {
    const current = installed.get(id)
    if (!current || !servesPublication(kernel, current, version)) unavailableContribution()
    enabled.add(id)
  }
  return enabled
}

export function submissionFunctions(registries: WrongformKernel['registries'], enabled: ReadonlySet<string>,
  tenantFunctions?: ReadonlyMap<string, ExprFunctionDef>) {
  const functions = new Map<string, ExprFunctionDef>()
  for (const [name, { entry, signature }] of enabledFunctions(registries, enabled)) {
    const definition = runtimeFunction.safeParse(entry)
    if (!definition.success) continue
    const { impl, lazy, lazyRest } = definition.data
    functions.set(name, { name, signature, impl, ...(lazy && { lazy }), ...(lazyRest !== undefined && { lazyRest }) })
  }
  for (const [name, definition] of tenantFunctions ?? []) {
    if (functions.has(name)) return unavailableContribution()
    functions.set(name, definition)
  }
  return functions
}

function submissionRegistry(registries: WrongformKernel['registries'], enabled: ReadonlySet<string>, fieldData?: FieldData,
  tenantScripts?: SubmissionEngineContext['tenantScripts']): EngineRegistry {
  const functions = submissionFunctions(registries, enabled, tenantScripts?.functions)
  const validators = new Map<string, EngineValidator>()
  const remoteValidators = new Set<string>()
  for (const [id, { entry, kind, paramsSchema, scope, expressions }] of enabledValidators(registries, enabled)) {
    if (kind === 'remote') {
      remoteValidators.add(id)
      continue
    }
    const validate = runtimeValidator.safeParse('validate' in entry ? entry.validate : undefined)
    if (validate.success) validators.set(id, {
      paramsSchema, validate: validate.data, ...(scope && { scope }), ...(expressions && { expressions }),
    })
  }
  for (const [id, validator] of tenantScripts?.validators ?? []) {
    if (validators.has(id) || remoteValidators.has(id)) return unavailableContribution()
    validators.set(id, validator)
  }
  return { fields: engineFields(enabledFields(registries, enabled)), functions, validators, remoteValidators,
    fieldData: fieldData ?? enabledLocaleFieldData(registries, enabled) }
}

export function createSubmissionEngine({ form, session, verified, tenantScripts }: SubmissionEngineContext, registries: WrongformKernel['registries'],
  enabled: ReadonlySet<string>, timezone: string, values: Readonly<Record<string, unknown>>, submission?: ExprRecord, fieldData?: FieldData) {
  const { schema } = form
  const registry = submissionRegistry(registries, enabled, fieldData, tenantScripts)
  const analysis = analyzeForm(schema, registry)
  if (!analysis.success || analysis.data.diagnostics.some(issue => issue.severity === 'error')) return unavailableContribution()
  const locked = Object.fromEntries(session.lockedKeys.map(key => [
    key, Object.hasOwn(session.initialValues, key) ? session.initialValues[key] ?? null : null,
  ]))
  return createSubmissionFormEngine({
    schema, registry, analysis: analysis.data,
    initialValues: submission ? values : { ...values, ...locked },
    context: {
      now: session.nowAnchor.toISOString(), timezone, locale: session.locale,
      form: { id: form.id, version: form.version, locale: session.locale, title: form.title },
      link: { ...session.linkContext, device: session.linkContext.device ?? null },
      session: { id: session.id, verified: { email: verified.email ?? null, phone: verified.phone ?? null } },
      ...(submission && { submission }),
    },
  })
}

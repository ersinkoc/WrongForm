import { v } from '@oxog/vld'
import { repeatedFields, sensitiveTextFields } from '@wrongform/builder-core'
import { analyzeForm, expressionChildren } from '@wrongform/engine'
import type { AnalysisIssue } from '@wrongform/engine'
import type { formSchema, WrongformKernel } from '@wrongform/kernel'
import { checkoutFieldMappingSchema, pluginIdSchema } from '@wrongform/kernel'
import { checkIssueSchema } from '../../api/schemas/builder-catalog.js'
import { isPaymentField } from '../payments/quote.js'
import { tenantValidatorParamsSchema } from '../scripts/draft-functions.js'
import type { activeDraftFunctions, activeDraftValidators } from '../scripts/draft-functions.js'
import { dataSourceDefinition, enabledFields, enabledFunctions, enabledLocaleFieldData, enabledValidators, engineFields, fieldDataSource } from './contributions.js'

type Draft = v.infer<typeof formSchema>
type CheckIssue = v.infer<typeof checkIssueSchema>
const pluginIssues = v.array(checkIssueSchema)
const pluginDependencies = v.array(pluginIdSchema)

function freezeSchema(value: unknown): void {
  if (typeof value !== 'object' || value === null || Object.isFrozen(value)) return
  Object.freeze(value)
  for (const child of Object.values(value)) freezeSchema(child)
}

function diagnostic({ code, severity, path, message, start, end, cycle }: AnalysisIssue): CheckIssue {
  return { code, severity, path: [...path], ...(message !== undefined && { message }),
    ...(start !== undefined && { start }), ...(end !== undefined && { end }), ...(cycle !== undefined && { cycle: [...cycle] }) }
}

export function checkDraftSchema(draft: Draft, registries: WrongformKernel['registries'], enabled: ReadonlySet<string>,
  tenantFunctions?: Awaited<ReturnType<typeof activeDraftFunctions>>,
  tenantValidators?: Awaited<ReturnType<typeof activeDraftValidators>>): CheckIssue[] {
  return inspectDraftSchema(draft, registries, enabled, tenantFunctions, tenantValidators).issues
}

export function inspectDraftSchema(draft: Draft, registries: WrongformKernel['registries'], enabled: ReadonlySet<string>,
  tenantFunctions?: Awaited<ReturnType<typeof activeDraftFunctions>>,
  tenantValidators?: Awaited<ReturnType<typeof activeDraftValidators>>) {
  const schema = structuredClone(draft)
  freezeSchema(schema)
  const fields = enabledFields(registries, enabled)
  const definitions = new Map(fields.map(field => [field.entry.fullName, field]))
  const contributions = enabledFunctions(registries, enabled)
  const functions = new Map([...contributions].map(([name, item]) => [name, item.signature]))
  for (const [name, functionVersion] of tenantFunctions ?? []) {
    if (!functions.has(name)) functions.set(name, functionVersion.signature)
  }
  const validators = enabledValidators(registries, enabled)
  const fieldData = enabledLocaleFieldData(registries, enabled)
  const registry = { fields: engineFields(fields), functions, validators, fieldData }
  const analysis = analyzeForm(schema, registry)
  const issues = (analysis.success ? analysis.data.diagnostics : analysis.error).map(diagnostic)
  const dependencies = new Set(Object.keys(schema.plugins))
  const scripts = new Set<string>()
  const repeated = repeatedFields(schema)
  let checkoutSources: ReadonlySet<string> | undefined
  if (analysis.success) for (const expression of [...analysis.data.cells.values(), ...analysis.data.inline]) {
    const stack = expression.ast ? [expression.ast] : []
    for (let ast = stack.pop(); ast; ast = stack.pop()) {
      if (ast.kind === 'call') {
        const owner = contributions.get(ast.name)?.pluginId
        if (owner) dependencies.add(owner)
        if (tenantFunctions?.has(ast.name)) {
          if (owner) issues.push({ code: 'expr.tenant_script_conflict', severity: 'error', path: [...expression.path],
            message: 'A form function and an installed plugin use the same name.' })
          else scripts.add(ast.name)
        }
      }
      stack.push(...expressionChildren(ast))
    }
  }
  if (schema.settings.shufflePages) for (const [index, page] of schema.pages.entries()) {
    if (page.next?.length) issues.push({ code: 'page.shuffle_flow', severity: 'error', path: ['pages', index, 'next'],
      message: 'Remove the page flow rules or keep the pages in their original order.' })
  }
  const { timing, mode, antiAbuse } = schema.settings
  if (timing?.limitSeconds !== undefined) {
    if (timing.limitSeconds <= antiAbuse.minFillSeconds) issues.push({ code: 'time.limit_too_short', severity: 'error',
      path: ['settings', 'timing', 'limitSeconds'], message: 'Set a time limit longer than the minimum fill time.' })
    if (timing.onTimeout === 'block' && Object.values(schema.nodes).some(node => node.kind === 'field' && isPaymentField(node.type))) {
      issues.push({ code: 'time.block_payment', severity: 'error', path: ['settings', 'timing', 'onTimeout'],
        message: 'A form with a payment cannot reject late responses, because the payment may already be taken.' })
    }
  }
  if (mode === 'single') for (const [index, page] of schema.pages.entries()) {
    if (page.timeLimitSeconds !== undefined) issues.push({ code: 'time.page_single', severity: 'warning', path: ['pages', index, 'timeLimitSeconds'],
      message: 'Page time limits apply only when pages are shown one by one.' })
  }
  for (const node of Object.values(schema.nodes)) {
    const field = definitions.get(node.type)
    if (field) dependencies.add(field.entry.pluginId)
    if (field && field.kind === node.kind && field.version === node.typeVersion) {
      const { entry } = field
      const parsed = field.propsSchema.safeParse(node.props)
      if (parsed.success) try {
        if ('check' in entry && typeof entry.check === 'function') issues.push(...pluginIssues.parse(entry.check(node, schema, fieldData)))
        if ('pluginDependencies' in entry && typeof entry.pluginDependencies === 'function') {
          for (const id of pluginDependencies.parse(entry.pluginDependencies(parsed.data, fieldData))) dependencies.add(id)
        }
      } catch {
        issues.push({ code: 'field.check_failed', severity: 'error', path: ['nodes', node.id] })
      }
    }
    if (node.kind !== 'field') continue
    if (field && isPaymentField(node.type)) {
      const provider = registries.paymentProviders.byPlugin(field.entry.pluginId)[0]
      if (provider?.checkoutDataKeys?.length) {
        const mapping = checkoutFieldMappingSchema.safeParse(node.props.checkoutFields).data
        const available = checkoutSources ??= new Set(sensitiveTextFields(schema, registry).map(source => source.id))
        if (!mapping || Object.keys(mapping).length !== provider.checkoutDataKeys.length ||
            provider.checkoutDataKeys.some(key => {
              const source = mapping[key]
              return !Object.hasOwn(mapping, key) || source === undefined || !available.has(source)
            })) {
          issues.push({ code: 'payment.checkout_fields_invalid', severity: 'error', path: ['nodes', node.id, 'props', 'checkoutFields'],
            message: 'Map each required buyer detail to a sensitive text field outside repeating groups.' })
        }
      }
    }
    const source = fieldDataSource(node.props)
    if (source) {
      const definition = dataSourceDefinition(registries.dataSources.get(source.id))
      if (definition && enabled.has(definition.pluginId)) dependencies.add(definition.pluginId)
      else issues.push({ code: 'data_source.unknown', severity: 'error', path: ['nodes', node.id, 'props', 'optionsSource', 'id'] })
    }
    for (const [index, rule] of (node.validations ?? []).entries()) {
      const path = ['nodes', node.id, 'validations', index]
      const validator = validators.get(rule.id)
      const tenantScript = tenantValidators?.has(rule.id) ?? false
      if (validator && tenantScript) {
        issues.push({ code: 'validator.tenant_script_conflict', severity: 'error', path: [...path, 'id'],
          message: 'A form validator and an installed plugin use the same name.' })
        continue
      }
      const paramsSchema = tenantScript ? tenantValidatorParamsSchema : validator?.paramsSchema
      if (!paramsSchema) {
        issues.push({ code: 'validator.unknown', severity: 'error', path: [...path, 'id'] })
        continue
      }
      if (tenantScript) scripts.add(rule.id)
      if (validator) dependencies.add(validator.entry.pluginId)
      if (validator?.scope === 'repeat' && !repeated.has(node.id)) {
        issues.push({ code: 'validator.repeat_scope', severity: 'error', path: [...path, 'id'],
          message: 'Keep this rule inside a repeating group.' })
      }
      const params = rule.params ?? {}
      // Expression values are evaluated and checked by the runtime against their actual input.
      if (Object.values(params).some(value => typeof value === 'object' && value !== null && '$expr' in value && typeof value.$expr === 'string')) continue
      const parsed = paramsSchema.safeParse(params)
      if (!parsed.success) for (const issue of parsed.error.issues) {
        issues.push({ code: 'validator.params_invalid', severity: 'error',
          path: [...path, 'params', ...issue.path.map(segment => typeof segment === 'number' ? segment : String(segment))] })
      }
    }
  }
  return { issues, dependencies, scripts }
}

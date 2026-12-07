import { runtimeConfigSchema, WfError } from '@wrongform/kernel'
import type { PluginEntry, PluginManifest } from '@wrongform/plugin-sdk'
import { recordPlugin } from './fake-context.js'
import type { RecordedContribution } from './fake-context.js'
import type { FixtureOptions } from './fixtures.js'
import { checkPurity } from './purity.js'
import { asRecord, expressionSample, schemaSample } from './samples.js'

export interface ConformanceIssue {
  readonly code: string
  readonly message: string
  readonly environment?: PluginEntry
  readonly name?: string
}

type Report = (code: string, message: string) => void

function hasEnglish(value: unknown): boolean {
  const english = asRecord(value)?.en
  return typeof english === 'string' && english.trim().length > 0
}

function checkField(definition: Readonly<Record<string, unknown>>, options: FixtureOptions, name: string, report: Report) {
  const { ai, defaultProps, kind, migrateProps, propsSchema, valueSchema, version } = definition
  const description = asRecord(ai)?.description
  if (typeof description !== 'string' || !description.trim()) report('field.ai_description', 'Field requires an AI description')
  const schema = runtimeConfigSchema.safeParse(propsSchema)
  if (!schema.success) {
    report('field.props_schema', 'Field requires a vld props schema')
    return
  }
  const props = schema.data.safeParse(defaultProps)
  if (!props.success) report('field.default_props', 'Field defaults do not match its props schema')
  if (kind === 'field' && typeof valueSchema !== 'function') report('field.value_schema', 'Field requires a value schema')
  const views: unknown[] = props.success ? [props.data] : []
  const examples = asRecord(ai)?.examples
  if (Array.isArray(examples)) {
    for (const example of examples) {
      const patch = asRecord(asRecord(example)?.props)
      const result = schema.data.safeParse({ ...asRecord(defaultProps), ...patch })
      if (!result.success) report('field.ai_example', 'An AI example does not match the props schema')
      else views.push(result.data)
    }
  }
  if (typeof valueSchema === 'function') {
    for (const fieldProps of views) {
      const value = runtimeConfigSchema.safeParse(valueSchema(fieldProps))
      if (!value.success) {
        report('field.value_schema', 'Field value schema callback must produce a vld schema')
        continue
      }
      const supplied = options.fieldValues?.[name]
      if (supplied === undefined ? schemaSample(value.data) === undefined
        : supplied.length === 0 || supplied.some(sample => !value.data.safeParse(sample).success)) {
        report('field.value_sample', 'Field value schema requires a valid sample')
      }
    }
  }
  if (typeof migrateProps === 'function' && typeof version === 'number' && Number.isSafeInteger(version) && version > 1) {
    const previous = options.previousFieldProps?.[name] ?? {}
    const versions = Object.keys(previous).map(Number)
    if (versions.length !== version - 1 || !versions.every(old => Number.isInteger(old) && old > 0 && old < version)) {
      report('field.migration_sample', 'Provide a props sample for each previous field version')
    }
    for (const old of versions) {
      if (!schema.data.safeParse(migrateProps(old, structuredClone(previous[old]))).success) {
        report('field.migration_props', 'Migrated props do not match the current schema')
      }
    }
  }
}

function checkFunction(definition: Readonly<Record<string, unknown>>, report: Report) {
  const params = asRecord(definition.signature)?.params
  const impl = definition.impl
  if (!Array.isArray(params) || typeof impl !== 'function') {
    report('function.definition', 'Expression function requires a signature and implementation')
    return
  }
  const args = params.map(param => expressionSample(asRecord(param)?.type))
  for (const code of checkPurity(args, input => {
    const diagnostics: string[] = []
    const value: unknown = impl(input, {
      locale: 'en', evaluate: (index: number) => input[index] ?? null, diagnose: (code: string) => diagnostics.push(code),
      label: () => null, spend: () => true,
    })
    return value instanceof Promise ? value : { value, diagnostics }
  })) report(code, 'Expression function must be pure')
}

function checkValidator(definition: Readonly<Record<string, unknown>>, options: FixtureOptions, name: string, report: Report) {
  const schema = runtimeConfigSchema.safeParse(definition.paramsSchema)
  const validate = definition.validate
  if (!schema.success || typeof validate !== 'function') {
    report('validator.definition', 'Validator requires a vld params schema and implementation')
    return
  }
  const fixture = options.validatorInputs?.[name]
  const params = fixture ? schema.data.safeParse(fixture.params) : undefined
  const sample = fixture ? (params?.success ? { value: fixture.value, params: params.data } : undefined)
    : schemaSample(schema.data)
  if (!sample) {
    report('validator.params_sample', 'Validator parameters require a valid sample')
    return
  }
  const input = 'output' in sample
    ? { value: expressionSample(Array.isArray(definition.appliesTo) ? definition.appliesTo[0] : 'string'), params: sample.output }
    : sample
  for (const code of checkPurity(input, ({ value, params: parsed }) => validate(value, parsed, Object.freeze({
    locale: 'en', now: '2026-01-01T00:00:00Z', path: Object.freeze([]), expressionProps: Object.freeze({}),
  })))) report(code, 'Validator must be pure')
}

function checkWorkflowStep(definition: Readonly<Record<string, unknown>>, report: Report) {
  const { configSchema, defaultConfig, enter, category, outcomes, canWait, branches } = definition
  const schema = runtimeConfigSchema.safeParse(configSchema)
  if (!schema.success || typeof enter !== 'function' ||
    (category !== 'human' && category !== 'automatic' && category !== 'control') ||
    (canWait !== undefined && typeof canWait !== 'boolean') ||
    (branches !== undefined && typeof branches !== 'function')) {
    report('workflow.step_definition', 'Workflow step requires a vld schema, valid category and enter callback')
    return
  }
  const config = schema.data.safeParse(defaultConfig)
  if (!config.success) report('workflow.default_config', 'Workflow defaults do not match the configuration schema')
  const declared: unknown = typeof outcomes === 'function' && config.success ? outcomes(config.data) : outcomes
  if (typeof declared === 'function' && !config.success) return
  if (!Array.isArray(declared) || new Set(declared).size !== declared.length ||
    declared.some(outcome => typeof outcome !== 'string' || outcome === '*' || !outcome.trim())) {
    report('workflow.outcomes', 'Workflow outcomes must be distinct, non-empty names')
  }
}

function checkMessages(records: readonly RecordedContribution[], issues: ConformanceIssue[]) {
  const byEnvironment = new Map<PluginEntry, Map<string, Record<string, unknown>>>()
  for (const record of records) {
    if (record.registry !== 'locales') continue
    const definition = asRecord(record.arguments[0])
    const locale = record.method === 'registerMessages' ? record.arguments[0] : definition?.locale
    const messages = asRecord(record.method === 'registerMessages' ? record.arguments[1] : definition?.messages)
    if (typeof locale !== 'string' || messages === undefined) continue
    const catalogs = byEnvironment.get(record.environment) ?? new Map<string, Record<string, unknown>>()
    catalogs.set(locale, { ...catalogs.get(locale), ...messages })
    byEnvironment.set(record.environment, catalogs)
  }
  for (const [environment, catalogs] of byEnvironment) {
    const english = catalogs.get('en') ?? {}
    const keys = new Set([...catalogs.values()].flatMap(Object.keys))
    for (const name of keys) {
      if (typeof english[name] !== 'string' || !english[name].trim()) {
        issues.push({ code: 'locale.missing_english', message: 'Message requires an English translation', environment, name })
      }
    }
  }
}

export async function checkPlugin(plugin: PluginManifest, options: FixtureOptions = {}): Promise<readonly ConformanceIssue[]> {
  const issues: ConformanceIssue[] = []
  let records: readonly RecordedContribution[]
  try {
    records = await recordPlugin(plugin, options)
  } catch (error) {
    return [{ code: error instanceof WfError ? error.code : 'plugin.setup_failed', message: 'Plugin validation or setup failed' }]
  }
  for (const [name, value] of [['displayName', plugin.displayName], ['description', plugin.description]] as const) {
    if (!hasEnglish(value)) issues.push({ code: 'locale.missing_english', message: 'Manifest text requires English', name })
  }
  for (const { environment, registry, method, arguments: [raw] } of records) {
    if (method !== 'register') continue
    const definition = asRecord(raw)
    const name = definition?.name
    if (!definition || typeof name !== 'string') continue
    const report: Report = (code, message) => { issues.push({ code, message, environment, name }) }
    try {
      if (registry === 'fields') checkField(definition, options, name, report)
      if (registry === 'functions') checkFunction(definition, report)
      if (registry === 'validators') checkValidator(definition, options, name, report)
      if (registry === 'workflowSteps' && environment === 'server') checkWorkflowStep(definition, report)
      if ('label' in definition && !hasEnglish(definition.label)) report('locale.missing_english', 'Contribution label requires English')
    } catch {
      report('conformance.check_failed', 'Contribution check unexpectedly failed')
    }
  }
  checkMessages(records, issues)
  if (records.some(record => record.registry === 'fields' && record.method !== 'register')) {
    const { checkRendering } = await import('./render.js')
    issues.push(...checkRendering(plugin.id, records, options))
  }
  return issues
}

import { v } from '@oxog/vld'
import type { FieldNode } from '@wrongform/builder-core'
import type { EngineFieldDefinition, ExprFunctionSignature, ExprType } from '@wrongform/engine'
import { choicePropsSchema, localeFieldData } from '@wrongform/kernel'
import type { Contribution, RegisteredContribution, WrongformKernel } from '@wrongform/kernel'
import { nodeKindSchema } from '../../api/schemas/builder-catalog.js'

type ContributionSchema = Pick<v.Schema<unknown, unknown, unknown>, 'safeParse' | 'toJSONSchema'>
type RegistryCatalog = WrongformKernel['registries']
type Entry = RegisteredContribution<Contribution>
const fieldIdentity = v.object({ kind: nodeKindSchema, version: v.number().int().positive() })

function contributionSchema(value: unknown): ContributionSchema | undefined {
  if (typeof value !== 'object' || value === null || !('safeParse' in value) || typeof value.safeParse !== 'function'
      || !('toJSONSchema' in value) || typeof value.toJSONSchema !== 'function') return
  // Contribution registries erase the SDK VLD schema generics at their common boundary.
  return value as ContributionSchema
}

const sourceFetch = v.custom<(params: unknown, context: { tenantId: string; locale: string; signal: AbortSignal }) => Promise<unknown>>(value => typeof value === 'function')

export function fieldDataSource(props: Readonly<Record<string, unknown>>) {
  const source = choicePropsSchema.safeParse({ optionsSource: props.optionsSource }).data?.optionsSource
  return source?.kind === 'dataSource' ? source : undefined
}

export function dataSourceDefinition(entry: Entry | undefined) {
  if (!entry || !('fetch' in entry) || !('paramsSchema' in entry)) return
  const fetch = sourceFetch.safeParse(entry.fetch)
  const paramsSchema = contributionSchema(entry.paramsSchema)
  if (fetch.success && paramsSchema) return { pluginId: entry.pluginId, fetch: fetch.data, paramsSchema }
}

export function enabledFields(registries: RegistryCatalog, enabled: ReadonlySet<string>) {
  const fields = []
  for (const entry of registries.fields.list({ pluginIds: [...enabled] })) {
    const identity = fieldIdentity.safeParse(entry)
    if (!identity.success) continue
    const propsSchema = contributionSchema('propsSchema' in entry ? entry.propsSchema : undefined)
    if (propsSchema) fields.push({ ...identity.data, propsSchema, entry })
  }
  return fields
}

const propsCheck = v.custom<(props: unknown) => boolean>(value => typeof value === 'function')

/** Tells whether the form keeps a field from the respondent, so that messages to the respondent leave it out too. */
export function hiddenFromRespondent(registries: RegistryCatalog) {
  return (node: FieldNode): boolean => {
    const entry = registries.fields.get(node.type)
    const hidden = propsCheck.safeParse(entry && 'designOnly' in entry ? entry.designOnly : undefined).data
    const props = contributionSchema(entry && 'propsSchema' in entry ? entry.propsSchema : undefined)?.safeParse(node.props)
    return Boolean(hidden && props?.success && hidden(props.data))
  }
}

/** Tells whether a published form has a field that shows the map of the installation. */
export function formUsesMap(registries: RegistryCatalog, nodes: Readonly<Record<string, { readonly kind: string; readonly type?: string; readonly props?: unknown }>>): boolean {
  return Object.values(nodes).some(node => {
    if (node.kind !== 'field' || node.type === undefined) return false
    const entry = registries.fields.get(node.type)
    const usesMap = propsCheck.safeParse(entry && 'usesMap' in entry ? entry.usesMap : undefined).data
    const props = contributionSchema(entry && 'propsSchema' in entry ? entry.propsSchema : undefined)?.safeParse(node.props)
    return Boolean(usesMap && props?.success && usesMap(props.data))
  })
}

export function enabledLocaleFieldData(registries: RegistryCatalog, enabled: ReadonlySet<string>) {
  const sources = registries.locales.list({ pluginIds: [...enabled] })
    .filter(contribution => contribution.name.startsWith('phone:') || contribution.name.startsWith('address:'))
    .map(contribution => ({ pluginId: contribution.pluginId, contribution }))
  return localeFieldData(sources)
}

const expressionType: v.Schema<ExprType, unknown, unknown> = v.lazy(() => v.union([
  v.enum(['null', 'boolean', 'number', 'string', 'date', 'datetime', 'money', 'file', 'record', 'unknown']),
  v.strictObject({ kind: v.literal('list'), item: expressionType }),
  v.strictObject({ kind: v.literal('record'), fields: v.record(v.string(), expressionType) }),
  v.strictObject({ kind: v.literal('union'), types: v.array(expressionType) }),
]))
const expressionProps = v.record(v.string(), expressionType)
const templateNames = v.array(v.string())

const runtimeField = v.object({
  normalize: v.custom<NonNullable<EngineFieldDefinition['normalize']>>(value => typeof value === 'function').exactOptional(),
  valueSchema: v.custom<NonNullable<EngineFieldDefinition['valueSchema']>>(value => typeof value === 'function').exactOptional(),
  isEmpty: v.custom<NonNullable<EngineFieldDefinition['isEmpty']>>(value => typeof value === 'function').exactOptional(),
  validate: v.custom<NonNullable<EngineFieldDefinition['validate']>>(value => typeof value === 'function').exactOptional(),
  resolveValue: v.custom<NonNullable<EngineFieldDefinition['resolveValue']>>(value => typeof value === 'function').exactOptional(),
  validatesEmpty: v.custom<NonNullable<EngineFieldDefinition['validatesEmpty']>>(value => typeof value === 'function').exactOptional(),
})

export function engineFields(fields: Readonly<ReturnType<typeof enabledFields>>): ReadonlyMap<string, EngineFieldDefinition> {
  return new Map(fields.map(({ entry, kind, version, propsSchema }) => {
    const declared = 'exprType' in entry ? entry.exprType : undefined
    const exprType = typeof declared === 'function'
      ? (props: Record<string, unknown>) => expressionType.parse(declared(props))
      : expressionType.safeParse(declared).data ?? 'unknown'
    const expressions = expressionProps.safeParse('expressions' in entry ? entry.expressions : undefined).data
    const textTemplates = templateNames.safeParse('textTemplates' in entry ? entry.textTemplates : undefined).data
    const { normalize, valueSchema, isEmpty, validate, resolveValue, validatesEmpty } = runtimeField.safeParse(entry).data ?? {}
    return [entry.fullName, {
      kind, version, propsSchema, exprType, ...(normalize && { normalize }), ...(valueSchema && { valueSchema }),
      ...(isEmpty && { isEmpty }), ...(validate && { validate }),
      ...(resolveValue && { resolveValue }), ...(validatesEmpty && { validatesEmpty }), ...(expressions && { expressions }), ...(textTemplates && { textTemplates }),
    }]
  }))
}

export function enabledValidators(registries: RegistryCatalog, enabled: ReadonlySet<string>) {
  const filter = { pluginIds: [...enabled] }
  const validators = new Map<string, { readonly entry: Entry; readonly kind: 'local' | 'remote'; readonly paramsSchema: ContributionSchema
    readonly expressions?: Readonly<Record<string, ExprType>>; readonly scope?: 'repeat' }>()
  for (const [entries, kind] of [
    [registries.validators.list(filter), 'local'], [registries.remoteValidators.list(filter), 'remote'],
  ] as const) {
    for (const entry of entries) {
      const paramsSchema = contributionSchema('paramsSchema' in entry ? entry.paramsSchema : undefined)
      if (!paramsSchema) continue
      const expressions = kind === 'local' && 'expressions' in entry ? expressionProps.safeParse(entry.expressions).data : undefined
      const repeat = kind === 'local' && 'scope' in entry && entry.scope === 'repeat'
      validators.set(entry.fullName, { entry, kind, paramsSchema, ...(expressions && { expressions }), ...(repeat && { scope: 'repeat' as const }) })
    }
  }
  return validators
}

const callableName = v.string().regex(/^[A-Za-z][A-Za-z0-9_]*(?:\.[A-Za-z][A-Za-z0-9_]*)*$/u)
const signatureSchema = v.object({
  params: v.array(v.strictObject({ type: expressionType, optional: v.boolean().exactOptional() })),
  returns: v.unknown(), variadic: v.boolean().exactOptional(),
  itemArgs: v.record(v.string(), v.number().int().min(0)).exactOptional(),
  fieldArgs: v.array(v.number().int().min(0)).exactOptional(),
})

export function enabledFunctions(registries: RegistryCatalog, enabled: ReadonlySet<string>) {
  const functions = new Map<string, { readonly id: string; readonly pluginId: string; readonly signature: ExprFunctionSignature; readonly entry: Entry }>()
  const ambiguous = new Set<string>()
  for (const entry of registries.functions.list({ pluginIds: [...enabled] })) {
    const name = callableName.safeParse('callName' in entry ? entry.callName : undefined)
    const parsed = signatureSchema.safeParse('signature' in entry ? entry.signature : undefined)
    if (!name.success || !parsed.success || ambiguous.has(name.data)) continue
    const { returns: declared, params, variadic, itemArgs, fieldArgs } = parsed.data
    const returns = typeof declared === 'function'
      ? (args: readonly ExprType[]) => expressionType.parse(declared(args))
      : expressionType.safeParse(declared).data
    if (!returns) continue
    if (functions.has(name.data)) {
      functions.delete(name.data)
      ambiguous.add(name.data)
      continue
    }
    functions.set(name.data, { id: entry.fullName, pluginId: entry.pluginId, entry, signature: {
      params: params.map(({ type, optional }) => ({ type, ...(optional !== undefined && { optional }) })),
      returns, ...(variadic !== undefined && { variadic }), ...(itemArgs !== undefined && { itemArgs }),
      ...(fieldArgs !== undefined && { fieldArgs }),
    } })
  }
  return functions
}

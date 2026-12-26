import { Err, Ok } from '@oxog/vld'
import type { Result, v } from '@oxog/vld'
import { checkStructural, parseInterpolation, textSchema } from '@wrongform/schema'
import type { Confirmation, FormSchema, Issue, Node, NodeId, Page, Text } from '@wrongform/schema'
import type { Expression, Literal } from '../expr/ast.js'
import type { ExpressionIssue } from '../expr/errors.js'
import { parseExpression } from '../expr/parser.js'
import { orderCells } from './graph.js'
import { propExpressions } from './prop-expressions.js'
import { checkRegexSafety } from './regex-safety.js'
import { expectedType, inspectExpression } from './refs.js'
import type { ExprBinding, ExpressionScope, StaticIssue } from './refs.js'
import { dynamicSource } from '../runtime/options.js'
import type { ExprFunctionSignature, ExprType } from './types.js'
import type { ExprFunctionDef, ExprRecord } from '../stdlib/types.js'
import type { ContributionIssue, EngineValidator, FieldData, FieldValidationContext, RuntimeSchema } from '../runtime/validation.js'

type Path = Issue['path']
type Bindings = ReadonlyMap<string, ExprBinding>
type Props = Record<string, unknown>

export interface EngineFieldDefinition {
  exprType: ExprType | ((props: Props) => ExprType)
  kind?: Node['kind']
  version?: number
  propsSchema?: Pick<v.Schema<unknown, unknown, unknown>, 'safeParse'>
  expressions?: Readonly<Record<string, ExprType>>
  textTemplates?: readonly string[]
  normalize?: (raw: unknown, props: Props, fieldData?: FieldData) => unknown
  valueSchema?: (props: Props) => RuntimeSchema
  isEmpty?: (value: unknown, props: Props) => boolean
  resolveValue?: (value: unknown, props: Props, expressionProps: ExprRecord) => unknown
  validatesEmpty?: (props: Props) => boolean
  validate?: (value: unknown, props: Props, context: FieldValidationContext) => readonly ContributionIssue[]
}

export interface EngineRegistry {
  fields: ReadonlyMap<string, EngineFieldDefinition>
  functions: ReadonlyMap<string, ExprFunctionSignature | ExprFunctionDef>
  validators?: ReadonlyMap<string, EngineValidator>
  remoteValidators?: ReadonlySet<string>
  fieldData?: FieldData
}

type AnalysisRegistry = Omit<EngineRegistry, 'validators'> & {
  validators?: ReadonlyMap<string, Pick<EngineValidator, 'expressions'>>
}

export interface AnalysisIssue {
  code: Issue['code'] | StaticIssue['code'] | ExpressionIssue['code'] | 'expr.cycle'
    | 'type.unknown' | 'props.invalid' | 'page.unreachable' | 'required.never_visible'
  severity: 'error' | 'warning'
  path: Path
  message?: string
  start?: number
  end?: number
  cycle?: readonly string[]
}

export interface AnalyzedExpression {
  path: Path
  source?: string | boolean
  ast?: Expression
  dependencies: readonly string[]
  type: ExprType
  constant?: Literal['value']
  datetimeExpressions?: ReadonlySet<Expression>
}

export interface FormCell extends AnalyzedExpression {
  id: string
}

export interface FormAnalysis {
  cells: ReadonlyMap<string, FormCell>
  inline: readonly AnalyzedExpression[]
  order: readonly string[]
  dependents: ReadonlyMap<string, readonly string[]>
  types: ReadonlyMap<string, ExprType>
  diagnostics: readonly AnalysisIssue[]
  readonly references?: ReadonlyMap<string, readonly string[]>
}

interface Input {
  path: Path
  context: Bindings
  expected: ExprType
  source?: string | boolean
  ast?: Expression
  inputs?: readonly string[]
}

interface NodeLocation {
  node: Node
  page: Page
  parent: NodeLocation | undefined
  repeat: NodeLocation | undefined
  row: Map<string, ExprBinding>
}

function record(fields: Record<string, ExprType>): ExprBinding {
  return { type: { kind: 'record', fields } }
}

function contexts(variables: Bindings): Map<string, ExprBinding> {
  return new Map<string, ExprBinding>([
    ['var', { type: 'record', members: variables }],
    ['now', { type: 'datetime' }],
    ['today', { type: 'date' }],
    ['form', record({ id: 'string', locale: 'string', version: 'number', title: 'string' })],
    ['link', record({ params: 'record', prefill: 'record', url: 'record',
      device: record({ name: 'string', type: 'string', os: 'string', browser: 'string' }).type })],
    ['session', record({ verified: record({ email: 'string', phone: 'string' }).type })],
    ['remote', {
      type: 'record', cells: ['$remote'],
      lookup: name => ({ ...record({ status: 'string', valid: 'boolean', data: 'record' }), cells: [`$remote.${name}`] }),
    }],
  ])
}

function postSubmit(base: Bindings): Map<string, ExprBinding> {
  return new Map([...base, ['submission', record({
    number: 'string', status: 'string', tags: { kind: 'list', item: 'string' }, createdAt: 'datetime',
    ai: record({ classification: 'string' }).type,
  })]])
}

function nodeLocations(schema: FormSchema): NodeLocation[] {
  const result: NodeLocation[] = []
  for (const page of schema.pages) {
    const pending = page.children.map<{ id: NodeId; parent: NodeLocation | undefined; repeat: NodeLocation | undefined }>(
      id => ({ id, parent: undefined, repeat: undefined }),
    ).reverse()
    for (let next = pending.pop(); next; next = pending.pop()) {
      const node = schema.nodes[next.id]
      if (!node) continue // Structural validation reports invalid children before analysis.
      const location: NodeLocation = { node, page, parent: next.parent, repeat: next.repeat, row: new Map() }
      result.push(location)
      if (node.kind === 'section' || node.kind === 'repeat') {
        const repeat = node.kind === 'repeat' ? location : next.repeat
        for (let index = node.children.length - 1; index >= 0; index--) {
          const id = node.children[index]
          if (id) pending.push({ id, parent: location, repeat })
        }
      }
    }
  }
  return result
}

function rowBinding(row: Bindings): ExprBinding {
  return {
    get type(): ExprType {
      return { kind: 'record', fields: Object.fromEntries([...row].map(([key, value]) => [key, value.type])) }
    },
    members: row,
  }
}

function nodeContext(location: NodeLocation, base: Bindings): Bindings {
  if (!location.repeat) return base
  const context = new Map([...base, ['item', rowBinding(location.repeat.row)], ['index', { type: 'number' }]])
  if (location.repeat.repeat) context.set('parent', rowBinding(location.repeat.repeat.row))
  return context
}

function patternDiagnostics(params: Props | undefined, path: Path, diagnostics: AnalysisIssue[]): void {
  const pattern = params?.pattern
  if (typeof pattern !== 'string') {
    diagnostics.push({ code: 'expr.regex_unsafe', severity: 'error', path, message: 'Pattern validator requires a literal pattern.' })
    return
  }
  for (const issue of checkRegexSafety(pattern).error ?? []) diagnostics.push({ ...issue, severity: 'error', path })
}

function parseInput(input: Input, diagnostics: AnalysisIssue[]): void {
  if (typeof input.source === 'boolean') input.ast = { kind: 'literal', value: input.source }
  if (typeof input.source !== 'string') return
  const parsed = parseExpression(input.source)
  if (parsed.success) input.ast = parsed.data
  else for (const issue of parsed.error) diagnostics.push({ ...issue, severity: 'error', path: input.path })
}

function summarize(input: Input, types: ExprType, dependencies: readonly string[], constant?: Literal['value']): AnalyzedExpression {
  return {
    path: input.path, type: types, dependencies,
    ...(input.source !== undefined && { source: input.source }),
    ...(input.ast && { ast: input.ast }),
    ...(constant !== undefined && { constant }),
  }
}

function pageReachability(schema: FormSchema, pageVisibility: ReadonlyMap<string, boolean | undefined>, nav: ReadonlyMap<Page, readonly (boolean | undefined)[]>): AnalysisIssue[] {
  const pending: number[] = []
  const reached = new Set<number>()
  const ids = new Map(schema.pages.map((page, index) => [page.id, index]))
  const nextVisible = (start: number): void => {
    for (let index = start; index < schema.pages.length; index++) {
      const page = schema.pages[index]
      if (!page) break
      const visible = pageVisibility.get(page.id)
      if (visible !== false) pending.push(index)
      if (visible === true) break
    }
  }
  nextVisible(0)
  for (let index = pending.pop(); index !== undefined; index = pending.pop()) {
    if (reached.has(index)) continue
    const page = schema.pages[index]
    if (!page) continue
    reached.add(index)
    const rules = nav.get(page)
    let fallback = true
    for (const [ruleIndex, rule] of (page.next ?? []).entries()) {
      const condition = rules?.[ruleIndex]
      if (condition === false) continue
      if (rule.goto !== '$submit') {
        const target = ids.get(rule.goto)
        if (target !== undefined) nextVisible(target)
      }
      if (condition === true) {
        fallback = false
        break
      }
    }
    if (fallback) nextVisible(index + 1)
  }
  return schema.pages.flatMap((page, index) => reached.has(index) ? [] : [{
    code: 'page.unreachable', severity: 'warning', path: ['pages', index],
    message: `No navigation path reaches ${page.id}.`,
  }])
}

function fieldType(field: EngineFieldDefinition, node: Node, diagnostics: AnalysisIssue[]): ExprType {
  let props = node.props
  if (field.propsSchema) {
    const parsed = field.propsSchema.safeParse(props)
    if (!parsed.success) {
      for (const issue of parsed.error.issues) diagnostics.push({
        code: 'props.invalid', severity: 'error', message: issue.message,
        path: ['nodes', node.id, 'props', ...issue.path.map(part => typeof part === 'number' ? part : String(part))],
      })
      return 'unknown'
    }
    if (isRecord(parsed.data)) props = parsed.data
  }
  if (typeof field.exprType !== 'function') return field.exprType
  try {
    return field.exprType(props)
  } catch {
    diagnostics.push({
      code: 'props.invalid', severity: 'error', path: ['nodes', node.id, 'props'],
      message: 'Field properties could not determine the expression type.',
    })
    return 'unknown'
  }
}

function isRecord(value: unknown): value is Props {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

export function analyzeForm(schema: FormSchema, registry: AnalysisRegistry,
  options?: { readonly graph: true }): Result<FormAnalysis, AnalysisIssue[]> {
  const diagnostics: AnalysisIssue[] = checkStructural(schema)
  if (diagnostics.some(issue => issue.severity === 'error')) return Err(diagnostics)

  const definitions = new Map<string, Input>()
  const inline: Input[] = []
  const roots = new Map<string, ExprBinding>()
  const vars = new Map<string, ExprBinding>()
  const types = new Map<string, ExprType>()
  const base = contexts(vars)
  const submission = postSubmit(base)
  const printScope = new Map<string, ExprBinding>([...submission, ['page', { type: 'number' }], ['pages', { type: 'number' }]])
  const locations = nodeLocations(schema)
  const fieldTypes = new Map<NodeId, ExprType>()
  const registeredFields = new Map<NodeId, EngineFieldDefinition>()
  const navRules = new Map<Page, Input[]>()
  const repeatOwners = new Map<string, Node | undefined>(locations.map(location => [location.node.id, location.repeat?.node]))
  const add = (id: string, path: Path, context: Bindings, expected: ExprType, source?: string | boolean, inputs?: readonly string[]): void => {
    const owner = typeof path[1] === 'string' ? repeatOwners.get(path[1]) : undefined
    const prerequisites = typeof owner?.props.count === 'string' ? [...inputs ?? [], `${owner.id}.count`] : inputs
    definitions.set(id, { path, context, expected, ...(source !== undefined && { source }), ...(prerequisites && { inputs: prerequisites }) })
  }
  const addInline = (path: Path, context: Bindings, expected: ExprType, source: string): Input => {
    const input = { path, context, expected, source }
    inline.push(input)
    return input
  }
  const addText = (text: Text | undefined, path: Path, context: Bindings): void => {
    for (const [locale, content] of Object.entries(text ?? {})) {
      for (const [index, part] of parseInterpolation(content).entries()) {
        if (part.kind === 'expression') addInline([...path, locale, index], context, 'unknown', part.source)
      }
    }
  }

  const addTexts = <Key extends string>(owner: { readonly [Name in Key]?: Text | undefined } | undefined, path: Path, context: Bindings, ...keys: Key[]): void => {
    for (const key of keys) addText(owner?.[key], [...path, key], context)
  }

  for (const [index, variable] of schema.variables.entries()) {
    const id = `$var.${variable.name}`
    vars.set(variable.name, { get type() { return types.get(id) ?? 'unknown' }, cells: [id] })
    add(id, ['variables', index, 'value'], base, 'unknown', variable.value)
  }

  for (const [index, page] of schema.pages.entries()) {
    const path = ['pages', index]
    add(`${page.id}.visible`, [...path, 'visible'], base, 'boolean', page.visible ?? true)
    navRules.set(page, (page.next ?? []).map((rule, ruleIndex) => (
      addInline([...path, 'next', ruleIndex, 'when'], base, 'boolean', rule.when)
    )))
    addTexts(page, path, base, 'title', 'description')
  }

  for (const { node, repeat, row } of locations) {
    const field = registry.fields.get(node.type)
    const mismatch = !field ? 'type' : field.kind !== undefined && field.kind !== node.kind ? 'kind'
      : field.version !== undefined && field.version !== node.typeVersion ? 'typeVersion' : undefined
    if (mismatch) diagnostics.push({
      code: 'type.unknown', severity: 'error', path: ['nodes', node.id, mismatch], message: `Field type ${node.type} is unavailable for this node.`,
    })
    if (field && !mismatch) registeredFields.set(node.id, field)
    const declared = field && !mismatch ? fieldType(field, node, diagnostics) : 'unknown'
    fieldTypes.set(node.id, declared)
    if (node.kind !== 'field' && node.kind !== 'repeat') continue
    const scope = repeat?.row ?? roots
    const item = node.kind === 'repeat' ? rowBinding(row) : undefined
    scope.set(node.key, {
      cells: [`${node.id}.value`, `${node.id}.visible`, `${node.id}.enabled`],
      ...(node.kind === 'field' && isRecord(node.props.optionsSource)
        && dynamicSource(node.props.optionsSource)
        && { labelCell: `${node.id}.options.source` }),
      get type(): ExprType { return item ? { kind: 'list', item: item.type } : declared },
      ...(item ? { item } : { field: true }),
    })
  }

  for (const location of locations) {
    const { node, parent, page, repeat, row } = location
    const context = nodeContext(location, base)
    const path = ['nodes', node.id]
    const id = node.id
    const field = node.kind === 'field' ? fieldTypes.get(id) ?? 'unknown' : 'unknown'
    const addNode = (name: string, suffix: Path, type: ExprType, source?: string | boolean, inputs?: readonly string[]): void => {
      add(`${id}.${name}`, [...path, ...suffix], context, type, source, inputs)
    }
    const visibility = [`${parent?.node.id ?? page.id}.visible`]
    addNode('visible', ['logic', 'visible'], 'boolean', node.logic?.visible ?? true, visibility)
    addNode('enabled', ['logic', 'enabled'], 'boolean', node.logic?.enabled ?? true, parent ? [`${parent.node.id}.enabled`] : [])
    addNode('required', ['logic', 'required'], 'boolean', node.logic?.required ?? false)
    addNode('readonly', ['logic', 'readonly'], 'boolean', node.logic?.readonly ?? false)
    if (typeof node.logic?.default === 'string') addNode('default', ['logic', 'default'], field, node.logic.default)
    const valueDependencies = [`${id}.visible`, `${id}.enabled`]
    if (node.logic?.default !== undefined) valueDependencies.push(`${id}.default`)
    const definition = node.kind === 'field' ? registeredFields.get(id) : undefined
    const properties = Object.entries(definition?.expressions ?? {}).flatMap(([pattern, type]) =>
      propExpressions(node.props, pattern).map(property => ({ ...property, type })))
    if (definition?.resolveValue) valueDependencies.push(...properties.map(({ name }) => `${id}.props.${name}`))
    if (node.kind === 'repeat') {
      if (typeof node.props.count === 'string') {
        addNode('count', ['props', 'count'], 'number', node.props.count)
        valueDependencies.push(`${id}.count`)
      }
      for (const item of row.values()) valueDependencies.push(...item.cells ?? [])
      const itemContext = new Map([...context, ['item', rowBinding(row)], ['index', { type: 'number' }]])
      if (repeat) itemContext.set('parent', rowBinding(repeat.row))
      for (const [key, scope] of [['itemLabel', itemContext], ['addLabel', context]] as const) {
        const text = textSchema.safeParse(node.props[key])
        if (text.success) addText(text.data, [...path, 'props', key], scope)
      }
    }
    const source = node.kind === 'field' && node.props.optionsSource
    const dynamic = isRecord(source) && dynamicSource(source)
    if (dynamic) valueDependencies.push(`${id}.options.source`)
    if (node.kind === 'field' || node.kind === 'repeat' || node.logic?.value !== undefined) {
      addNode('value', ['logic', 'value'], field, node.logic?.value, valueDependencies)
    }
    addTexts(node, path, context, 'label', 'description', 'help')
    if (typeof node.print?.hidden === 'string') {
      add(`${id}.printHidden`, [...path, 'print', 'hidden'], postSubmit(context), 'boolean', node.print.hidden)
    }
    addTexts(node.print, [...path, 'print'], postSubmit(context), 'label')
    for (const key of registeredFields.get(id)?.textTemplates ?? []) {
      if (!Object.hasOwn(node.props, key)) continue
      addText(textSchema.safeParse(node.props[key]).data, [...path, 'props', key], context)
    }
    if (node.kind !== 'field') continue

    addTexts(node, path, context, 'placeholder')
    for (const { name, path, type, source } of properties) addNode(`props.${name}`, ['props', ...path], type, source)
    const optionsDependencies: string[] = []
    const sourceDependencies: string[] = []
    if (typeof node.props.optionsFilter === 'string') {
      const option = record({ value: 'string', label: 'string' })
      add(`${id}.options.filter`, [...path, 'props', 'optionsFilter'], new Map([...context, ['option', option]]),
        'boolean', node.props.optionsFilter)
      optionsDependencies.push(`${id}.options.filter`)
    }
    if (isRecord(source) && source.kind === 'dataset' && typeof source.filter === 'string') {
      add(`${id}.options.source.filter`, [...path, 'props', 'optionsSource', 'filter'],
        new Map([...context, ['row', { type: 'record' }]]), 'boolean', source.filter)
      sourceDependencies.push(`${id}.options.source.filter`)
    }
    if (isRecord(source) && source.kind === 'dataSource' && isRecord(source.params)) {
      for (const [name, param] of Object.entries(source.params)) {
        if (typeof param !== 'string') continue
        addNode(`options.source.${name}`, ['props', 'optionsSource', 'params', name], 'unknown', param)
        sourceDependencies.push(`${id}.options.source.${name}`)
      }
    }
    if (dynamic) {
      addNode('options.source', ['props', 'optionsSource'], { kind: 'list', item: 'record' }, undefined, sourceDependencies)
      optionsDependencies.push(`${id}.options.source`)
    }
    if (Array.isArray(node.props.options) || isRecord(source) || optionsDependencies.length > 0) {
      addNode('options', ['props', 'options'], { kind: 'list', item: 'record' }, undefined, optionsDependencies)
    }
    for (const [index, validation] of (node.validations ?? []).entries()) {
      const suffix = ['validations', index]
      addNode(`validation.${index}.when`, [...suffix, 'when'], 'boolean', validation.when ?? true)
      const expressions = registry.validators?.get(validation.id)?.expressions
      for (const [name, parameter] of Object.entries(validation.params ?? {})) {
        if (isRecord(parameter) && typeof parameter.$expr === 'string') {
          const type = expressions && Object.hasOwn(expressions, name) ? expressions[name] : undefined
          addNode(`validation.${index}.params.${name}`, [...suffix, 'params', name, '$expr'], type ?? 'unknown', parameter.$expr)
        }
      }
      if (validation.id === 'core-validators/pattern') patternDiagnostics(validation.params, [...path, ...suffix, 'params', 'pattern'], diagnostics)
      addTexts(validation, [...path, ...suffix], context, 'message')
    }
  }

  const confirmation = (value: Confirmation, path: Path): void => {
    if (value.kind === 'redirect') addInline([...path, 'url'], submission, 'string', value.url)
    else {
      addTexts(value, path, submission, 'title', 'body')
    }
  }
  confirmation(schema.submit.confirmation, ['submit', 'confirmation'])
  for (const [index, rule] of (schema.submit.rules ?? []).entries()) {
    addInline(['submit', 'rules', index, 'when'], submission, 'boolean', rule.when)
    confirmation(rule.confirmation, ['submit', 'rules', index, 'confirmation'])
  }
  addTexts(schema.submit, ['submit'], base, 'buttonLabel')
  addTexts(schema.settings.limits, ['settings', 'limits'], base, 'closedMessage')
  for (const [index, status] of schema.settings.statuses.entries()) addTexts(status, ['settings', 'statuses', index], submission, 'label')
  addTexts(schema.print, ['print'], printScope, 'header', 'footer')

  const functions = new Map([...registry.functions].map(([name, definition]) =>
    [name, 'signature' in definition ? definition.signature : definition],
  ))
  const scope = (context: Bindings): ExpressionScope => ({ roots, context, functions })
  const references = options?.graph ? new Map<string, readonly string[]>() : undefined
  const dependencies = new Map<string, readonly string[]>()
  for (const [id, input] of definitions) {
    parseInput(input, diagnostics)
    const referenced = input.ast && input.ast.kind !== 'literal'
      ? inspectExpression(input.ast, scope(input.context), () => {}).dependencies : []
    if (referenced.length) references?.set(id, referenced)
    dependencies.set(id, referenced.length > 0 && input.inputs?.length
      ? [...new Set([...referenced, ...input.inputs])] : input.inputs?.length ? input.inputs : referenced)
  }
  const graph = orderCells(dependencies)
  for (const cycle of graph.cycles) {
    diagnostics.push({
      code: 'expr.cycle', severity: 'error', cycle, path: definitions.get(cycle[0] ?? '')?.path ?? [],
      message: cycle.join(' → '),
    })
  }

  const inspect = (input: Input, deps?: readonly string[]): AnalyzedExpression => {
    if (!input.ast) return summarize(input, input.expected, deps ?? [])
    if (typeof input.source === 'boolean') return summarize(input, 'boolean', deps ?? [], input.source)
    let datetimeExpressions: Set<Expression> | undefined
    const result = inspectExpression(input.ast, scope(input.context), issue => diagnostics.push({ ...issue, path: input.path }),
      (expression, type) => {
        if (type === 'datetime') (datetimeExpressions ??= new Set()).add(expression)
      })
    const issue = expectedType(result.binding.type, input.expected)
    if (issue) diagnostics.push({ ...issue, path: input.path })
    return {
      ...summarize(input, result.binding.type, deps ?? result.dependencies, result.binding.constant),
      ...(datetimeExpressions && { datetimeExpressions }),
    }
  }
  const cells = new Map<string, FormCell>()
  for (const id of graph.order) {
    const input = definitions.get(id)
    if (!input) continue
    const cell = inspect(input, dependencies.get(id) ?? [])
    types.set(id, cell.type)
    cells.set(id, { id, ...cell })
  }
  const inlineValues = new Map<Input, AnalyzedExpression>()
  for (const input of inline) {
    parseInput(input, diagnostics)
    inlineValues.set(input, inspect(input))
  }

  const hidden = new Set<string>()
  const pageVisibility = new Map<string, boolean | undefined>()
  const constantBoolean = (value: Literal['value'] | undefined): boolean | undefined => value === undefined ? undefined : value === true
  const nav = new Map<Page, readonly (boolean | undefined)[]>()
  for (const page of schema.pages) {
    const visible = constantBoolean(cells.get(`${page.id}.visible`)?.constant)
    pageVisibility.set(page.id, visible)
    if (visible === false) hidden.add(page.id)
    nav.set(page, (navRules.get(page) ?? []).map(input => constantBoolean(inlineValues.get(input)?.constant)))
  }
  diagnostics.push(...pageReachability(schema, pageVisibility, nav))
  for (const { node, parent, page } of locations) {
    if (constantBoolean(cells.get(`${node.id}.visible`)?.constant) === false || hidden.has(parent?.node.id ?? page.id)) {
      hidden.add(node.id)
      const required = cells.get(`${node.id}.required`)
      if (node.kind === 'field' && required?.source !== undefined && constantBoolean(required.constant) !== false) {
        diagnostics.push({ code: 'required.never_visible', severity: 'warning', path: required.path })
      }
    }
  }

  const analysis = { cells, inline: [...inlineValues.values()], order: [...cells.keys()], dependents: graph.dependents, types, diagnostics,
    ...(references && { references }) }
  return !references && diagnostics.some(issue => issue.severity === 'error') ? Err(diagnostics) : Ok(analysis)
}

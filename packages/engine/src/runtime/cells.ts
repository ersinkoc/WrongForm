import { v } from '@oxog/vld'
import { resolveText } from '@wrongform/schema'
import { propExpressions } from '../analysis/prop-expressions.js'
import type { ChoiceProps, FormSchema, FormValues, Node, NodeId, PageId } from '@wrongform/schema'
import type { AnalyzedExpression, EngineFieldDefinition, FormCell } from '../analysis/analyze-form.js'
import type { Expression } from '../expr/ast.js'
import { sameValue } from '../stdlib/logic.js'
import { isExprList, isExprRecord, readValue } from '../stdlib/types.js'
import type { ExprFunctionDef, ExprRecord, ExprValue } from '../stdlib/types.js'
import { EvaluationBudget } from './budget.js'
import { traceExpression } from './explain.js'
import type { CellExplanation } from './explain.js'
import type { ChangeSet, FormContext, FormEngineInput, FormState, NodeState, ValuePath } from './form-engine.js'
import { evaluateExpression } from './interpreter.js'
import type { EvaluationDiagnostic, EvaluationOptions, EvaluationResult, EvaluationScope } from './interpreter.js'
import { availableSelection, choiceLabel, choiceSettings, datasetOptions, dynamicSource, matchesRequest, optionListSchema } from './options.js'
import type { DatasetProjection, DatasetSource, OptionsRequest, OptionsSupply } from './options.js'
import type { RemoteEntry, RemoteRequest, RemoteResult } from './remote.js'
import { repeatCount, repeatLimits } from './repeat.js'
import type { ValidationField } from './validation.js'

type Values = Record<string, ExprValue>

interface ScopePlan {
  owner?: NodeId
  parent: ScopePlan | undefined
  nodes: NodePlan[]
  keys: Map<string, NodePlan>
  templates: Template[]
}

interface NodePlan {
  node: Node
  page: PageId
  parent: NodePlan | undefined
  scope: ScopePlan
  childScope?: ScopePlan
  limits?: ReturnType<typeof repeatLimits>
  field: EngineFieldDefinition | undefined
  props: Record<string, unknown>
  choice: ChoiceProps | undefined
}

interface Template {
  cell: FormCell
  scope: ScopePlan
  node: NodePlan | undefined
  name: string
}

interface Row {
  readonly id: number
  scope: ScopePlan
  parent: Row | undefined
  path: ValuePath
  index: number
  suffix: string
  input: ExprRecord
  stored: Values
  effective: Values
  repeats: Map<NodeId, RepeatState>
  defaults: Map<NodeId, EvaluationResult>
  prepared: boolean
  supplies: Map<NodeId, OptionsSupply>
  remote: Map<NodeId, Map<string, RemoteEntry>>
}

interface RepeatState {
  rows: Row[]
  active: number
}

interface ChangeBuffer {
  cells: Set<string>
  nodes: Set<string>
  values: Map<string, ValuePath>
  clearedOptions: Map<string, ValuePath>
}

interface CellEntry {
  value: ExprValue
  diagnostics: readonly EvaluationDiagnostic[]
  node: string | undefined
}

const EMPTY_CHANGES: ChangeSet = Object.freeze({
  cells: Object.freeze([]), nodes: Object.freeze([]), values: Object.freeze([]),
})

function newScope(parent?: ScopePlan): ScopePlan {
  return { parent, nodes: [], keys: new Map(), templates: [] }
}

const isPlain = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)

function jsonValue(value: unknown): ExprValue {
  const seen = new Set<object>()
  const walk = (item: unknown): ExprValue => {
    if (typeof item === 'string' || typeof item === 'boolean' || item === null) return item
    if (typeof item === 'number') return Number.isFinite(item) ? item : null
    if (typeof item !== 'object' || seen.has(item)) return null
    const proto = Object.getPrototypeOf(item) as unknown
    if (!Array.isArray(item) && proto !== Object.prototype && proto !== null) return null
    seen.add(item)
    const result: ExprValue = Array.isArray(item)
      ? item.map(walk)
      : Object.fromEntries(Object.entries(item).flatMap(([key, entry]) => entry === undefined ? [] : [[key, walk(entry)]]))
    seen.delete(item)
    return result
  }
  return walk(value)
}

function preserveHidden(stored: ExprRecord, resolved: ExprValue, next: unknown): unknown {
  if (next !== null && !isPlain(next)) return next
  const shown = isExprRecord(resolved) ? resolved : {}
  const out: Record<string, unknown> = next ? { ...next } : {}
  let kept = false
  for (const [key, item] of Object.entries(stored)) {
    if (!Object.hasOwn(shown, key)) {
      if (!Object.hasOwn(out, key)) { out[key] = item; kept = true }
    } else if (isExprRecord(item) && isExprRecord(shown[key])) {
      const sub = preserveHidden(item, shown[key], Object.hasOwn(out, key) ? out[key] : null)
      if (sub !== null) { out[key] = sub; kept = true }
    }
  }
  return next === null ? (kept ? out : null) : out
}

function copyValue(value: ExprValue): ExprValue {
  if (isExprList(value)) return value.map(copyValue)
  return isExprRecord(value) ? copyRecord(value) : value
}

function copyRecord(value: ExprRecord): Values {
  return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, copyValue(item)]))
}

function equalCellValue(a: ExprValue | undefined, b: ExprValue): boolean {
  return a !== undefined && sameValue(a, b)
}

function today(context: FormContext): ExprValue {
  if (!v.iso.datetime({ offset: true }).safeParse(context.now).success) return null
  try {
    const parts = new Intl.DateTimeFormat('en', {
      timeZone: context.timezone, calendar: 'iso8601', numberingSystem: 'latn',
      year: 'numeric', month: '2-digit', day: '2-digit',
    }).formatToParts(new Date(context.now))
    const date = new Map(parts.map(part => [part.type, part.value]))
    return `${date.get('year')?.padStart(4, '0')}-${date.get('month')}-${date.get('day')}`
  } catch {
    return null
  }
}

function makePlans(schema: FormSchema, root: ScopePlan, fields: FormEngineInput['registry']['fields']): Map<string, NodePlan> {
  const plans = new Map<string, NodePlan>()
  const pending: { id: NodeId; page: PageId; scope: ScopePlan; parent?: NodePlan }[] = []
  for (const page of [...schema.pages].reverse()) {
    for (const id of [...page.children].reverse()) pending.push({ id, page: page.id, scope: root })
  }
  for (let next = pending.pop(); next; next = pending.pop()) {
    const node = schema.nodes[next.id]
    if (!node || plans.has(node.id)) continue
    const field = fields.get(node.type)
    const parsed = field?.propsSchema?.safeParse(node.props)?.data
    // Field schemas accept record props. A draft analyzed without a props schema uses its original record.
    const props = parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? { ...parsed } : node.props
    const plan: NodePlan = { node, page: next.page, parent: next.parent, scope: next.scope, field, props, choice: choiceSettings(props) }
    plans.set(node.id, plan)
    next.scope.nodes.push(plan)
    if (node.kind === 'field' || node.kind === 'repeat') next.scope.keys.set(node.key, plan)
    if (node.kind === 'repeat') {
      plan.childScope = newScope(next.scope)
      plan.childScope.owner = node.id
      plan.limits = repeatLimits(props)
    }
    if (node.kind === 'repeat' || node.kind === 'section') {
      for (let index = node.children.length - 1; index >= 0; index--) {
        const id = node.children[index]
        if (id) pending.push({ id, page: next.page, scope: plan.childScope ?? next.scope, parent: plan })
      }
    }
  }
  return plans
}

function ancestor(row: Row, scope: ScopePlan): Row | undefined {
  for (let current: Row | undefined = row; current; current = current.parent) if (current.scope === scope) return current
}

function sharesScope(scope: ScopePlan, target: ScopePlan): boolean {
  for (let current: ScopePlan | undefined = scope; current; current = current.parent) if (current === target) return true
  return false
}

export class FormCells {
  #nextRowId = 0
  readonly #templates = new Map<string, Template>()
  readonly #order: Template[] = []
  readonly #active = new Map<ScopePlan, Set<Row>>()
  readonly #values = new Map<string, CellEntry>()
  readonly #rowViews = new WeakMap<ExprRecord, Row>()
  readonly #root: Row
  #vars: Values = {}
  readonly #context: ExprRecord
  readonly #functions = new Map<string, ExprFunctionDef>()
  #pending = new Map<Template, Set<Row>>()
  #budget = new EvaluationBudget()
  #changes: ChangeBuffer = { cells: new Set(), nodes: new Set(), values: new Map(), clearedOptions: new Map() }

  readonly #input: FormEngineInput

  constructor(input: FormEngineInput) {
    this.#input = input
    const rootScope = newScope()
    const plans = makePlans(input.schema, rootScope, input.registry.fields)
    for (const id of input.analysis.order) {
      const cell = input.analysis.cells.get(id)
      if (!cell) continue
      const node = cell.path[0] === 'nodes' && typeof cell.path[1] === 'string' ? plans.get(cell.path[1]) : undefined
      const scope = node?.scope ?? rootScope
      const template = { cell, node, scope, name: node ? id.slice(node.node.id.length + 1) : id }
      this.#templates.set(id, template)
      this.#order.push(template)
      scope.templates.push(template)
    }
    for (const [name, definition] of input.registry.functions) if ('impl' in definition) this.#functions.set(name, definition)
    const initial = jsonValue(input.initialValues)
    this.#root = this.#makeRow(rootScope, isExprRecord(initial) ? initial : {})
    this.#context = {
      now: input.context.now, today: today(input.context), form: { ...input.context.form, locale: input.context.locale },
      link: input.context.link ?? {}, session: input.context.session ?? {},
      submission: input.context.submission ?? null, page: input.context.page ?? null, pages: input.context.pages ?? null,
    }
    this.#rebuild()
    for (const entry of input.remote ?? []) {
      this.setRemote(entry.request.validatorId, entry.request.path, entry.result, entry.request)
    }
  }

  #makeRow(scope: ScopePlan, input: ExprRecord, parent?: Row): Row {
    return {
      id: this.#nextRowId++, scope, parent, input, path: [], index: 0, suffix: '', stored: {}, effective: {},
      repeats: new Map(), defaults: new Map(), prepared: false, supplies: new Map(), remote: new Map(),
    }
  }

  #normalize(plan: NodePlan, raw: unknown): ExprValue {
    try {
      return jsonValue(plan.field?.normalize ? plan.field.normalize(raw, plan.props, this.#input.registry.fieldData) : raw)
    } catch {
      return null
    }
  }

  #reset(): void {
    this.#changes = { cells: new Set(), nodes: new Set(), values: new Map(), clearedOptions: new Map() }
    this.#pending.clear()
    this.#budget = new EvaluationBudget()
  }

  #setStored(row: Row, key: string, value: ExprValue): void {
    const previous = readValue(row.stored, key)
    if (equalCellValue(previous, value)) return
    row.stored[key] = value
    const path = [...row.path, key]
    this.#changes.values.set(path.join('.'), path)
  }

  #addPending(template: Template, row: Row): void {
    const pending = this.#pending.get(template)
    if (pending) pending.add(row)
    else this.#pending.set(template, new Set([row]))
  }

  #enqueue(id: string, row: Row): void {
    const template = this.#templates.get(id)
    if (template) this.#addPending(template, row)
  }

  #markConsumers(id: string, producer: Row): void {
    for (const next of this.#input.analysis.dependents.get(id) ?? []) {
      const target = this.#templates.get(next)
      if (!target) continue
      if (target.scope === producer.scope) {
        this.#addPending(target, producer)
        continue
      }
      let common: Row | undefined = producer
      while (common && !sharesScope(target.scope, common.scope)) common = common.parent
      if (!common) continue
      if (common.scope === target.scope) {
        this.#addPending(target, common)
      } else {
        for (const row of this.#active.get(target.scope) ?? []) {
          if (ancestor(row, common.scope) === common) this.#addPending(target, row)
        }
      }
    }
  }

  #prepare(row: Row): void {
    if (row.prepared) return
    row.prepared = true
    for (const plan of row.scope.nodes) {
      const node = plan.node
      if (node.kind === 'field') {
        const value = readValue(row.input, node.key)
        if (value !== undefined && node.logic?.value === undefined) row.stored[node.key] = this.#normalize(plan, value)
      }
      if (node.kind === 'repeat' && plan.childScope && plan.limits) {
        const source = readValue(row.input, node.key)
        const rows = isExprList(source)
          ? source.slice(0, plan.limits.max).map(value => this.#makeRow(plan.childScope ?? row.scope, isExprRecord(value) ? value : {}, row))
          : []
        row.repeats.set(node.id, {
          rows, active: plan.limits.dynamic ? 0 : repeatCount(rows.length, plan.limits),
        })
      }
    }
  }

  #activate(row: Row, path: ValuePath, index = 0): boolean {
    if (row.parent && !this.#budget.spend(row.scope.templates.length + 1)) return false
    this.#prepare(row)
    const suffix = path.length ? `@${path.join('.')}` : ''
    if (row.suffix && row.suffix !== suffix) row.remote.clear()
    row.path = path
    row.index = index
    row.suffix = suffix
    this.#rowViews.set(row.effective, row)
    const active = this.#active.get(row.scope)
    if (active) active.add(row)
    else this.#active.set(row.scope, new Set([row]))
    for (const template of row.scope.templates) this.#addPending(template, row)
    for (const plan of row.scope.nodes) {
      if (plan.node.kind !== 'repeat' || !plan.childScope) continue
      const repeat = row.repeats.get(plan.node.id)
      if (!repeat) continue
      for (let item = 0; item < repeat.active; item++) {
        const child = repeat.rows[item] ?? this.#makeRow(plan.childScope, {}, row)
        repeat.rows[item] = child
        if (!this.#activate(child, [...path, plan.node.key, item], item)) {
          repeat.active = item
          break
        }
      }
    }
    return true
  }

  #deactivate(row: Row): void {
    this.#active.get(row.scope)?.delete(row)
    row.effective = {}
    for (const template of row.scope.templates) {
      const address = template.cell.id + row.suffix
      const previous = this.#values.get(address)
      this.#pending.get(template)?.delete(row)
      if (this.#values.delete(address)) {
        this.#changes.cells.add(address)
        if (previous?.node) this.#changes.nodes.add(previous.node)
      }
    }
    for (const repeat of row.repeats.values()) {
      for (const child of repeat.rows.slice(0, repeat.active)) this.#deactivate(child)
    }
  }

  #resize(row: Row, plan: NodePlan, state: RepeatState, count: number): number {
    if (plan.node.kind !== 'repeat' || !plan.childScope) return state.active
    const before = state.active
    const storedBefore = state.rows.length
    for (let index = count; index < before; index++) {
      const child = state.rows[index]
      if (child) this.#deactivate(child)
    }
    state.active = Math.min(before, count)
    while (state.active < count) {
      const index = state.active
      const child = state.rows[index] ?? this.#makeRow(plan.childScope, {}, row)
      if (!this.#activate(child, [...row.path, plan.node.key, index], index)) break
      state.rows[index] = child
      state.active++
    }
    if (state.rows.length !== storedBefore) {
      const path = [...row.path, plan.node.key]
      this.#changes.values.set(path.join('.'), path)
    }
    return state.active
  }

  evaluate(expression: AnalyzedExpression, row: Row = this.#root, extra?: ExprRecord, budget = new EvaluationBudget(), node?: NodeId,
    onStep?: EvaluationOptions['onStep']) {
    if (expression.ast?.kind === 'literal') {
      onStep?.(expression.ast, expression.ast.value)
      return { value: expression.ast.value, diagnostics: [] }
    }
    if (!expression.ast) return { value: null, diagnostics: [] }
    const options: EvaluationOptions = {
      values: this.#root.effective,
      context: {
        ...this.#context, var: this.#vars,
        ...(this.#input.registry.remoteValidators?.size && { remote: this.#remoteContext(row, node) }),
        ...(row.parent && { item: row.effective, index: row.index, parent: row.parent.parent ? row.parent.effective : null }),
        ...extra,
      },
      locale: this.#input.context.locale, budget, functions: this.#functions,
      typeOf: node => expression.datetimeExpressions?.has(node) ? 'datetime' : undefined,
      label: (reference, scope) => this.#label(reference, scope, budget),
      ...(onStep && { onStep }),
    }
    return evaluateExpression(expression.ast, options)
  }

  #referencePath(reference: Expression, scope: EvaluationScope, budget: EvaluationBudget): ValuePath | undefined {
    switch (reference.kind) {
      case 'ref': return [reference.name]
      case 'contextRef': {
        if (reference.name !== 'item' && reference.name !== 'parent') return
        const record = readValue(scope.context, reference.name)
        if (isExprRecord(record)) return this.#rowViews.get(record)?.path
        return
      }
      case 'member': {
        const parent = this.#referencePath(reference.object, scope, budget)
        return parent && [...parent, reference.property]
      }
      case 'index': {
        const parent = this.#referencePath(reference.object, scope, budget)
        if (!parent) return
        const key = evaluateExpression(reference.index, {
          ...scope, budget, locale: this.#input.context.locale, functions: this.#functions,
          label: (target, nested) => this.#label(target, nested, budget),
        }).value
        return typeof key === 'number' || typeof key === 'string' ? [...parent, key] : undefined
      }
      default: return
    }
  }

  #label(reference: Expression, scope: EvaluationScope, budget: EvaluationBudget): string | null {
    const path = this.#referencePath(reference, scope, budget)
    const field = path && this.#locate(path)
    if (!field || field.plan.node.kind !== 'field' || !field.plan.choice) return null
    const { plan, row } = field
    const source = plan.choice?.optionsSource
    const choices = dynamicSource(source) ? this.#sourceOptions(plan, row) : plan.choice?.options
    return choiceLabel(this.#getCell(`${plan.node.id}.value`, row), choices ?? [],
      this.#input.context.locale, this.#input.schema.settings.defaultLocale)
  }

  #optionRequest(plan: NodePlan, row: Row): OptionsRequest | undefined {
    const source = plan.choice?.optionsSource
    if (source?.kind === 'dataset') return { kind: 'dataset', key: source.datasetKey }
    if (source?.kind === 'dataSource') return {
      kind: 'dataSource', id: source.id,
      params: Object.fromEntries(Object.keys(source.params).map(name => [
        name, copyValue(this.#getCell(`${plan.node.id}.options.source.${name}`, row)),
      ])),
    }
  }

  getOptionsRequest(path: ValuePath): OptionsRequest | undefined {
    const target = this.#locate(path)
    return target && this.#optionRequest(target.plan, target.row)
  }

  #projectDatasetOptions(source: DatasetSource, rows: readonly ExprRecord[], plan: NodePlan, row: Row,
    budget: EvaluationBudget, diagnostics?: EvaluationDiagnostic[]) {
    const id = plan.node.id
    const filter = this.#templates.get(`${id}.options.source.filter`)?.cell
    return datasetOptions(source, rows, this.#input.schema.settings.defaultLocale, item => {
      if (!filter) return true
      const result = this.evaluate(filter, row, { row: item }, budget, id)
      diagnostics?.push(...result.diagnostics)
      return result.value === true
    }, budget)
  }

  prepareDataSourceOptions(path: ValuePath): Extract<OptionsRequest, { kind: 'dataSource' }> | undefined {
    const target = this.#locate(path)
    if (!target) return
    const { plan, row } = target
    const { id } = plan.node
    if (!this.#usable(id, row)) return
    const request = this.#optionRequest(plan, row)
    return request?.kind === 'dataSource' ? request : undefined
  }

  prepareDatasetOptions(path: ValuePath): DatasetProjection | undefined {
    const target = this.#locate(path)
    if (!target) return
    const { plan, row } = target
    const { id } = plan.node
    const source = plan.choice?.optionsSource
    if (source?.kind !== 'dataset' || !this.#usable(id, row)) return
    const value = this.#getCell(`${id}.value`, row)
    const entries = isExprList(value) ? value : value === null ? [] : [value]
    const selected = entries.filter(item => typeof item === 'string')
    const budget = new EvaluationBudget()
    return {
      source: { ...source }, selected, validSelection: entries.length === selected.length,
      project: rows => {
        const options = this.#projectDatasetOptions(source, rows.map(jsonValue).filter(isExprRecord), plan, row, budget)
        return budget.exhausted ? null : options
      },
    }
  }

  setOptions(path: ValuePath, supply: OptionsSupply): ChangeSet {
    const target = this.#locate(path)
    if (!target) return EMPTY_CHANGES
    const { row, plan } = target
    const request = this.#optionRequest(plan, row)
    if (!request || !matchesRequest(request, supply)) return EMPTY_CHANGES
    if ('rows' in supply) {
      const rows = jsonValue(supply.rows)
      if (!isExprList(rows)) return EMPTY_CHANGES
      row.supplies.set(plan.node.id, { kind: 'dataset', key: supply.key, rows: rows.filter(isExprRecord) })
    } else {
      const parsed = optionListSchema.safeParse(supply.options)
      if (!parsed.success) return EMPTY_CHANGES
      row.supplies.set(plan.node.id, { ...request, options: parsed.data })
    }
    this.#reset()
    this.#enqueue(`${plan.node.id}.options.source`, row)
    this.#run()
    return this.#changeSet()
  }

  #evaluateOptions(plan: NodePlan, row: Row, sourceOnly: boolean): EvaluationResult {
    const diagnostics: EvaluationDiagnostic[] = []
    const id = plan.node.id
    const config = plan.choice
    const source = config?.optionsSource
    let options = config?.options ?? []
    const test = (expressionId: string, extra: ExprRecord): boolean => {
      const expression = this.#templates.get(expressionId)?.cell
      if (!expression) return true
      const result = this.evaluate(expression, row, extra, this.#budget, id)
      diagnostics.push(...result.diagnostics)
      return result.value === true
    }
    if (sourceOnly) {
      const request = this.#optionRequest(plan, row)
      const supply = row.supplies.get(id)
      if (!request || !supply || !matchesRequest(request, supply)) return { value: null, diagnostics }
      if (source?.kind === 'dataset' && 'rows' in supply) {
        options = this.#projectDatasetOptions(source, supply.rows, plan, row, this.#budget, diagnostics)
      } else if ('options' in supply) {
        options = [...supply.options]
      }
    } else {
      if (dynamicSource(source)) {
        const available = this.#sourceOptions(plan, row)
        if (!available) return { value: null, diagnostics }
        options = available
      }
      if (config?.optionsFilter !== undefined) options = options.filter(option => this.#budget.spend() && test(
        `${id}.options.filter`,
        { option: { value: option.value, label: resolveText(option.label, this.#input.context.locale, this.#input.schema.settings.defaultLocale) } },
      ))
    }
    return { value: this.#budget.exhausted ? null : jsonValue(options), diagnostics }
  }

  #remoteRequest(plan: NodePlan, row: Row, validatorId: string): RemoteRequest | undefined {
    if (plan.node.kind !== 'field' || !this.#input.registry.remoteValidators?.has(validatorId)) return
    const index = plan.node.validations?.findIndex(rule => rule.id === validatorId) ?? -1
    const rule = plan.node.validations?.[index]
    const id = plan.node.id
    if (!rule || this.#getCell(`${id}.validation.${index}.when`, row) !== true || !this.#usable(id, row)) return
    return {
      validatorId, path: [...row.path, plan.node.key], value: copyValue(this.#getCell(`${id}.value`, row)),
      params: Object.fromEntries(Object.entries(rule.params ?? {}).map(([key, raw]) => [
        key, raw !== null && typeof raw === 'object' && '$expr' in raw && typeof raw.$expr === 'string'
          ? copyValue(this.#getCell(`${id}.validation.${index}.params.${key}`, row)) : jsonValue(raw),
      ])),
    }
  }

  getRemoteRequest(validatorId: string, path: ValuePath): RemoteRequest | undefined {
    const target = this.#locate(path)
    return target && this.#remoteRequest(target.plan, target.row, validatorId)
  }

  setRemote(validatorId: string, path: ValuePath, result: RemoteResult, original?: RemoteRequest): ChangeSet {
    const target = this.#locate(path)
    if (!target) return EMPTY_CHANGES
    const { row, plan } = target
    const request = this.#remoteRequest(plan, row, validatorId)
    if (!request || original && !this.#sameRequest(original, request)) return EMPTY_CHANGES
    const data = jsonValue(result.data)
    const entries = row.remote.get(plan.node.id) ?? new Map<string, RemoteEntry>()
    entries.set(validatorId, { request, result: { ...result, data: isExprRecord(data) ? data : null } })
    row.remote.set(plan.node.id, entries)
    this.#reset()
    this.#changes.nodes.add(plan.node.id + row.suffix)
    this.#markConsumers('$remote', row)
    this.#run()
    return this.#changeSet()
  }

  #sameRequest(first: RemoteRequest, second: RemoteRequest): boolean {
    return first.validatorId === second.validatorId && sameValue(first.path, second.path)
      && sameValue(first.params, second.params) && sameValue(first.value, second.value)
  }

  #remoteContext(row: Row, owner?: NodeId): ExprRecord {
    const result = new Map<string, ExprValue>()
    for (let current: Row | undefined = row; current; current = current.parent) {
      const local = new Map<string, ExprValue>()
      for (const [id, entries] of current.remote) for (const [validator, { result: entry }] of entries) {
        const name = validator.split('/').at(-1) ?? validator
        const value = { status: entry.status, valid: entry.valid, data: entry.data }
        if (!local.has(name)) local.set(name, value)
        else local.set(name, null)
        if (current === row && id === owner) result.set(name, value)
      }
      for (const [name, value] of local) if (!result.has(name)) result.set(name, value)
    }
    return Object.fromEntries(result)
  }

  #invalidateRemote(plan: NodePlan, row: Row): void {
    const entries = row.remote.get(plan.node.id)
    if (!entries?.size) return
    for (const [id, entry] of entries) {
      const current = this.#remoteRequest(plan, row, id)
      if (!current || !this.#sameRequest(entry.request, current)) {
        entries.delete(id)
        this.#changes.nodes.add(plan.node.id + row.suffix)
        this.#markConsumers('$remote', row)
      }
    }
  }

  evaluateAt(expression: AnalyzedExpression, path?: ValuePath): ExprValue {
    if (!path?.length) return this.evaluate(expression).value
    const index = path.at(-1)
    const location = this.#locate(typeof index === 'number' ? path.slice(0, -1) : path)
    const row = location && typeof index === 'number'
      ? (index < (location.row.repeats.get(location.plan.node.id)?.active ?? 0)
        ? location.row.repeats.get(location.plan.node.id)?.rows[index] : undefined)
      : location?.row
    return row ? this.evaluate(expression, row).value : null
  }

  isPageVisible(page: PageId): boolean {
    return this.#getCell(`${page}.visible`, this.#root) === true
  }

  exhausted(): boolean {
    return this.#budget.exhausted
  }

  recalculate(): ChangeSet {
    return this.#rebuild()
  }

  #expressionProps(node: Node, field: EngineFieldDefinition | undefined, row: Row): ExprRecord {
    return Object.fromEntries(Object.keys(field?.expressions ?? {}).flatMap(key =>
      key.includes('*') ? propExpressions(node.props, key).map(({ name }) => name) : [key],
    ).map(key => [key, copyValue(this.#getCell(`${node.id}.props.${key}`, row))]))
  }

  #resolve(plan: NodePlan, value: ExprValue, row: Row): ExprValue {
    const { field, node, props } = plan
    if (value === null || !field?.resolveValue) return value
    try {
      return jsonValue(field.resolveValue(copyValue(value), props, this.#expressionProps(node, field, row)))
    } catch {
      return null
    }
  }

  /** Controls edit the resolved value. Keep the stored members that they could not see. */
  #restoreHidden(plan: NodePlan, value: unknown, row: Row, key: string): unknown {
    const stored = readValue(row.stored, key)
    if (!plan.field?.resolveValue || !isExprRecord(stored)) return value
    return preserveHidden(stored, this.#resolve(plan, stored, row), value)
  }

  #siblingValues(id: NodeId, row: Row): readonly ExprValue[] {
    const owner = row.scope.owner
    const repeat = owner && row.parent?.repeats.get(owner)
    if (!repeat) return []
    const values: ExprValue[] = []
    for (let index = 0; index < repeat.active; index++) {
      const other = repeat.rows[index]
      if (other && other !== row && this.#usable(id, other)) {
        values.push(copyValue(this.#getCell(`${id}.value`, other)))
      }
    }
    return values
  }

  *fields(): Iterable<ValidationField> {
    for (const [scope, rows] of this.#active) for (const row of rows) for (const plan of scope.nodes) {
      const { node, page, field, props } = plan
      if (node.kind !== 'field') continue
      const cell = (name: string): ExprValue => this.#getCell(`${node.id}.${name}`, row)
      const path = [...row.path, node.key]
      yield {
        id: node.id + row.suffix, node, page, path, value: cell('value'), cell,
        visible: cell('visible') === true, enabled: cell('enabled') === true, required: cell('required') === true,
        definition: field, props,
        optionsPending: !plan.choice?.allowOther && this.#optionRequest(plan, row) !== undefined && cell('options.source') === null,
        remote: id => {
          const entry = row.remote.get(node.id)?.get(id)
          const request = entry && this.#remoteRequest(plan, row, id)
          return entry && request && this.#sameRequest(entry.request, request) ? entry.result : undefined
        },
        context: {
          locale: this.#input.context.locale, now: this.#input.context.now, path,
          expressionProps: this.#expressionProps(node, field, row),
          ...(row.parent && { siblingValues: () => this.#siblingValues(node.id, row) }),
          ...(this.#input.registry.fieldData && { fieldData: this.#input.registry.fieldData }),
        },
      }
    }
  }

  project(pages: ReadonlySet<PageId>, values: ReadonlyMap<string, FormValues[string]>, row = this.#root): FormValues {
    const record: FormValues = {}
    for (const { node, page } of row.scope.nodes) {
      if (!pages.has(page)) continue
      if (node.kind === 'field') {
        const value = values.get(node.id + row.suffix)
        if (value !== undefined) record[node.key] = value
      }
      if (node.kind === 'repeat' && this.#usable(node.id, row)) {
        const repeat = row.repeats.get(node.id)
        if (repeat) record[node.key] = repeat.rows.slice(0, repeat.active).map(child => this.project(pages, values, child))
      }
    }
    return record
  }

  #usable(id: NodeId, row: Row): boolean {
    return this.#getCell(`${id}.visible`, row) === true && this.#getCell(`${id}.enabled`, row) === true
  }

  #sourceOptions(plan: NodePlan, row: Row) {
    return optionListSchema.safeParse(this.#getCell(`${plan.node.id}.options.source`, row)).data
  }

  #getCell(id: string, row: Row): ExprValue {
    return this.#values.get(id + row.suffix)?.value ?? null
  }

  explain(address: string): CellExplanation | undefined {
    const entry = this.#values.get(address)
    if (!entry) return
    const rootTemplate = this.#templates.get(address)
    const end = rootTemplate ? -1 : address.lastIndexOf('@')
    const template = rootTemplate ?? (end < 0 ? undefined : this.#templates.get(address.slice(0, end)))
    if (!template) return
    const suffix = end < 0 ? '' : address.slice(end)
    const row = Array.from(this.#active.get(template.scope) ?? []).find(candidate => candidate.suffix === suffix)
    if (!row) return
    const { cell, name, node } = template
    const trace = cell.ast && name !== 'default' && name !== 'options.filter' && name !== 'options.source.filter'
      && !entry.diagnostics.some(diagnostic => diagnostic.code === 'engine.budget_exceeded')
      ? traceExpression(cell.ast, observe => {
        this.evaluate(cell, row, undefined, new EvaluationBudget(), node?.node.id, observe)
      }, copyValue) : undefined
    return {
      address, path: [...cell.path], value: copyValue(entry.value),
      ...(cell.source !== undefined && { source: cell.source }),
      dependencies: this.#explanationDependencies(cell, row),
      diagnostics: entry.diagnostics.map(diagnostic => ({ ...diagnostic })),
      ...(trace && { trace }),
    }
  }

  #explanationDependencies(cell: FormCell, row: Row): CellExplanation['dependencies'] {
    return cell.dependencies.flatMap(id => {
      const dependency = this.#templates.get(id)
      if (!dependency) return []
      const parent = ancestor(row, dependency.scope)
      const rows = parent ? [parent]
        : [...this.#active.get(dependency.scope) ?? []].filter(candidate => ancestor(candidate, row.scope) === row)
      return rows.flatMap(candidate => {
        const address = id + candidate.suffix
        const entry = this.#values.get(address)
        return entry ? [{ address, value: copyValue(entry.value) }] : []
      })
    })
  }

  #valueOf(template: Template, row: Row): CellEntry {
    const { cell, node: plan, name } = template
    if (this.#budget.exhausted) {
      if (plan?.node.kind === 'field' || plan?.node.kind === 'repeat') {
        if (name === 'value') row.effective[plan.node.key] = null
      }
      if (name.startsWith('$var.')) this.#vars[name.slice(5)] = null
      return { value: null, diagnostics: [{ code: 'engine.budget_exceeded' }], node: plan && plan.node.id + row.suffix }
    }
    const node = plan?.node
    const evaluated = name === 'default' && node?.kind === 'field' && plan
      ? this.#defaultValue(cell, plan, row)
      : plan && (name === 'options.source' || name === 'options')
        ? this.#evaluateOptions(plan, row, name === 'options.source')
        : name === 'options.filter' || name === 'options.source.filter'
          ? { value: null, diagnostics: [] }
          : this.evaluate(cell, row, undefined, this.#budget, node?.id)
    let value = evaluated.value
    if (node && plan) {
      const state = row.repeats.get(node.id)
      if (name === 'count' && state && plan.limits && !this.#budget.exhausted) {
        value = this.#resize(row, plan, state, repeatCount(value, plan.limits))
      }
      const { parent } = plan
      if (name === 'visible' || name === 'enabled' && parent) {
        value = value === true && (parent
          ? this.#getCell(`${parent.node.id}.${name}`, ancestor(row, parent.scope) ?? row) === true
          : this.isPageVisible(plan.page))
      }
      if (name === 'value') {
        if (node.kind === 'field') {
          if (node.logic?.value !== undefined) this.#setStored(row, node.key, this.#normalize(plan, value))
          value = this.#resolve(plan, readValue(row.stored, node.key) ?? null, row)
          if (value !== null && plan.choice && !plan.choice.allowOther && node.logic?.value === undefined
            && dynamicSource(plan.choice.optionsSource)) {
            const options = this.#sourceOptions(plan, row)
            if (options) {
              const selection = availableSelection(value, options)
              if (!sameValue(selection, value)) {
                this.#setStored(row, node.key, selection)
                const path = [...row.path, node.key]
                this.#changes.clearedOptions.set(path.join('.'), path)
                value = selection
              }
            }
          }
        } else if (state) {
          value = state.rows.slice(0, state.active).map(child => {
            const view = { ...child.effective }
            this.#rowViews.set(view, child)
            return view
          })
        }
        if (!this.#usable(node.id, row)) value = null
        if (node.kind === 'field' || node.kind === 'repeat') row.effective[node.key] = value
      }
    }
    if (name.startsWith('$var.')) this.#vars[name.slice(5)] = value
    return { ...evaluated, value, node: node && node.id + row.suffix }
  }

  #defaultValue(cell: FormCell, plan: NodePlan, row: Row) {
    if (plan.node.kind !== 'field') return { value: null, diagnostics: [] }
    const { id, key } = plan.node
    const cached = row.defaults.get(id)
    if (cached) return cached
    const stored = Object.hasOwn(row.stored, key)
    const evaluated = stored ? { value: null, diagnostics: [] } : this.evaluate(cell, row, undefined, this.#budget)
    if (!this.#budget.exhausted) {
      row.defaults.set(id, evaluated)
      if (!stored) this.#setStored(row, key, this.#normalize(plan, evaluated.value))
    }
    return evaluated
  }

  #run(previous = this.#values): void {
    while (this.#pending.size) for (const template of this.#order) {
      const pending = this.#pending.get(template)
      if (!pending) continue
      this.#pending.delete(template)
      for (const row of pending) {
        const address = template.cell.id + row.suffix
        const before = previous.get(address)
        const result = this.#valueOf(template, row)
        this.#values.set(address, result)
        const changed = !before || !equalCellValue(before.value, result.value)
        const diagnosticChanged = before?.diagnostics.length !== result.diagnostics.length
          || result.diagnostics.some((diagnostic, index) => {
            const prior = before?.diagnostics[index]
            return prior?.code !== diagnostic.code || prior.function !== diagnostic.function
          })
        if (changed || diagnosticChanged) {
          this.#changes.cells.add(address)
          if (result.node) this.#changes.nodes.add(result.node)
        }
        if (changed && row.remote.size && template.node && (template.name === 'value' || template.name === 'visible'
          || template.name === 'enabled' || template.name.startsWith('validation.'))) {
          this.#invalidateRemote(template.node, row)
        }
        if (changed || this.#budget.exhausted || template.name === 'options.filter' || template.name === 'options.source.filter') {
          this.#markConsumers(template.cell.id, row)
        }
      }
    }
  }

  #changeSet(): ChangeSet {
    return {
      cells: [...this.#changes.cells], nodes: [...this.#changes.nodes], values: [...this.#changes.values.values()],
      ...(this.#changes.clearedOptions.size && { clearedOptions: [...this.#changes.clearedOptions.values()] }),
    }
  }

  #rebuild(path?: ValuePath): ChangeSet {
    const before = new Map(this.#values)
    this.#reset()
    this.#vars = {}
    this.#values.clear()
    for (const rows of this.#active.values()) for (const row of rows) row.effective = {}
    this.#active.clear()
    if (path) this.#changes.values.set(path.join('.'), path)
    this.#activate(this.#root, [])
    this.#run(before)
    for (const [id, cell] of before) if (!this.#values.has(id)) {
      this.#changes.cells.add(id)
      if (cell.node) this.#changes.nodes.add(cell.node)
    }
    return this.#changeSet()
  }

  #locate(path: ValuePath): { row: Row; plan: NodePlan } | undefined {
    let row = this.#root
    for (let position = 0; position < path.length; position += 2) {
      const key = path[position]
      if (typeof key !== 'string') return
      const plan = row.scope.keys.get(key)
      if (!plan) return
      if (position === path.length - 1) return { row, plan }
      const index = path[position + 1]
      const repeat = row.repeats.get(plan.node.id)
      if (!repeat || typeof index !== 'number' || !Number.isSafeInteger(index) || index < 0 || index >= repeat.active) return
      const child = repeat.rows[index]
      if (!child) return
      row = child
    }
  }

  setValue(path: ValuePath, value: unknown): ChangeSet {
    const target = this.#locate(path)
    if (!target || target.plan.node.kind !== 'field') return EMPTY_CHANGES
    const { row, plan } = target
    const node = target.plan.node
    if (node.logic?.value !== undefined || this.#getCell(`${node.id}.readonly`, row) === true) return EMPTY_CHANGES
    this.#reset()
    this.#setStored(row, node.key, this.#normalize(plan, this.#restoreHidden(plan, value, row, node.key)))
    if (!this.#changes.values.size) return EMPTY_CHANGES
    this.#enqueue(`${node.id}.value`, row)
    this.#run()
    return this.#changeSet()
  }

  getRepeatItemKeys(path: ValuePath): readonly number[] {
    const target = this.#locate(path)
    const repeat = target?.row.repeats.get(target.plan.node.id)
    return repeat?.rows.slice(0, repeat.active).map(row => row.id) ?? []
  }

  editRepeat(path: ValuePath, action: 'add' | 'remove' | 'move', at?: number, to?: number): ChangeSet {
    const target = this.#locate(path)
    if (!target || !target.plan.childScope || !target.plan.limits || target.plan.limits.dynamic) return EMPTY_CHANGES
    const { row, plan } = target
    const repeat = row.repeats.get(plan.node.id)
    if (!repeat || !plan.limits || !plan.childScope) return EMPTY_CHANGES
    const index = at ?? repeat.active
    if (!Number.isSafeInteger(index) || index < 0 || index > repeat.active) return EMPTY_CHANGES
    if (action === 'add' && repeat.active < plan.limits.max) {
      repeat.rows.splice(index, 0, this.#makeRow(plan.childScope, {}, row))
      repeat.active++
    } else if (action === 'remove' && index < repeat.active && repeat.active > plan.limits.min) {
      repeat.rows.splice(index, 1)
      repeat.active--
    } else if (action === 'move' && index < repeat.active && to !== undefined && Number.isSafeInteger(to)
      && to >= 0 && to < repeat.active && index !== to) {
      const selected = repeat.rows.splice(index, 1)
      repeat.rows.splice(to, 0, ...selected)
    } else return EMPTY_CHANGES
    return this.#rebuild(path)
  }

  #stored(row: Row): ExprRecord {
    if (!row.prepared) return { ...row.input }
    const values = { ...row.stored }
    for (const plan of row.scope.nodes) if (plan.node.kind === 'repeat') {
      const state = row.repeats.get(plan.node.id)
      if (state) values[plan.node.key] = state.rows.map(child => this.#stored(child))
    }
    return values
  }

  getState(): FormState {
    const nodes = new Map<string, NodeState>()
    for (const [scope, rows] of this.#active) for (const row of rows) for (const { node, field } of scope.nodes) {
      const state = (name: string): ExprValue => this.#getCell(`${node.id}.${name}`, row)
      const options = optionListSchema.safeParse(state('options')).data
      nodes.set(node.id + row.suffix, {
        visible: state('visible') === true, enabled: state('enabled') === true, required: state('required') === true,
        readonly: node.logic?.value !== undefined || state('readonly') === true, value: copyValue(state('value')), issues: [],
        ...(typeof node.print?.hidden === 'string' && { printHidden: state('printHidden') === true }),
        ...(options && { options }),
        ...(field?.expressions && { expressionProps: this.#expressionProps(node, field, row) }),
      })
    }
    const diagnostics = [...this.#values].flatMap(([cell, value]) => value.diagnostics.map(issue => ({ ...issue, cell })))
    const remote: RemoteEntry[] = []
    for (const rows of this.#active.values()) for (const row of rows) {
      for (const entries of row.remote.values()) for (const entry of entries.values()) {
        const { request, result } = entry
        remote.push({
          request: { ...request, path: [...request.path], value: copyValue(request.value), params: copyRecord(request.params) },
          result: { ...result, data: result.data && copyRecord(result.data) },
        })
      }
    }
    return {
      values: copyRecord(this.#stored(this.#root)),
      nodes,
      cells: new Map([...this.#values].map(([id, cell]) => [id, copyValue(cell.value)])),
      pages: new Map(this.#input.schema.pages.map(page => [
        page.id, { visible: this.isPageVisible(page.id), visited: false },
      ])),
      vars: copyRecord(this.#vars),
      remote,
      diagnostics,
    }
  }
}

import { v } from '@oxog/vld'
import { optionSchema, resolveText } from '@wrongform/schema'
import type { FormSchema, FormValues, Node, NodeId, PageId } from '@wrongform/schema'
import type { AnalyzedExpression, EngineFieldDefinition, FormCell } from '../analysis/analyze-form.js'
import type { Expression } from '../expr/ast.js'
import { sameValue } from '../stdlib/logic.js'
import { isExprList, isExprRecord } from '../stdlib/types.js'
import type { ExprFunctionDef, ExprRecord, ExprValue } from '../stdlib/types.js'
import { EvaluationBudget } from './budget.js'
import type { ChangeSet, FormContext, FormEngineInput, FormState, NodeState, ValuePath } from './form-engine.js'
import { evaluateExpression } from './interpreter.js'
import type { EvaluationDiagnostic, EvaluationOptions, EvaluationResult } from './interpreter.js'
import { repeatCount, repeatLimits } from './repeat.js'
import { effectiveValue, effectiveVisibility } from './visibility.js'
import type { ValidationField } from './validation.js'

type Values = Record<string, ExprValue>
const exprValue: v.Schema<ExprValue, unknown, unknown> = v.union([
  v.null(), v.boolean(), v.number().finite(), v.string(),
  v.array(v.lazy(() => exprValue)), v.record(v.lazy(() => exprValue)),
])

interface ScopePlan {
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
}

interface Template {
  cell: FormCell
  scope: ScopePlan
  node: NodePlan | undefined
  name: string
}

interface Row {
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
}

interface RepeatState {
  rows: Row[]
  active: number
}

interface ChangeBuffer {
  cells: Set<string>
  nodes: Set<string>
  values: Map<string, ValuePath>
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

function jsonValue(value: unknown): ExprValue {
  if (typeof value === 'string' || typeof value === 'boolean' || value === null) return value
  if (typeof value === 'number') return Number.isFinite(value) ? value : null
  try {
    return exprValue.safeParse(value).data ?? null
  } catch {
    return null
  }
}

function copyValue(value: ExprValue): ExprValue {
  if (isExprList(value)) return value.map(copyValue)
  if (isExprRecord(value)) return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, copyValue(item)]))
  return value
}

function readValue(values: ExprRecord, key: string): ExprValue | undefined {
  return Object.hasOwn(values, key) ? values[key] : undefined
}

function normalize(plan: NodePlan, raw: unknown): ExprValue {
  try {
    return jsonValue(plan.field?.normalize ? plan.field.normalize(raw, plan.props) : raw)
  } catch {
    return null
  }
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
    const plan: NodePlan = { node, page: next.page, parent: next.parent, scope: next.scope, field, props }
    plans.set(node.id, plan)
    next.scope.nodes.push(plan)
    if (node.kind === 'field' || node.kind === 'repeat') next.scope.keys.set(node.key, plan)
    if (node.kind === 'repeat') {
      plan.childScope = newScope(next.scope)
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

function makeRow(scope: ScopePlan, input: ExprRecord, parent?: Row): Row {
  return {
    scope, parent, input, path: [], index: 0, suffix: '', stored: {}, effective: {},
    repeats: new Map(), defaults: new Map(), prepared: false,
  }
}

function ancestor(row: Row, scope: ScopePlan): Row | undefined {
  for (let current: Row | undefined = row; current; current = current.parent) if (current.scope === scope) return current
}

function sharesScope(scope: ScopePlan, target: ScopePlan): boolean {
  for (let current: ScopePlan | undefined = scope; current; current = current.parent) if (current === target) return true
  return false
}

export class FormCells {
  private readonly templates = new Map<string, Template>()
  private readonly order: Template[] = []
  private readonly active = new Map<ScopePlan, Set<Row>>()
  private readonly values = new Map<string, CellEntry>()
  private readonly root: Row
  private vars: Values = {}
  private readonly context: ExprRecord
  private readonly functions = new Map<string, ExprFunctionDef>()
  private pending = new Map<Template, Set<Row>>()
  private budget = new EvaluationBudget()
  private changes: ChangeBuffer = { cells: new Set(), nodes: new Set(), values: new Map() }

  constructor(private readonly input: FormEngineInput) {
    const rootScope = newScope()
    const plans = makePlans(input.schema, rootScope, input.registry.fields)
    for (const id of input.analysis.order) {
      const cell = input.analysis.cells.get(id)
      if (!cell) continue
      const node = cell.path[0] === 'nodes' && typeof cell.path[1] === 'string' ? plans.get(cell.path[1]) : undefined
      const scope = node?.scope ?? rootScope
      const template = { cell, node, scope, name: node ? id.slice(node.node.id.length + 1) : id }
      this.templates.set(id, template)
      this.order.push(template)
      scope.templates.push(template)
    }
    for (const [name, definition] of input.registry.functions) if ('impl' in definition) this.functions.set(name, definition)
    const initial = jsonValue(input.initialValues)
    this.root = makeRow(rootScope, isExprRecord(initial) ? initial : {})
    this.context = {
      now: input.context.now, today: today(input.context), form: { ...input.context.form, locale: input.context.locale },
      link: input.context.link ?? {}, session: input.context.session ?? {},
      submission: input.context.submission ?? null, page: input.context.page ?? null, pages: input.context.pages ?? null,
    }
    this.rebuild()
  }

  private reset(): void {
    this.changes = { cells: new Set(), nodes: new Set(), values: new Map() }
    this.pending.clear()
    this.budget = new EvaluationBudget()
  }

  private setStored(row: Row, key: string, value: ExprValue): void {
    const previous = readValue(row.stored, key)
    if (previous !== undefined && sameValue(previous, value)) return
    row.stored[key] = value
    const path = [...row.path, key]
    this.changes.values.set(path.join('.'), path)
  }

  private addPending(template: Template, row: Row): void {
    const pending = this.pending.get(template)
    if (pending) pending.add(row)
    else this.pending.set(template, new Set([row]))
  }

  private enqueue(id: string, row: Row): void {
    const template = this.templates.get(id)
    if (template) this.addPending(template, row)
  }

  private markConsumers(id: string, producer: Row): void {
    for (const next of this.input.analysis.dependents.get(id) ?? []) {
      const target = this.templates.get(next)
      if (!target) continue
      let common: Row | undefined = producer
      while (common && !sharesScope(target.scope, common.scope)) common = common.parent
      if (!common) continue
      if (common.scope === target.scope) {
        this.addPending(target, common)
      } else {
        for (const row of this.active.get(target.scope) ?? []) {
          if (ancestor(row, common.scope) === common) this.addPending(target, row)
        }
      }
    }
  }

  private prepare(row: Row): void {
    if (row.prepared) return
    row.prepared = true
    for (const plan of row.scope.nodes) {
      const node = plan.node
      if (node.kind === 'field') {
        const value = readValue(row.input, node.key)
        if (value !== undefined && node.logic?.value === undefined) row.stored[node.key] = normalize(plan, value)
      }
      if (node.kind === 'repeat' && plan.childScope && plan.limits) {
        const source = readValue(row.input, node.key)
        const rows = isExprList(source)
          ? source.slice(0, plan.limits.max).map(value => makeRow(plan.childScope ?? row.scope, isExprRecord(value) ? value : {}, row))
          : []
        row.repeats.set(node.id, {
          rows, active: plan.limits.dynamic ? 0 : repeatCount(rows.length, plan.limits),
        })
      }
    }
  }

  private activate(row: Row, path: ValuePath, index = 0): boolean {
    if (row.parent && !this.budget.spend(row.scope.templates.length + 1)) return false
    this.prepare(row)
    row.path = path
    row.index = index
    row.suffix = path.length ? `@${path.join('.')}` : ''
    const active = this.active.get(row.scope)
    if (active) active.add(row)
    else this.active.set(row.scope, new Set([row]))
    for (const template of row.scope.templates) this.addPending(template, row)
    for (const plan of row.scope.nodes) {
      if (plan.node.kind !== 'repeat' || !plan.childScope) continue
      const repeat = row.repeats.get(plan.node.id)
      if (!repeat) continue
      for (let item = 0; item < repeat.active; item++) {
        const child = repeat.rows[item] ?? makeRow(plan.childScope, {}, row)
        repeat.rows[item] = child
        if (!this.activate(child, [...path, plan.node.key, item], item)) {
          repeat.active = item
          break
        }
      }
    }
    return true
  }

  private deactivate(row: Row): void {
    this.active.get(row.scope)?.delete(row)
    row.effective = {}
    for (const template of row.scope.templates) {
      const address = template.cell.id + row.suffix
      const previous = this.values.get(address)
      this.pending.get(template)?.delete(row)
      if (this.values.delete(address)) {
        this.changes.cells.add(address)
        if (previous?.node) this.changes.nodes.add(previous.node)
      }
    }
    for (const repeat of row.repeats.values()) {
      for (const child of repeat.rows.slice(0, repeat.active)) this.deactivate(child)
    }
  }

  private resize(row: Row, plan: NodePlan, state: RepeatState, count: number): number {
    if (plan.node.kind !== 'repeat' || !plan.childScope) return state.active
    const before = state.active
    const storedBefore = state.rows.length
    for (let index = count; index < before; index++) {
      const child = state.rows[index]
      if (child) this.deactivate(child)
    }
    state.active = Math.min(before, count)
    while (state.active < count) {
      const index = state.active
      const child = state.rows[index] ?? makeRow(plan.childScope, {}, row)
      if (!this.activate(child, [...row.path, plan.node.key, index], index)) break
      state.rows[index] = child
      state.active++
    }
    if (state.rows.length !== storedBefore) {
      const path = [...row.path, plan.node.key]
      this.changes.values.set(path.join('.'), path)
    }
    return state.active
  }

  evaluate(expression: AnalyzedExpression, row: Row = this.root, extra?: ExprRecord, budget = new EvaluationBudget()) {
    if (expression.ast?.kind === 'literal') return { value: expression.ast.value, diagnostics: [] }
    if (!expression.ast) return { value: null, diagnostics: [] }
    const options: EvaluationOptions = {
      values: this.root.effective,
      context: {
        ...this.context, var: this.vars,
        ...(row.parent && { item: row.effective, index: row.index, parent: row.parent.parent ? row.parent.effective : null }),
        ...extra,
      },
      locale: this.input.context.locale, budget, functions: this.functions,
      typeOf: node => expression.datetimeExpressions?.has(node) ? 'datetime' : undefined,
      label: reference => this.label(reference, row),
    }
    return evaluateExpression(expression.ast, options)
  }

  private referencePath(reference: Expression, row: Row): ValuePath | undefined {
    switch (reference.kind) {
      case 'ref': return [reference.name]
      case 'contextRef': {
        if (reference.name === 'item' && row.parent) return row.path
        if (reference.name === 'parent' && row.parent?.parent) return row.parent.path
        return
      }
      case 'member': {
        const parent = this.referencePath(reference.object, row)
        return parent && [...parent, reference.property]
      }
      case 'index': {
        const parent = this.referencePath(reference.object, row)
        const key = reference.index.kind === 'literal' ? reference.index.value : null
        return parent && (typeof key === 'number' || typeof key === 'string') ? [...parent, key] : undefined
      }
      default: return
    }
  }

  private label(reference: Expression, scope: Row): string | null {
    const path = this.referencePath(reference, scope)
    const field = path && this.locate(path)
    if (!field || field.plan.node.kind !== 'field' || !Array.isArray(field.plan.props.options)) return null
    const value = this.getCell(`${field.plan.node.id}.value`, field.row)
    const selected = isExprList(value) ? value : [value]
    const labels = selected.flatMap(key => {
      const option = field.plan.props.options
      if (!Array.isArray(option)) return []
      for (const raw of option) {
        const choice = optionSchema.safeParse(raw)
        if (choice.success && choice.data.value === key) return [
          resolveText(choice.data.label, this.input.context.locale, this.input.schema.settings.defaultLocale),
        ]
      }
      return []
    })
    return labels.length ? labels.join(', ') : null
  }

  evaluateAt(expression: AnalyzedExpression, path?: ValuePath): ExprValue {
    if (!path?.length) return this.evaluate(expression).value
    const index = path.at(-1)
    const location = this.locate(typeof index === 'number' ? path.slice(0, -1) : path)
    const row = location && typeof index === 'number'
      ? (index < (location.row.repeats.get(location.plan.node.id)?.active ?? 0)
        ? location.row.repeats.get(location.plan.node.id)?.rows[index] : undefined)
      : location?.row
    return row ? this.evaluate(expression, row).value : null
  }

  isPageVisible(page: PageId): boolean {
    return this.getCell(`${page}.visible`, this.root) === true
  }

  exhausted(): boolean {
    return this.budget.exhausted
  }

  recalculate(): ChangeSet {
    return this.rebuild()
  }

  *fields(): Iterable<ValidationField> {
    for (const [scope, rows] of this.active) for (const row of rows) for (const plan of scope.nodes) {
      const { node, page, field, props } = plan
      if (node.kind !== 'field') continue
      const cell = (name: string): ExprValue => this.getCell(`${node.id}.${name}`, row)
      const path = [...row.path, node.key]
      yield {
        id: node.id + row.suffix, node, page, path, value: cell('value'), cell,
        visible: cell('visible') === true, enabled: cell('enabled') === true, required: cell('required') === true,
        definition: field, props,
        context: {
          locale: this.input.context.locale, now: this.input.context.now, path,
          expressionProps: Object.fromEntries(Object.keys(field?.expressions ?? {}).map(key => [key, cell(`props.${key}`)])),
        },
      }
    }
  }

  project(pages: ReadonlySet<PageId>, values: ReadonlyMap<string, FormValues[string]>, row = this.root): FormValues {
    const record: FormValues = {}
    for (const { node, page } of row.scope.nodes) {
      if (!pages.has(page)) continue
      if (node.kind === 'field') {
        const value = values.get(node.id + row.suffix)
        if (value !== undefined) record[node.key] = value
      }
      if (node.kind === 'repeat' && this.getCell(`${node.id}.visible`, row) === true && this.getCell(`${node.id}.enabled`, row) === true) {
        const repeat = row.repeats.get(node.id)
        if (repeat) record[node.key] = repeat.rows.slice(0, repeat.active).map(child => this.project(pages, values, child))
      }
    }
    return record
  }

  private getCell(id: string, row: Row): ExprValue {
    return this.values.get(id + row.suffix)?.value ?? null
  }

  private valueOf(template: Template, row: Row): CellEntry {
    const { cell, node: plan, name } = template
    if (this.budget.exhausted) {
      if (plan?.node.kind === 'field' || plan?.node.kind === 'repeat') {
        if (name === 'value') row.effective[plan.node.key] = null
      }
      if (name.startsWith('$var.')) this.vars[name.slice(5)] = null
      return { value: null, diagnostics: [{ code: 'engine.budget_exceeded' }], node: plan && plan.node.id + row.suffix }
    }
    const node = plan?.node
    const evaluated = name === 'default' && node?.kind === 'field' && plan
      ? this.defaultValue(cell, plan, row)
      : name === 'options.filter' || name === 'options.source.filter'
        ? { value: null, diagnostics: [] }
        : this.evaluate(cell, row, undefined, this.budget)
    let value = evaluated.value
    if (node && plan) {
      const state = row.repeats.get(node.id)
      if (name === 'count' && state && plan.limits && !this.budget.exhausted) {
        value = this.resize(row, plan, state, repeatCount(value, plan.limits))
      }
      if (name === 'visible') {
        const container = plan.parent
          ? this.getCell(`${plan.parent.node.id}.visible`, ancestor(row, plan.parent.scope) ?? row)
          : this.getCell(`${plan.page}.visible`, this.root)
        value = effectiveVisibility(value, container)
      }
      if (name === 'enabled' && plan.parent) {
        value = effectiveVisibility(value, this.getCell(`${plan.parent.node.id}.enabled`, ancestor(row, plan.parent.scope) ?? row))
      }
      if (name === 'value') {
        if (node.kind === 'field') {
          if (node.logic?.value !== undefined) this.setStored(row, node.key, normalize(plan, value))
          value = readValue(row.stored, node.key) ?? null
        } else if (state) {
          value = state.rows.slice(0, state.active).map(child => ({ ...child.effective }))
        }
        value = effectiveValue(value, this.getCell(`${node.id}.visible`, row), this.getCell(`${node.id}.enabled`, row))
        if (node.kind === 'field' || node.kind === 'repeat') row.effective[node.key] = value
      }
    }
    if (name.startsWith('$var.')) this.vars[name.slice(5)] = value
    return { ...evaluated, value, node: node && node.id + row.suffix }
  }

  private defaultValue(cell: FormCell, plan: NodePlan, row: Row) {
    if (plan.node.kind !== 'field') return { value: null, diagnostics: [] }
    const { id, key } = plan.node
    const cached = row.defaults.get(id)
    if (cached) return cached
    if (Object.hasOwn(row.stored, key)) {
      const result = { value: null, diagnostics: [] }
      row.defaults.set(id, result)
      return result
    }
    const evaluated = this.evaluate(cell, row, undefined, this.budget)
    if (!this.budget.exhausted) {
      row.defaults.set(id, evaluated)
      this.setStored(row, key, normalize(plan, evaluated.value))
    }
    return evaluated
  }

  private run(previous = this.values): void {
    for (const template of this.order) {
      const pending = this.pending.get(template)
      if (!pending) continue
      for (const row of pending) {
        const address = template.cell.id + row.suffix
        const before = previous.get(address)
        const result = this.valueOf(template, row)
        this.values.set(address, result)
        const changed = !before || !sameValue(before.value, result.value)
        const diagnosticChanged = before?.diagnostics.length !== result.diagnostics.length
          || result.diagnostics.some((diagnostic, index) => {
            const prior = before?.diagnostics[index]
            return prior?.code !== diagnostic.code || prior.function !== diagnostic.function
          })
        if (changed || diagnosticChanged) {
          this.changes.cells.add(address)
          if (result.node) this.changes.nodes.add(result.node)
        }
        if (changed || this.budget.exhausted) this.markConsumers(template.cell.id, row)
      }
    }
  }

  private changeSet(): ChangeSet {
    return { cells: [...this.changes.cells], nodes: [...this.changes.nodes], values: [...this.changes.values.values()] }
  }

  private rebuild(path?: ValuePath): ChangeSet {
    const before = new Map(this.values)
    this.reset()
    this.vars = {}
    this.values.clear()
    for (const rows of this.active.values()) for (const row of rows) row.effective = {}
    this.active.clear()
    if (path) this.changes.values.set(path.join('.'), path)
    this.activate(this.root, [])
    this.run(before)
    for (const [id, cell] of before) if (!this.values.has(id)) {
      this.changes.cells.add(id)
      if (cell.node) this.changes.nodes.add(cell.node)
    }
    return this.changeSet()
  }

  private locate(path: ValuePath): { row: Row; plan: NodePlan } | undefined {
    let row = this.root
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
    const target = this.locate(path)
    if (!target || target.plan.node.kind !== 'field') return EMPTY_CHANGES
    const { row, plan } = target
    const node = target.plan.node
    if (node.logic?.value !== undefined || this.getCell(`${node.id}.readonly`, row) === true) return EMPTY_CHANGES
    this.reset()
    this.setStored(row, node.key, normalize(plan, value))
    if (!this.changes.values.size) return EMPTY_CHANGES
    this.enqueue(`${node.id}.value`, row)
    this.run()
    return this.changeSet()
  }

  editRepeat(path: ValuePath, action: 'add' | 'remove', at?: number): ChangeSet {
    const target = this.locate(path)
    if (!target || !target.plan.childScope || !target.plan.limits || target.plan.limits.dynamic) return EMPTY_CHANGES
    const { row, plan } = target
    const repeat = row.repeats.get(plan.node.id)
    if (!repeat || !plan.limits || !plan.childScope) return EMPTY_CHANGES
    const index = at ?? repeat.active
    if (!Number.isSafeInteger(index) || index < 0 || index > repeat.active) return EMPTY_CHANGES
    if (action === 'add' && repeat.active < plan.limits.max) {
      repeat.rows.splice(index, 0, makeRow(plan.childScope, {}, row))
      repeat.active++
    } else if (action === 'remove' && index < repeat.active && repeat.active > plan.limits.min) {
      repeat.rows.splice(index, 1)
      repeat.active--
    } else return EMPTY_CHANGES
    return this.rebuild(path)
  }

  private stored(row: Row): ExprRecord {
    if (!row.prepared) return { ...row.input }
    const values = { ...row.stored }
    for (const plan of row.scope.nodes) if (plan.node.kind === 'repeat') {
      const state = row.repeats.get(plan.node.id)
      if (state) values[plan.node.key] = state.rows.map(child => this.stored(child))
    }
    return values
  }

  getState(): FormState {
    const nodes = new Map<string, NodeState>()
    for (const [scope, rows] of this.active) for (const row of rows) for (const { node } of scope.nodes) {
      const state = (name: string): ExprValue => this.getCell(`${node.id}.${name}`, row)
      nodes.set(node.id + row.suffix, {
        visible: state('visible') === true, enabled: state('enabled') === true, required: state('required') === true,
        readonly: node.logic?.value !== undefined || state('readonly') === true, value: copyValue(state('value')), issues: [],
      })
    }
    const diagnostics = [...this.values].flatMap(([cell, value]) => value.diagnostics.map(issue => ({ ...issue, cell })))
    return {
      values: Object.fromEntries(Object.entries(this.stored(this.root)).map(([key, value]) => [key, copyValue(value)])),
      nodes,
      cells: new Map([...this.values].map(([id, cell]) => [id, copyValue(cell.value)])),
      pages: new Map(this.input.schema.pages.map(page => [
        page.id, { visible: this.getCell(`${page.id}.visible`, this.root) === true, visited: false },
      ])),
      vars: Object.fromEntries(Object.entries(this.vars).map(([key, value]) => [key, copyValue(value)])),
      diagnostics,
    }
  }
}

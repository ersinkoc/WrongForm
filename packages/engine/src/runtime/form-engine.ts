import type { Result } from '@oxog/vld'
import type { FormSchema, FormValues, Option, PageId, Text } from '@wrongform/schema'
import type { EngineRegistry, FormAnalysis } from '../analysis/analyze-form.js'
import { parseExpression } from '../expr/parser.js'
import type { ExprRecord, ExprValue } from '../stdlib/types.js'
import { FormCells } from './cells.js'
import { collectSubmission } from './collect.js'
import { interpolateText } from './interpolate.js'
import type { EvaluationDiagnostic } from './interpreter.js'
import { Navigation } from './navigation.js'
import type { OptionsRequest, OptionsSupply } from './options.js'
import type { RemoteRequest, RemoteResult, RemoteState } from './remote.js'
import { scopedField, validateField } from './validation.js'
import type { FormIssue, ValidationScope } from './validation.js'
import type { CellExplanation } from './explain.js'

export type ValuePath = readonly (string | number)[]
export type CellAddress = string
export type NodeInstanceId = string

export interface FormContext {
  now: string
  timezone: string
  locale: string
  form?: ExprRecord
  link?: ExprRecord
  session?: ExprRecord
  submission?: ExprRecord
  page?: number
  pages?: number
}

export interface FormEngineInput {
  schema: FormSchema
  analysis: FormAnalysis
  registry: EngineRegistry
  context: FormContext
  initialPage?: PageId
  initialValues?: Readonly<Record<string, unknown>>
  mode?: 'interactive' | 'submission'
  remote?: RemoteState
}

export interface NodeState {
  visible: boolean
  enabled: boolean
  required: boolean
  readonly: boolean
  /** Result of a print condition. Absent when print.hidden is a constant. */
  printHidden?: boolean
  value: ExprValue
  issues: readonly FormIssue[]
  options?: readonly Option[]
  expressionProps?: Readonly<ExprRecord>
}

export interface FormState {
  values: ExprRecord
  cells: ReadonlyMap<CellAddress, ExprValue>
  nodes: ReadonlyMap<NodeInstanceId, NodeState>
  pages: ReadonlyMap<PageId, { visible: boolean; visited: boolean }>
  vars: ExprRecord
  remote: RemoteState
  diagnostics: readonly (EvaluationDiagnostic & { cell: CellAddress })[]
}

export interface ChangeSet {
  cells: readonly CellAddress[]
  nodes: readonly NodeInstanceId[]
  values: readonly ValuePath[]
  pages?: readonly PageId[]
  clearedOptions?: readonly ValuePath[]
}

export interface FormEngine {
  getState(): FormState
  explain(address: CellAddress): CellExplanation | undefined
  setValue(path: ValuePath, value: unknown): ChangeSet
  addRepeatItem(path: ValuePath, at?: number): ChangeSet
  removeRepeatItem(path: ValuePath, index: number): ChangeSet
  moveRepeatItem(path: ValuePath, from: number, to: number): ChangeSet
  getRepeatItemKeys(path: ValuePath): readonly number[]
  getOptionsRequest(path: ValuePath): OptionsRequest | undefined
  setOptions(path: ValuePath, supply: OptionsSupply): ChangeSet
  getRemoteRequest(validatorId: string, path: ValuePath): RemoteRequest | undefined
  setRemote(validatorId: string, path: ValuePath, result: RemoteResult, request?: RemoteRequest): ChangeSet
  getNavigation(): {
    readonly current: PageId | undefined
    readonly next: PageId | '$submit' | null
    readonly previous: PageId | null
    readonly history: readonly PageId[]
  }
  getSubmissionPages(): readonly PageId[]
  enterPage(page: PageId): void
  nextPage(): PageId | '$submit'
  previousPage(): PageId | null
  validate(scope: ValidationScope): FormIssue[]
  collectSubmission(): Result<FormValues, FormIssue[]>
  interpolate(text: Text, scope?: ValuePath): string
  subscribe(listener: (changes: ChangeSet) => void): () => void
}

export function createFormEngine(input: FormEngineInput): FormEngine {
  return setupFormEngine(input).engine
}

export function setupFormEngine(input: FormEngineInput) {
  const cells = new FormCells(input)
  const navigation = new Navigation(input.schema, input.analysis, page => cells.isPageVisible(page),
    (expression, budget) => cells.evaluate(expression, undefined, undefined, budget))
  if (input.initialPage && input.schema.settings.mode === 'wizard') navigation.restore(input.initialPage)
  const listeners = new Set<(changes: ChangeSet) => void>()
  const issues = new Map<string, readonly FormIssue[]>()
  const empty = { cells: [], nodes: [], values: [] }
  function publish(changes: ChangeSet): ChangeSet {
    if (changes.cells.length || changes.nodes.length || changes.values.length || changes.pages?.length) {
      for (const listener of listeners) listener(changes)
    }
    return changes
  }
  function store(results: ReadonlyMap<string, readonly FormIssue[]>, replace = false): void {
    const changed: string[] = []
    if (replace) {
      for (const id of issues.keys()) if (!results.has(id)) {
        issues.delete(id)
        changed.push(id)
      }
    }
    for (const [id, selected] of results) {
      const previous = issues.get(id) ?? []
      if (previous.length || selected.length) changed.push(id)
      if (selected.length) issues.set(id, selected)
      else issues.delete(id)
    }
    if (changed.length) publish({ ...empty, nodes: changed })
  }
  function validate(scope: ValidationScope): FormIssue[] {
    const results = new Map<string, FormIssue[]>()
    for (const field of cells.fields()) {
      if (scopedField(field, scope)) results.set(field.id, validateField(field, input.registry).issues)
    }
    store(results, scope === 'all')
    return [...results.values()].flat()
  }
  function validateCurrent(): boolean {
    const page = navigation.current()
    return !page || !input.schema.settings.wizard?.validateOnNext || validate({ page }).length === 0
  }
  function notifyNavigation(before: PageId | undefined): void {
    const current = navigation.current()
    const pages = before === current ? [] : [before, current].filter(page => page !== undefined)
    if (pages.length) publish({ ...empty, pages })
  }
  function edit(changes: ChangeSet): ChangeSet {
    for (const id of changes.nodes) issues.delete(id)
    return publish(changes)
  }
  const engine: FormEngine = {
    getState() {
      const state = cells.getState()
      return {
        ...state,
        nodes: new Map([...state.nodes].map(([id, node]) => [id, { ...node, issues: [...issues.get(id) ?? []] }])),
        pages: new Map([...state.pages].map(([id, page]) => [id, { ...page, visited: navigation.hasVisited(id) }])),
      }
    },
    explain: address => cells.explain(address),
    setValue: (path, value) => edit(cells.setValue(path, value)),
    addRepeatItem: (path, at) => edit(cells.editRepeat(path, 'add', at)),
    removeRepeatItem: (path, index) => edit(cells.editRepeat(path, 'remove', index)),
    moveRepeatItem: (path, from, to) => edit(cells.editRepeat(path, 'move', from, to)),
    getRepeatItemKeys: path => cells.getRepeatItemKeys(path),
    getOptionsRequest: path => cells.getOptionsRequest(path),
    setOptions: (path, supply) => edit(cells.setOptions(path, supply)),
    getRemoteRequest: (validator, path) => cells.getRemoteRequest(validator, path),
    setRemote: (validator, path, result, request) => edit(cells.setRemote(validator, path, result, request)),
    getNavigation: () => navigation.getProgress(),
    getSubmissionPages: () => [...navigation.replay().pages],
    enterPage(page) {
      const before = navigation.current()
      if (navigation.enter(page, validateCurrent)) notifyNavigation(before)
    },
    nextPage() {
      const before = navigation.current()
      const next = navigation.next(validateCurrent)
      notifyNavigation(before)
      return next
    },
    previousPage() {
      const before = navigation.current()
      const previous = navigation.previous()
      notifyNavigation(before)
      return previous
    },
    validate,
    collectSubmission() {
      const changes = cells.recalculate()
      for (const id of changes.nodes) issues.delete(id)
      const result = collectSubmission(cells, navigation, input.registry, input.mode === 'submission', results => store(results, true))
      publish(changes)
      return result
    },
    interpolate(text, scope) {
      return interpolateText(text, input.context.locale, input.schema.settings.defaultLocale, source => {
        const parsed = parseExpression(source)
        return parsed.success ? cells.evaluateAt({ ast: parsed.data, type: 'unknown', path: [], dependencies: [] }, scope) : null
      })
    },
    subscribe(listener) {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    },
  }
  return { engine, cells, navigation }
}

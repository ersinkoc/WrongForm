import type { FormSchema, PageId } from '@wrongform/schema'
import type { EngineRegistry, FormAnalysis } from '../analysis/analyze-form.js'
import type { ExprRecord, ExprValue } from '../stdlib/types.js'
import { FormCells } from './cells.js'
import type { EvaluationDiagnostic } from './interpreter.js'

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
}

export interface FormEngineInput {
  schema: FormSchema
  analysis: FormAnalysis
  registry: EngineRegistry
  context: FormContext
  initialValues?: Readonly<Record<string, unknown>>
}

export interface NodeState {
  visible: boolean
  enabled: boolean
  required: boolean
  readonly: boolean
  value: ExprValue
}

export interface FormState {
  values: ExprRecord
  cells: ReadonlyMap<CellAddress, ExprValue>
  nodes: ReadonlyMap<NodeInstanceId, NodeState>
  pages: ReadonlyMap<PageId, { visible: boolean; visited: boolean }>
  vars: ExprRecord
  diagnostics: readonly (EvaluationDiagnostic & { cell: CellAddress })[]
}

export interface ChangeSet {
  cells: readonly CellAddress[]
  nodes: readonly NodeInstanceId[]
  values: readonly ValuePath[]
}

export interface FormEngine {
  getState(): FormState
  setValue(path: ValuePath, value: unknown): ChangeSet
  addRepeatItem(path: ValuePath, at?: number): ChangeSet
  removeRepeatItem(path: ValuePath, index: number): ChangeSet
  subscribe(listener: (changes: ChangeSet) => void): () => void
}

export function createFormEngine(input: FormEngineInput): FormEngine {
  const cells = new FormCells(input)
  const listeners = new Set<(changes: ChangeSet) => void>()
  function publish(changes: ChangeSet): ChangeSet {
    if (changes.cells.length || changes.nodes.length || changes.values.length) {
      for (const listener of listeners) listener(changes)
    }
    return changes
  }
  return {
    getState: () => cells.getState(),
    setValue: (path, value) => publish(cells.setValue(path, value)),
    addRepeatItem: (path, at) => publish(cells.editRepeat(path, 'add', at)),
    removeRepeatItem: (path, index) => publish(cells.editRepeat(path, 'remove', index)),
    subscribe(listener) {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    },
  }
}

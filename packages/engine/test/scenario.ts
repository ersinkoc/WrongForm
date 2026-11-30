import type { FormSchema } from '@wrongform/schema'
import { analyzeForm, createFormEngine, standardFunctions } from '../src/index.js'
import type { EngineFieldDefinition, EngineRegistry, FormContext, FormState, ValuePath } from '../src/index.js'

export interface Scenario {
  readonly schema: FormSchema
  readonly context: FormContext
  readonly edits: readonly { readonly path: ValuePath; readonly value: string | number | boolean | null }[]
}

const registry: EngineRegistry = {
  fields: new Map<string, EngineFieldDefinition>([
    ['core-fields/number', { exprType: 'number' }],
    ['core-fields/text', { exprType: 'string' }],
    ['core-fields/checkbox', { exprType: 'boolean' }],
    ['core-fields/date', { exprType: 'date' }],
    ['core-fields/repeat', { exprType: 'record' }],
  ]),
  functions: new Map(standardFunctions.map(definition => [definition.name, definition])),
}

function serialize(state: FormState): string {
  return JSON.stringify({
    ...state,
    cells: [...state.cells],
    nodes: [...state.nodes],
    pages: [...state.pages],
  })
}

export function evaluate(payload: string): string[][] {
  const scenarios = JSON.parse(payload) as readonly Scenario[]
  return scenarios.map(({ schema, context, edits }) => {
    const analysis = analyzeForm(schema, registry)
    if (!analysis.success) throw new Error(JSON.stringify(analysis.error))
    const engine = createFormEngine({ schema, analysis: analysis.data, registry, context })
    const snapshot = () => {
      engine.validate('all')
      return serialize(engine.getState())
    }
    const states = [snapshot()]
    for (const { path, value } of edits) {
      engine.setValue(path, value)
      states.push(snapshot())
    }
    return states
  })
}

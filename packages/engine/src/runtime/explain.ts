import { expressionChildren } from '../expr/ast.js'
import type { Expression } from '../expr/ast.js'
import { printExpression } from '../expr/printer.js'
import type { ExprValue } from '../stdlib/types.js'
import type { CellAddress } from './form-engine.js'
import type { EvaluationDiagnostic } from './interpreter.js'

export interface CellTrace {
  readonly source: string
  readonly evaluations: number
  readonly value?: ExprValue
  readonly children: readonly CellTrace[]
}

export interface CellExplanation {
  readonly address: CellAddress
  readonly path: readonly (string | number)[]
  readonly source?: string | boolean
  readonly value: ExprValue
  readonly dependencies: readonly { readonly address: CellAddress; readonly value: ExprValue }[]
  readonly diagnostics: readonly EvaluationDiagnostic[]
  readonly trace?: CellTrace
}

export function traceExpression(
  root: Expression, evaluate: (visit: (node: Expression, value: ExprValue) => void) => void, copy: (value: ExprValue) => ExprValue,
): CellTrace {
  const steps = new Map<Expression, { evaluations: number; value: ExprValue }>()
  evaluate((node, value) => {
    const previous = steps.get(node)
    if (previous) {
      previous.evaluations += 1
      previous.value = value
    } else steps.set(node, { evaluations: 1, value })
  })
  function describe(node: Expression): CellTrace {
    const step = steps.get(node)
    return { source: printExpression(node), evaluations: step?.evaluations ?? 0, ...(step && { value: copy(step.value) }),
      children: expressionChildren(node).map(describe) }
  }
  return describe(root)
}

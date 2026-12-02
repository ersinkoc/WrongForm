import type { ExprType } from '../analysis/types.js'
import type { Binary, BinaryOperator, Call, Expression } from '../expr/ast.js'
import { dayOrdinal } from '../stdlib/date.js'
import { sameValue } from '../stdlib/logic.js'
import { finiteNumber, isExprList, isExprRecord, truthy } from '../stdlib/types.js'
import type { ExprFunctionDef, ExprRecord, ExprValue } from '../stdlib/types.js'
import { EvaluationBudget } from './budget.js'

export interface EvaluationScope {
  values: ExprRecord
  context: ExprRecord
}

export interface EvaluationOptions extends EvaluationScope {
  locale: string
  functions: ReadonlyMap<string, ExprFunctionDef>
  budget?: EvaluationBudget
  label?: (reference: Expression, scope: EvaluationScope) => string | null
  typeOf?: (expression: Expression) => ExprType | undefined
  onStep?: (expression: Expression, value: ExprValue) => void
}

export interface EvaluationDiagnostic {
  code: string
  function?: string
}

export interface EvaluationResult {
  value: ExprValue
  diagnostics: readonly EvaluationDiagnostic[]
}

const ISO_DATETIME = /^([0-9]{4}-[0-9]{2}-[0-9]{2})T([0-9]{2}):([0-9]{2})(?::([0-9]{2})(?:\.([0-9]+))?)?(Z|([+-])([0-9]{2}):([0-9]{2}))$/

function parseInstant(input: string): { seconds: number; fraction: string } | undefined {
  const parts = ISO_DATETIME.exec(input)
  if (!parts) return
  const days = dayOrdinal(parts[1] ?? '')
  const hours = Number(parts[2])
  const minutes = Number(parts[3])
  const seconds = Number(parts[4] ?? 0)
  const zoneHours = Number(parts[8] ?? 0)
  const zoneMinutes = Number(parts[9] ?? 0)
  if (days === null || hours > 23 || minutes > 59 || seconds > 59 || zoneHours > 23 || zoneMinutes > 59) return
  const offset = (zoneHours * 60 + zoneMinutes) * (parts[7] === '-' ? -1 : 1)
  const fraction = parts[5] ?? ''
  let significantDigits = fraction.length
  while (fraction.charAt(significantDigits - 1) === '0') significantDigits--
  return {
    seconds: days * 86_400 + hours * 3_600 + minutes * 60 + seconds - offset * 60,
    fraction: fraction.slice(0, significantDigits),
  }
}

function compareStrings(first: string, second: string, budget: EvaluationBudget): number {
  const left = first[Symbol.iterator]()
  const right = second[Symbol.iterator]()
  while (budget.spend()) {
    const a = left.next()
    const b = right.next()
    if (a.done || b.done) return Number(b.done ?? false) - Number(a.done ?? false)
    const delta = (a.value.codePointAt(0) ?? 0) - (b.value.codePointAt(0) ?? 0)
    if (delta !== 0) return delta
  }
  return 0
}

function ordered(operator: BinaryOperator, comparison: number): boolean {
  if (operator === '<') return comparison < 0
  if (operator === '<=') return comparison <= 0
  if (operator === '>') return comparison > 0
  return comparison >= 0
}

function own(record: ExprRecord, key: string): ExprValue {
  return Object.hasOwn(record, key) ? record[key] ?? null : null
}

function arithmetic(operator: BinaryOperator, a: number, b: number): number {
  switch (operator) {
    case '+': return a + b
    case '-': return a - b
    case '*': return a * b
    case '/': return a / b
    default: return a % b
  }
}

export function evaluateExpression(expression: Expression, options: EvaluationOptions): EvaluationResult {
  const budget = options.budget ?? new EvaluationBudget()
  const diagnostics: EvaluationDiagnostic[] = []
  const spend = (steps: number): boolean => budget.spend(steps)
  const failure = (code: string, value: ExprValue = null): ExprValue => {
    diagnostics.push({ code })
    return value
  }

  function binary(node: Binary, scope: EvaluationScope): ExprValue {
    const left = visit(node.left, scope)
    const right = visit(node.right, scope)
    const op = node.op
    switch (op) {
      case '+': case '-': case '*': case '/': case '%': {
        if (left === null || right === null) return null
        if (!finiteNumber(left) || !finiteNumber(right)) return failure('expr.type')
        if ((op === '/' || op === '%') && right === 0) return failure('expr.div_zero')
        const result = arithmetic(op, left, right)
        return finiteNumber(result) ? result : failure('expr.invalid_number')
      }
      case '==': return sameValue(left, right, spend)
      case '!=': return !sameValue(left, right, spend)
      case 'in': case 'not in': {
        let found = false
        if (isExprList(right)) {
          for (const item of right) {
            found = sameValue(left, item, spend)
            if (found || budget.exhausted) break
          }
        } else if (typeof left === 'string' && typeof right === 'string') {
          if (budget.spend(left.length + right.length)) found = right.includes(left)
        } else if (right !== null) {
          return failure('expr.type')
        }
        return op === 'in' ? found : !found
      }
      case '<': case '<=': case '>': case '>=': {
        if (left === null || right === null) return false
        if (finiteNumber(left) && finiteNumber(right)) return ordered(op, left - right)
        if (typeof left !== 'string' || typeof right !== 'string') return failure('expr.type', false)
        if (options.typeOf?.(node.left) === 'datetime' && options.typeOf(node.right) === 'datetime') {
          if (!budget.spend(left.length + right.length)) return false
          const a = parseInstant(left)
          const b = parseInstant(right)
          if (!a || !b) return failure('expr.type', false)
          return ordered(op, a.seconds - b.seconds || compareStrings(a.fraction, b.fraction, budget))
        }
        return ordered(op, compareStrings(left, right, budget))
      }
    }
  }

  function call(node: Call, scope: EvaluationScope): ExprValue {
    const definition = options.functions.get(node.name)
    if (!definition) return failure('expr.unknown_ref')
    const args = node.args.map((arg, index) => {
      const lazy = definition.lazy?.includes(index) || (definition.lazyRest !== undefined && index >= definition.lazyRest)
      return lazy ? null : visit(arg, scope)
    })
    if (budget.exhausted) return null
    try {
      const result = definition.impl(args, {
        locale: options.locale,
        diagnose: code => { diagnostics.push({ code, function: node.name }) },
        spend,
        evaluate(argument, local) {
          const arg = node.args[argument]
          if (!arg) return null
          const nested = local ? { ...scope, context: { ...scope.context, item: local.item, index: local.index } } : scope
          return visit(arg, nested)
        },
        label(argument) {
          const reference = node.args[argument]
          return reference ? options.label?.(reference, scope) ?? null : null
        },
      })
      if (typeof result === 'number' && !finiteNumber(result)) return failure('expr.invalid_number')
      return result
    } catch {
      diagnostics.push({ code: 'expr.fn_error', function: node.name })
      return null
    }
  }

  function evaluateNode(node: Expression, scope: EvaluationScope): ExprValue {
    if (!budget.spend()) return null
    switch (node.kind) {
      case 'literal': return node.value
      case 'ref': return own(scope.values, node.name)
      case 'contextRef': return own(scope.context, node.name)
      case 'list': return node.items.map(item => visit(item, scope))
      case 'member': {
        const object = visit(node.object, scope)
        if (object === null) return null
        return isExprRecord(object) ? own(object, node.property) : failure('expr.type')
      }
      case 'index': {
        const object = visit(node.object, scope)
        if (object === null) return null
        const index = visit(node.index, scope)
        if (isExprList(object)) {
          return typeof index === 'number' && Number.isSafeInteger(index) && index >= 0 ? object[index] ?? null : failure('expr.type')
        }
        if (isExprRecord(object) && typeof index === 'string') return own(object, index)
        return failure('expr.type')
      }
      case 'unary': {
        const operand = visit(node.operand, scope)
        if (node.op === 'not') return !truthy(operand)
        if (operand === null) return null
        return finiteNumber(operand) ? -operand : failure('expr.type')
      }
      case 'logical': {
        const left = truthy(visit(node.left, scope))
        return node.op === 'and' ? left && truthy(visit(node.right, scope)) : left || truthy(visit(node.right, scope))
      }
      case 'ternary':
        return visit(truthy(visit(node.condition, scope)) ? node.consequent : node.alternate, scope)
      case 'binary':
        return binary(node, scope)
      case 'call':
        return call(node, scope)
    }
  }

  const onStep = options.onStep
  const visit = onStep ? (node: Expression, scope: EvaluationScope) => {
    const value = evaluateNode(node, scope)
    onStep(node, value)
    return value
  } : evaluateNode
  const value = visit(expression, options)
  if (budget.exhausted) return { value: null, diagnostics: [...diagnostics, { code: 'engine.budget_exceeded' }] }
  return { value, diagnostics }
}

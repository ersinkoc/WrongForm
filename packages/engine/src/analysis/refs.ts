import type { Call, Expression, Literal } from '../expr/ast.js'
import { printExpression } from '../expr/printer.js'
import { truthy } from '../stdlib/types.js'
import { checkRegexSafety } from './regex-safety.js'
import { compatible, listItem, memberType, typeName, unionTypes } from './types.js'
import type { ExprFunctionSignature, ExprType } from './types.js'

export interface ExprBinding {
  readonly type: ExprType
  readonly cells?: readonly string[]
  readonly members?: ReadonlyMap<string, ExprBinding>
  readonly lookup?: (name: string) => ExprBinding | undefined
  readonly item?: ExprBinding
  readonly field?: true
  readonly labelCell?: string
}

export interface InferredExpression extends ExprBinding {
  constant?: Literal['value']
}

export interface ExpressionScope {
  roots: ReadonlyMap<string, ExprBinding>
  context: ReadonlyMap<string, ExprBinding>
  functions: ReadonlyMap<string, ExprFunctionSignature>
}

export interface StaticIssue {
  code: 'expr.type' | 'expr.unknown_ref' | 'expr.regex_unsafe'
  severity: 'error' | 'warning'
  message: string
}

const UNKNOWN: ExprBinding = Object.freeze({ type: 'unknown' })
const INDEX: ExprBinding = Object.freeze({ type: 'number' })

function literalType(value: Literal['value']): ExprType {
  if (value === null) return 'null'
  if (typeof value === 'number') return 'number'
  return typeof value === 'string' ? 'string' : 'boolean'
}

export function expectedType(actual: ExprType, expected: ExprType): StaticIssue | undefined {
  const compatibility = compatible(actual, expected)
  if (compatibility === 'ok') return
  return {
    code: 'expr.type', severity: compatibility === 'unknown' ? 'warning' : 'error',
    message: `Expected ${typeName(expected)}, received ${typeName(actual)}.`,
  }
}

function compareConstants(operator: string, left: Literal['value'], right: Literal['value']): Literal['value'] | undefined {
  if (operator === '==') return left === right
  if (operator === '!=') return left !== right
  if (operator === 'in' || operator === 'not in') {
    if (typeof left !== 'string' || typeof right !== 'string') return
    return operator === 'in' ? right.includes(left) : !right.includes(left)
  }
  if (left === null || right === null) return false
  if (typeof left === 'number' && typeof right === 'number') {
    if (operator === '<') return left < right
    if (operator === '<=') return left <= right
    if (operator === '>') return left > right
    if (operator === '>=') return left >= right
  }
}

export function inspectExpression(
  expression: Expression,
  scope: ExpressionScope,
  report: (issue: StaticIssue) => void,
  inferred?: (expression: Expression, type: ExprType) => void,
): { binding: InferredExpression; dependencies: string[] } {
  const dependencies = new Set<string>()

  function check(actual: ExprType, expected: ExprType): void {
    const issue = expectedType(actual, expected)
    if (issue) report(issue)
  }

  function track(binding: ExprBinding, whole: boolean): ExprBinding {
    for (const id of binding.cells ?? []) dependencies.add(id)
    if (whole) {
      for (const member of binding.members?.values() ?? []) track(member, true)
    }
    return binding
  }

  function missing(expression: Expression): ExprBinding {
    report({ code: 'expr.unknown_ref', severity: 'error', message: `Unknown reference ${printExpression(expression)}.` })
    return UNKNOWN
  }

  function member(object: ExprBinding, key: string, expression: Expression, whole: boolean): ExprBinding {
    const binding = object.members?.get(key) ?? object.lookup?.(key)
    if (binding) return track(binding, whole)
    const type = object.members ? undefined : memberType(object.type, key)
    return type ? { type } : missing(expression)
  }

  function call(node: Call, context: ExpressionScope['context']): ExprBinding {
    const signature = scope.functions.get(node.name)
    const args: ExprBinding[] = []
    for (const [index, arg] of node.args.entries()) {
      const sourceIndex = signature?.itemArgs?.[index]
      const source = sourceIndex === undefined ? undefined : args[sourceIndex]
      const item = source?.item ?? (source ? { type: listItem(source.type) ?? 'unknown' } : undefined)
      const inner = item ? new Map([...context, ['item', item], ['index', INDEX]]) : context
      args.push(read(arg, inner))
    }
    if (node.name === 'matches') {
      const pattern = node.args[1]
      if (pattern?.kind === 'literal' && typeof pattern.value === 'string') {
        for (const issue of checkRegexSafety(pattern.value).error ?? []) report({ ...issue, severity: 'error' })
      } else {
        report({ code: 'expr.regex_unsafe', severity: 'error', message: 'matches requires a string literal pattern.' })
      }
    }
    if (!signature) return missing(node)
    const minimum = signature.params.filter(param => !param.optional).length
    if (args.length < minimum || (!signature.variadic && args.length > signature.params.length)) {
      report({ code: 'expr.type', severity: 'error', message: `Unexpected argument count for ${node.name}.` })
    }
    for (const [index, arg] of args.entries()) {
      const param = signature.params[index] ?? (signature.variadic ? signature.params.at(-1) : undefined)
      if (param) check(arg.type, param.type)
      if (signature.fieldArgs?.includes(index) && !arg.field) {
        report({ code: 'expr.type', severity: 'error', message: `${node.name} requires a field reference at argument ${index + 1}.` })
      }
      if (node.name === 'label' && index === 0 && arg.labelCell) dependencies.add(arg.labelCell)
    }
    if (typeof signature.returns !== 'function') return { type: signature.returns }
    try {
      return { type: signature.returns(args.map(arg => arg.type)) }
    } catch {
      report({ code: 'expr.type', severity: 'error', message: `Could not determine the return type of ${node.name}.` })
      return { type: 'unknown' }
    }
  }

  function read(node: Expression, context: ExpressionScope['context'], whole = true): InferredExpression {
    const binding = visit(node, context, whole)
    inferred?.(node, binding.type)
    return binding
  }

  function visit(node: Expression, context: ExpressionScope['context'], whole: boolean): InferredExpression {
    switch (node.kind) {
      case 'literal':
        return { type: literalType(node.value), constant: node.value }
      case 'ref': {
        const binding = scope.roots.get(node.name)
        return binding ? track(binding, whole) : missing(node)
      }
      case 'contextRef': {
        const binding = context.get(node.name)
        return binding ? track(binding, whole) : missing(node)
      }
      case 'member':
        return member(read(node.object, context, false), node.property, node, whole)
      case 'index': {
        const object = read(node.object, context, false)
        const index = read(node.index, context)
        if (object.type === 'unknown' || object.type === 'null') return { type: object.type }
        const item = object.item ?? (listItem(object.type) ? { type: listItem(object.type) ?? 'unknown' } : undefined)
        if (item) {
          check(index.type, 'number')
          return item
        }
        if (compatible(object.type, 'record') === 'invalid' && !object.lookup) {
          report({ code: 'expr.type', severity: 'error', message: 'Indexing requires a list or record.' })
          return UNKNOWN
        }
        check(index.type, 'string')
        if (typeof index.constant === 'string') return member(object, index.constant, node, whole)
        track(object, true)
        return UNKNOWN
      }
      case 'list': {
        const item = unionTypes(node.items.map(value => read(value, context).type))
        return { type: { kind: 'list', item } }
      }
      case 'call':
        return call(node, context)
      case 'unary': {
        const operand = read(node.operand, context)
        if (node.op === '-') check(operand.type, 'number')
        const constant = operand.constant === undefined ? undefined
          : node.op === 'not' ? !truthy(operand.constant)
            : typeof operand.constant === 'number' ? -operand.constant : undefined
        return { type: node.op === 'not' ? 'boolean' : operand.type === 'null' ? 'null' : 'number', ...(constant !== undefined && { constant }) }
      }
      case 'logical': {
        const a = read(node.left, context).constant
        const b = read(node.right, context).constant
        const left = a === undefined ? undefined : truthy(a)
        const right = b === undefined ? undefined : truthy(b)
        const constant = node.op === 'and'
          ? left === false || right === false ? false : left === true && right === true ? true : undefined
          : left === true || right === true ? true : left === false && right === false ? false : undefined
        return { type: 'boolean', ...(constant !== undefined && { constant }) }
      }
      case 'ternary': {
        const condition = read(node.condition, context)
        const yes = read(node.consequent, context)
        const no = read(node.alternate, context)
        if (condition.constant !== undefined) return truthy(condition.constant) ? yes : no
        return { type: unionTypes([yes.type, no.type]) }
      }
      case 'binary': {
        const left = read(node.left, context)
        const right = read(node.right, context)
        if (node.op === '+' || node.op === '-' || node.op === '*' || node.op === '/' || node.op === '%') {
          check(left.type, 'number')
          check(right.type, 'number')
          return { type: left.type === 'null' || right.type === 'null' ? 'null' : 'number' }
        }
        if (node.op === 'in' || node.op === 'not in') {
          const item = listItem(right.type)
          if (item !== undefined && right.type !== 'unknown') check(left.type, item)
          else {
            check(right.type, { kind: 'union', types: ['string', { kind: 'list', item: 'unknown' }] })
            if (right.type === 'string') check(left.type, 'string')
          }
        } else if (node.op !== '==' && node.op !== '!=') {
          if (left.type !== 'null' && right.type !== 'null') {
            const comparable: ExprType = { kind: 'union', types: ['number', 'string', 'date', 'datetime'] }
            check(left.type, comparable)
            check(right.type, left.type === 'unknown' ? comparable : left.type)
          }
        }
        const constant = left.constant === undefined || right.constant === undefined
          ? undefined : compareConstants(node.op, left.constant, right.constant)
        return { type: 'boolean', ...(constant !== undefined && { constant }) }
      }
    }
  }

  const binding = read(expression, scope.context)
  return { binding, dependencies: [...dependencies] }
}

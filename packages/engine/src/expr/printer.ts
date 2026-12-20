import {
  COMPARISON_PRECEDENCE, INFIX_PRECEDENCE, NEGATION_PRECEDENCE, NOT_PRECEDENCE,
  POSTFIX_PRECEDENCE, TERNARY_PRECEDENCE,
} from './ast.js'
import type { Expression, Literal } from './ast.js'

function printLiteral(value: Literal['value']): string {
  if (typeof value === 'string') return JSON.stringify(value)
  const printed = String(value)
  if (typeof value !== 'number' || !printed.includes('e')) return printed

  const negative = printed.startsWith('-')
  const [significand = '', exponent = ''] = (negative ? printed.slice(1) : printed).split('e')
  const decimal = significand.indexOf('.')
  const digits = significand.replace('.', '')
  const point = (decimal === -1 ? digits.length : decimal) + Number(exponent)
  const magnitude = point <= 0 ? `0.${'0'.repeat(-point)}${digits}`
    : point >= digits.length ? digits.padEnd(point, '0')
      : `${digits.slice(0, point)}.${digits.slice(point)}`
  return negative ? `-${magnitude}` : magnitude
}

function render(expression: Expression, minPrecedence: number): string {
  let precedence: number
  let source: string
  switch (expression.kind) {
    case 'literal':
      return printLiteral(expression.value)
    case 'ref':
      return expression.name
    case 'contextRef':
      return `$${expression.name}`
    case 'list':
      return `[${expression.items.map(printExpression).join(', ')}]`
    case 'call':
      return `${expression.name}(${expression.args.map(printExpression).join(', ')})`
    case 'member':
      precedence = POSTFIX_PRECEDENCE
      source = `${render(expression.object, precedence)}.${expression.property}`
      break
    case 'index':
      precedence = POSTFIX_PRECEDENCE
      source = `${render(expression.object, precedence)}[${printExpression(expression.index)}]`
      break
    case 'unary':
      precedence = expression.op === '-' ? NEGATION_PRECEDENCE : NOT_PRECEDENCE
      source = expression.op === '-'
        ? `-${render(expression.operand, POSTFIX_PRECEDENCE)}`
        : `not ${render(expression.operand, NOT_PRECEDENCE)}`
      break
    case 'binary':
    case 'logical': {
      precedence = INFIX_PRECEDENCE[expression.op]
      const leftPrecedence = precedence === COMPARISON_PRECEDENCE ? precedence + 1 : precedence
      source = `${render(expression.left, leftPrecedence)} ${expression.op} ${render(expression.right, precedence + 1)}`
      break
    }
    case 'ternary':
      precedence = TERNARY_PRECEDENCE
      source = `${render(expression.condition, precedence + 1)} ? ${printExpression(expression.consequent)} : ${printExpression(expression.alternate)}`
      break
  }
  return precedence < minPrecedence ? `(${source})` : source
}

export function printExpression(expression: Expression): string {
  return render(expression, TERNARY_PRECEDENCE)
}

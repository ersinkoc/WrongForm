import { expect, test } from 'vitest'
import { evaluateExpression } from '../runtime/interpreter.js'
import { standardFunctions } from '../stdlib/index.js'
import type { Expression } from './ast.js'
import { parseExpression } from './parser.js'
import { printExpression } from './printer.js'

const literal = (value: string | number | boolean | null): Expression => ({ kind: 'literal', value })

function parsed(source: string): Expression {
  const result = parseExpression(source)
  if (!result.success) throw new Error(JSON.stringify(result.error))
  return result.data
}

function evaluateSource(source: string): unknown {
  return evaluateExpression(parsed(source), {
    values: {}, context: {}, locale: 'en',
    functions: new Map(standardFunctions.map(definition => [definition.name, definition])),
  }).value
}

test('printer removes unnecessary parentheses and preserves grouped comparisons and subtraction', () => {
  expect(printExpression(parsed('((a))&&!(b) || c - (d - e)'))).toBe('a and not b or c - (d - e)')
  expect(printExpression(parsed('(a < b) == c'))).toBe('(a < b) == c')
  const exponent = parsed('0.000000001')
  expect(printExpression(exponent)).toBe('0.000000001')
  expect(parsed(printExpression(parsed('1000000000000000000000')))).toEqual(parsed('1000000000000000000000'))
})

test('printed exponent literals evaluate back to their original value', () => {
  for (const [value, source] of [
    [1e-7, '0.0000001'],
    [-1e-7, '-0.0000001'],
    [-1.5e-7, '-0.00000015'],
    [-1e21, '-1000000000000000000000'],
  ] as const) {
    expect(printExpression(literal(value))).toBe(source)
    expect(evaluateSource(source)).toBe(value)
  }
})

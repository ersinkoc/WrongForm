import fc from 'fast-check'
import { expect, test } from 'vitest'
import type { BinaryOperator, Expression } from './ast.js'
import { lexExpression } from './lexer.js'
import { parseExpression, parseExpressionWithGroups } from './parser.js'
import { printExpression } from './printer.js'

const ref = (name: string): Expression => ({ kind: 'ref', name })
const literal = (value: string | number | boolean | null): Expression => ({ kind: 'literal', value })
const binary = (op: BinaryOperator, left: Expression, right: Expression): Expression => ({ kind: 'binary', op, left, right })

function parsed(source: string): Expression {
  const result = parseExpression(source)
  if (!result.success) throw new Error(JSON.stringify(result.error))
  return result.data
}

test('reports explicitly parenthesized subtrees without changing the AST or parse errors', () => {
  const source = '(first and second) and not (third or fourth)'
  const result = parseExpressionWithGroups(source)
  if (!result.success || result.data.expression.kind !== 'logical') return expect.unreachable()
  const { expression, groups } = result.data
  expect(expression).toEqual(parsed(source))
  expect(groups.size).toBe(2)
  expect(groups.has(expression.left)).toBe(true)
  expect(expression.right.kind === 'unary' && groups.has(expression.right.operand)).toBe(true)
  expect(groups.has(expression)).toBe(false)
  expect(parseExpressionWithGroups('(')).toEqual(parseExpression('('))
})

test('identifier paths distinguish a function call from member and index access', () => {
  expect(parsed('locale.isEqual($item.name, children[0].name, [null, true, false])')).toEqual({
    kind: 'call', name: 'locale.isEqual', args: [
      { kind: 'member', object: { kind: 'contextRef', name: 'item' }, property: 'name' },
      { kind: 'member', object: { kind: 'index', object: ref('children'), index: literal(0) }, property: 'name' },
      { kind: 'list', items: [literal(null), literal(true), literal(false)] },
    ],
  })
  expect(parsed('empty()')).toEqual({ kind: 'call', name: 'empty', args: [] })
  expect(parsed('[]')).toEqual({ kind: 'list', items: [] })
  expect(parsed('empty().next')).toEqual({ kind: 'member', object: parsed('empty()'), property: 'next' })
})

test('precedence matches WFX from postfix down to right associative ternary', () => {
  expect(parsed('-a[0].x + 1 * 2 % 3 / 4 - 5')).toEqual(binary('-',
    binary('+', { kind: 'unary', op: '-', operand: parsed('a[0].x') },
      binary('/', binary('%', binary('*', literal(1), literal(2)), literal(3)), literal(4))),
    literal(5),
  ))
  const comparison = binary('==', ref('a'), ref('b'))
  expect(parsed('!a == b && c not in [1] || d ? e : f ? g : h')).toEqual({
    kind: 'ternary',
    condition: {
      kind: 'logical', op: 'or', right: ref('d'),
      left: {
        kind: 'logical', op: 'and', left: { kind: 'unary', op: 'not', operand: comparison },
        right: binary('not in', ref('c'), { kind: 'list', items: [literal(1)] }),
      },
    },
    consequent: ref('e'),
    alternate: { kind: 'ternary', condition: ref('f'), consequent: ref('g'), alternate: ref('h') },
  })
  expect(parsed('not not b')).toEqual({ kind: 'unary', op: 'not', operand: { kind: 'unary', op: 'not', operand: ref('b') } })
})

test.each(['==', '!=', '<', '<=', '>', '>=', 'in', 'not in'] as const)('accepts the %s comparison', op => {
  expect(parsed(`a ${op} b`)).toEqual(binary(op, ref('a'), ref('b')))
})

test('lexeme spans use UTF-16 offsets and the lexer decodes string escapes', () => {
  expect(lexExpression('"😀" >= 12.25')).toMatchObject({ success: true, data: [
    { kind: 'literal', value: '😀', start: 0, end: 4 },
    { kind: '>=', start: 5, end: 7 },
    { kind: 'literal', value: 12.25, start: 8, end: 13 },
    { kind: 'eof', start: 13, end: 13 },
  ] })
  expect(parsed(String.raw`'a\n\r\t\b\f\u0041\\\''`)).toEqual(literal("a\n\r\t\b\fA\\'"))
  expect(parsed(String.raw`"say \"yes\""`)).toEqual(literal('say "yes"'))
})

test.each([
  ['', 0, 0], ['a < b < c', 6, 7], ['a === b', 4, 5], ['a +', 3, 3], ['$', 0, 1],
  ['a ? b', 5, 5], ['a.', 2, 2], ['a[b', 3, 3], ['[a,]', 3, 4], ['a(', 2, 2],
  ['(a', 2, 2], ['(a)()', 3, 4], ['a[0]()', 4, 5], ['"bad', 0, 4],
  ['"\\q"', 1, 3], ['"\\uQ000"', 1, 7], ['"a\nb"', 2, 3], ['--a', 1, 2],
  ['a == not b', 5, 8], ['a ! in b', 2, 3], ['a &&& b', 4, 5], ['1e2', 1, 3],
] as const)('invalid input %j returns a located syntax error', (source, start, end) => {
  expect(parseExpression(source)).toMatchObject({
    success: false, error: [{ code: 'expr.syntax', message: expect.any(String), start, end }],
  })
})

test('source and AST limits also cover long left-associated chains and nested parentheses', () => {
  expect(parseExpression(' '.repeat(1999) + 'a').success).toBe(true)
  expect(parseExpression('a'.repeat(2001))).toMatchObject({ success: false, error: [{ code: 'expr.too_long' }] })
  expect(parseExpression('a' + '.b'.repeat(31)).success).toBe(true)
  for (const source of ['a' + '.b'.repeat(32), 'a+'.repeat(32) + 'a', '('.repeat(32) + 'a' + ')'.repeat(32)]) {
    expect(parseExpression(source)).toMatchObject({ success: false, error: [{ code: 'expr.too_deep' }] })
  }
  expect(parseExpression('9'.repeat(400))).toMatchObject({ success: false, error: [{ code: 'expr.syntax' }] })
})

test('printer removes unnecessary parentheses and preserves grouped comparisons and subtraction', () => {
  expect(printExpression(parsed('((a))&&!(b) || c - (d - e)'))).toBe('a and not b or c - (d - e)')
  expect(printExpression(parsed('(a < b) == c'))).toBe('(a < b) == c')
  const exponent = parsed('0.000000001')
  expect(printExpression(exponent)).toBe('0.000000001')
  expect(parsed(printExpression(parsed('1000000000000000000000')))).toEqual(parsed('1000000000000000000000'))
})

function expressions(depth: number): fc.Arbitrary<Expression> {
  const names = fc.constantFrom('a', 'field_name', 'maxValue')
  const atoms = fc.oneof(
    names.map(ref), names.map<Expression>(name => ({ kind: 'contextRef', name })),
    fc.oneof(fc.string({ maxLength: 8 }), fc.integer({ min: 0, max: 1_000_000 }), fc.boolean(), fc.constant(null)).map(literal),
  )
  if (depth === 1) return atoms
  const child = expressions(depth - 1)
  return fc.oneof(
    atoms,
    fc.array(child, { maxLength: 2 }).map<Expression>(items => ({ kind: 'list', items })),
    fc.tuple(child, names).map<Expression>(([object, property]) => ({ kind: 'member', object, property })),
    fc.tuple(child, child).map<Expression>(([object, index]) => ({ kind: 'index', object, index })),
    fc.tuple(fc.constantFrom('-' as const, 'not' as const), child).map<Expression>(([op, operand]) => ({ kind: 'unary', op, operand })),
    fc.tuple(fc.constantFrom<BinaryOperator>('+', '-', '/', '*', '%', '==', '<', '>=', 'not in'), child, child)
      .map<Expression>(([op, left, right]) => binary(op, left, right)),
    fc.tuple(fc.constantFrom('and' as const, 'or' as const), child, child)
      .map<Expression>(([op, left, right]) => ({ kind: 'logical', op, left, right })),
    fc.tuple(child, child, child).map<Expression>(([condition, consequent, alternate]) => ({ kind: 'ternary', condition, consequent, alternate })),
    fc.tuple(fc.constantFrom('round', 'locale.format'), fc.array(child, { maxLength: 2 }))
      .map<Expression>(([name, args]) => ({ kind: 'call', name, args })),
  )
}

test('10,000 generated ASTs survive a canonical print and parse round trip', () => {
  fc.assert(fc.property(expressions(4), expression => {
    expect(parsed(printExpression(expression))).toEqual(expression)
  }), { numRuns: 10_000, seed: 2026 })
})

test('arbitrary malformed text yields a bounded issue or a parse result', () => {
  fc.assert(fc.property(fc.string({ maxLength: 2_100 }), source => {
    const result = parseExpression(source)
    if (result.success) return
    for (const issue of result.error) {
      expect(issue.start).toBeGreaterThanOrEqual(0)
      expect(issue.end).toBeGreaterThanOrEqual(issue.start)
      expect(issue.end).toBeLessThanOrEqual(source.length)
    }
  }), { numRuns: 500, seed: 2026 })
})

import { expect, test } from 'vitest'
import { parseExpression } from '../expr/parser.js'
import { inspectExpression } from './refs.js'
import type { ExprBinding, ExpressionScope, StaticIssue } from './refs.js'
import type { ExprFunctionSignature, ExprType } from './types.js'

const roots = new Map<string, ExprBinding>([
  ['score', { type: 'number', cells: ['score.value'], field: true }],
  ['values', { type: { kind: 'list', item: 'number' }, cells: ['values.value'], field: true }],
  ['unknownValue', { type: 'unknown' }], ['text', { type: 'string' }], ['moneyValue', { type: 'money' }],
])
const scope: ExpressionScope = {
  roots,
  context: new Map<string, ExprBinding>([
    ['item', { type: 'record', members: roots }],
    ['row', { type: 'unknown' }],
  ]),
  functions: new Map<string, ExprFunctionSignature>([
    ['label', { params: [{ type: 'unknown' }], returns: 'string', fieldArgs: [0] }],
    ['best', { params: [{ type: 'number' }, { type: 'number', optional: true }], returns: 'number', variadic: true }],
    ['getType', { params: [{ type: 'unknown' }], returns: args => args[0] ?? 'unknown' }],
    ['matches', { params: [{ type: 'string' }, { type: 'string' }], returns: 'boolean' }],
  ]),
}

function inspect(source: string) {
  const parsed = parseExpression(source)
  if (!parsed.success) throw new Error(JSON.stringify(parsed.error))
  const issues: StaticIssue[] = []
  const result = inspectExpression(parsed.data, scope, issue => issues.push(issue))
  return { ...result, issues }
}

test.each([
  ['score + 2', 'number'], ['-score', 'number'], ['-null', 'null'], ['2 + null', 'null'],
  ['moneyValue.amountMinor', 'number'], ['moneyValue.currency', 'string'], ['values[0]', 'number'],
  ['score == "2"', 'boolean'], ['"a" in "cat"', 'boolean'], ['score not in [1, 3, 5]', 'boolean'],
  ['best(1, 2, 3)', 'number'], ['best(1)', 'number'], ['getType(text)', 'string'],
  ['label(score)', 'string'], ['matches(text, "^WF")', 'boolean'], ['$row.bucket', 'unknown'],
  ['null.score', 'null'], ['$item["score"]', 'number'], ['$row["score"]', 'unknown'], ['$item[text]', 'unknown'],
] satisfies [string, ExprType][])('infers %s with a compatible type', (source, type) => {
  const result = inspect(source)
  expect(result.binding.type).toBe(type)
  expect(result.issues).toEqual([])
})

test.each([
  ['1 < 0', false], ['1 <= 1', true], ['3 > 2', true], ['3 >= 3', true], ['null > 3', false],
  ['"a" in "cat"', true], ['"b" not in "cat"', true], ['null == null', true], ['0 != false', true],
  ['true and false', false], ['false or true', true], ['true and 0', true], ['"" or null', true],
  ['not null', true], ['-3', -3], ['true ? 10 : 11', 10], ['null ? 10 : 11', 11],
])('folds a known literal value in %s', (source, constant) => {
  expect(inspect(source).binding.constant).toBe(constant)
})

test.each([
  ['best()', 'expr.type'], ['label(score, text)', 'expr.type'], ['best(1, 2, "a")', 'expr.type'],
  ['label(1)', 'expr.type'], ['matches("a", "(a+)+")', 'expr.regex_unsafe'], ['text[0]', 'expr.type'],
  ['values["wrong"]', 'expr.type'], ['score > text', 'expr.type'], ['text in 1', 'expr.type'],
  ['score in "123"', 'expr.type'], ['$item.missing', 'expr.unknown_ref'], ['moneyValue.missing', 'expr.unknown_ref'],
  ['missing', 'expr.unknown_ref'], ['$parent.score', 'expr.unknown_ref'],
])('reports an error for %s', (source, code) => {
  expect(inspect(source).issues).toContainEqual(expect.objectContaining({ code, severity: 'error' }))
})

test('tracks scoped members, dynamic indexing and non-constant branches', () => {
  expect(inspect('$item.score').dependencies).toEqual(['score.value'])
  expect(inspect('$item[text]').dependencies).toEqual(['score.value', 'values.value'])
  expect(inspect('score ? score : values').binding.type).toEqual({
    kind: 'union', types: ['number', { kind: 'list', item: 'number' }],
  })
  expect(inspect('unknownValue + 1').issues).toContainEqual(expect.objectContaining({ code: 'expr.type', severity: 'warning' }))
  expect(inspect('[1, "a"]').binding.type).toEqual({ kind: 'list', item: { kind: 'union', types: ['number', 'string'] } })
})

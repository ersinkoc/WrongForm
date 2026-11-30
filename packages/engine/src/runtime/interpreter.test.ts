import { expect, test, vi } from 'vitest'
import { parseExpression } from '../expr/parser.js'
import { standardFunctions } from '../stdlib/index.js'
import type { ExprFunctionDef, ExprValue } from '../stdlib/types.js'
import { EvaluationBudget } from './budget.js'
import { evaluateExpression } from './interpreter.js'
import type { EvaluationOptions } from './interpreter.js'

const options: EvaluationOptions = {
  values: { scores: [2, 4, 6], profile: { name: 'Ada', flags: { active: true } }, choice: 'en', qty: 2, price: 3 },
  context: { now: '2026-11-30T00:00:00Z', item: { score: 2 }, parent: { maximum: 6 } },
  locale: 'en',
  functions: new Map(standardFunctions.map(definition => [definition.name, definition])),
}

function evaluate(source: string, overrides?: Partial<EvaluationOptions>) {
  const result = parseExpression(source)
  if (!result.success) throw new Error(JSON.stringify(result.error))
  return evaluateExpression(result.data, { ...options, ...overrides })
}

test.each([
  ['profile.name', 'Ada'], ['profile["flags"].active', true], ['scores[1]', 4], ['[2, 3]', [2, 3]],
  ['-qty * price + 12 / 3 - 7 % 3', -3], ['qty ? price : 0', 3], ['null ? 0 : 1', 1],
  ['profile.missing', null], ['scores[9]', null], ['missing', null], ['missing.property', null],
  ['$now', '2026-11-30T00:00:00Z'], ['$item.score <= $parent.maximum', true], ['$remote.x', null],
  ['null + price', null], ['-null', null], ['null < price', false], ['qty >= 2', true], ['qty > 1', true],
  ['qty == "2"', false], ['null != 0', true], ['scores == [2, 4, 6]', true], ['scores in [[1], [2, 4, 6]]', true],
  ['4 in scores', true], ['1 not in scores', true], ['"da" in profile.name', true], ['"Ada" < "ada"', true],
  ['"\u{1F642}" > "\uE000"', true], ['if(qty, price, 0)', 3], ['not false and qty', true],
  ['map(scores, $item + $index)', [2, 5, 8]], ['sum(scores, $item * $parent.maximum)', 72],
  ['filter(scores, $item > 2)', [4, 6]], ['coalesce(null, profile.name, 0)', 'Ada'],
  ['matches("WF-21", "^WF-[0-9]{2}$")', true],
] satisfies [string, ExprValue][])('evaluates %s against the supplied input', (source, expected) => {
  expect(evaluate(source)).toEqual({ value: expected, diagnostics: [] })
})

test.each([
  ['qty / 0', 'expr.div_zero'], ['qty % 0', 'expr.div_zero'], ['-profile', 'expr.type'], ['qty + "1"', 'expr.type'],
  ['qty in 1', 'expr.type'], ['profile[0]', 'expr.type'], ['scores[-1]', 'expr.type'],
  ['qty.value', 'expr.type'], ['qty[0]', 'expr.type'], ['missingFunction()', 'expr.unknown_ref'],
  [`${'9'.repeat(180)} * ${'9'.repeat(180)}`, 'expr.invalid_number'],
] as const)('returns a diagnostic for %s', (source, code) => {
  expect(evaluate(source)).toMatchObject({ value: null, diagnostics: [{ code }] })
})

test('ordered comparisons return false with a diagnostic for unlike types', () => {
  expect(evaluate('qty < "1"')).toMatchObject({ value: false, diagnostics: [{ code: 'expr.type' }] })
})

test('short circuits conditions, logical operators and indexed lazy arguments', () => {
  const unselected = vi.fn<ExprFunctionDef['impl']>(() => { throw new Error('Not evaluated') })
  const functions = new Map(options.functions).set('failure', {
    name: 'failure', signature: { params: [], returns: 'number' }, impl: unselected,
  })
  for (const source of [
    'false and failure()', 'true or failure()', 'false ? failure() : 8',
    'if(false, failure(), 8)', 'coalesce(0, failure())',
  ]) expect(evaluate(source, { functions }).diagnostics).toEqual([])
  expect(unselected).not.toHaveBeenCalled()
  expect(evaluate('failure()', { functions })).toMatchObject({ value: null, diagnostics: [{ code: 'expr.fn_error' }] })
})

test('uses only own keys and passes field references through the label resolver', () => {
  expect(evaluate('profile.constructor').value).toBeNull()
  expect(evaluate('profile["toString"]').value).toBeNull()
  const label: EvaluationOptions['label'] = (reference, scope) =>
    reference.kind === 'ref' && reference.name === 'choice' && scope.values.choice === 'en' ? 'English' : null
  expect(evaluate('label(choice)', { label })).toEqual({ value: 'English', diagnostics: [] })
  expect(evaluate('label(choice)').value).toBeNull()
})

test('shares work across calls and stops a partially evaluated result', () => {
  const budget = new EvaluationBudget(4)
  expect(evaluate('qty + 1', { budget })).toEqual({ value: 3, diagnostics: [] })
  expect(evaluate('qty + 1', { budget })).toEqual({ value: null, diagnostics: [{ code: 'engine.budget_exceeded' }] })
  expect(evaluate('scores == [2, 4, 6]', { budget: new EvaluationBudget(7) })).toMatchObject({
    value: null, diagnostics: [{ code: 'engine.budget_exceeded' }],
  })
  expect(evaluate('matches("WF-21", "^WF-[0-9]{2}$")', { budget: new EvaluationBudget(7) })).toMatchObject({
    value: null, diagnostics: expect.arrayContaining([{ code: 'engine.budget_exceeded' }]),
  })
})

test('compares declared datetimes by UTC offset and fractional seconds', () => {
  const values = { a: '2026-11-29T23:50:00-01:00', b: '2026-11-30T00:00:00Z' }
  expect(evaluate('a > b', { values, typeOf: () => 'datetime' }).value).toBe(true)
  expect(evaluate('a > b', { values }).value).toBe(false)
  expect(evaluate('a > b', {
    values: { a: '2026-11-30T00:00:00.012Z', b: '2026-11-30T01:00:00.01+01:00' }, typeOf: () => 'datetime',
  }).value).toBe(true)
  expect(evaluate('a > b', { values: { a: 'invalid', b: values.b }, typeOf: () => 'datetime' })).toMatchObject({
    value: false, diagnostics: [{ code: 'expr.type' }],
  })
})

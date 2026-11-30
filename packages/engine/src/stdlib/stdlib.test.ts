import fc from 'fast-check'
import { expect, test } from 'vitest'
import { standardFunctions } from './index.js'
import type { ExprArgumentScope, ExprCallContext, ExprValue } from './types.js'

const functions = new Map(standardFunctions.map(definition => [definition.name, definition]))
const context: ExprCallContext = {
  locale: 'en', evaluate: () => null, diagnose: () => {},
}

function run(name: string, args: readonly ExprValue[], ctx = context): ExprValue {
  const definition = functions.get(name)
  if (!definition) throw new Error(`Unknown test function ${name}`)
  return definition.impl(args, ctx)
}

test.each([
  ['isEmpty', [null], true], ['isEmpty', [''], true], ['isEmpty', [[]], true],
  ['isEmpty', [{}], true], ['isEmpty', [{ line1: '', city: '', country: 'TR' }], true],
  ['isEmpty', [{ line1: 'Main St', city: '', country: '' }], false],
  ['isEmpty', [{ custom: '' }], false], ['isEmpty', [false], false], ['isFilled', [0], true],
  ['isFilled', [null], false],
  ['abs', [-3], 3], ['floor', [-1.4], -2], ['ceil', [1.4], 2],
  ['abs', [null], null], ['floor', ['3'], null], ['ceil', [Infinity], null],
  ['round', [1.005, 2], 1.01], ['round', [-1.005, 2], -1.01], ['round', [2.5], 3],
  ['round', [155, -1], 160], ['round', [0.00015, 4], 0.0002], ['round', [null, 2], null],
  ['round', [5, null], null], ['round', [5, 1.2], null], ['round', [1e300, 30], 1e300],
  ['min', [[5, null, -1]], -1], ['max', [null, 4, 3], 4], ['max', [[]], null],
  ['max', [[1, 'nan']], null], ['min', [null, null], null],
  ['clamp', [8, 1, 4], 4], ['clamp', [0, 1, 4], 1], ['clamp', [2, 1, 4], 2],
  ['clamp', [1, 4, 2], null], ['clamp', [null, 1, 4], null],
  ['sum', [[1, null, 2]], 3], ['avg', [[1, null, 2]], 1.5], ['sum', [[]], 0],
  ['sum', [[1, 'bad']], null], ['sum', [null], null], ['avg', [[]], null],
  ['count', [[null, 'x']], 2], ['count', [null], null], ['filter', [null, null], null],
  ['map', [null, null], null], ['any', [null, null], null], ['all', [null, null], null],
  ['any', [[], null], false], ['all', [[], null], true],
  ['pluck', [[{ a: 1 }, { b: 2 }, null], 'a'], [1, null, null]], ['pluck', [[], null], null],
  ['includes', [[{ b: 2, a: [1] }], { a: [1], b: 2 }], true], ['includes', [[1], '1'], false],
  ['includes', [null, 1], null], ['includes', [[1, [1]], [1, 2]], false],
  ['unique', [[1, '1', { x: 1 }, { x: 1 }, { y: 2 }, null, null]], [1, '1', { x: 1 }, { y: 2 }, null]],
  ['unique', [null], null], ['first', [[4, 5]], 4], ['last', [[4, 5]], 5], ['last', [[]], null],
  ['at', [[4, 5], -1], 5], ['at', [[4, 5], -3], null], ['at', [[4, 5], 1.5], null], ['at', [null, 0], null],
  ['len', ['A😀'], 3], ['len', [[1, 2, 3]], 3], ['len', [null], null],
  ['date', ['2024-02-29'], '2024-02-29'], ['date', ['1900-02-29'], null], ['date', [null], null],
  ['date', ['2024-13-02'], null], ['date', ['2024-01-00'], null],
  ['addDays', ['2024-02-28', 2], '2024-03-01'], ['addDays', ['2024-03-01', -1], '2024-02-29'],
  ['addDays', ['0000-01-01', -1], null], ['addDays', ['9999-12-31', 1], null],
  ['addMonths', ['2024-01-31', 1], '2024-02-29'], ['addMonths', ['2023-03-31', -1], '2023-02-28'],
  ['addMonths', ['0000-01-31', -1], null], ['addMonths', ['2024-01-01', 0.5], null],
  ['addYears', ['2024-02-29', 1], '2025-02-28'], ['addYears', [null, 1], null],
  ['diffDays', ['2024-03-01', '2024-02-28'], 2], ['diffDays', ['2024-02-28', '2024-03-01'], -2],
  ['diffDays', [null, '2024-03-01'], null], ['diffMonths', ['2024-02-28', '2024-01-31'], 0],
  ['diffMonths', ['2024-02-29', '2024-01-31'], 1], ['diffMonths', ['2024-01-31', '2024-02-29'], -1],
  ['diffYears', ['2025-02-28', '2024-02-29'], 1], ['diffYears', ['2025-02-27', '2024-02-29'], 0],
  ['diffYears', ['2024-01-01', null], null],
  ['year', ['0000-01-01'], 0], ['month', ['2026-06-04'], 6], ['day', ['2026-06-04'], 4],
  ['weekday', ['1970-01-01'], 4], ['weekday', ['2026-11-29'], 7], ['weekday', [null], null],
  ['isWeekend', ['2026-11-28'], true], ['isWeekend', ['2026-11-30'], false], ['isWeekend', [null], null],
] satisfies [string, ExprValue[], ExprValue][])('evaluates %s with the declared null and boundary rules (%#)', (name, args, result) => {
  expect(run(name, args)).toEqual(result)
})

test('conditional and coalesce clauses evaluate only requested lazy arguments', () => {
  const seen: number[] = []
  const values: readonly ExprValue[] = [null, 0, 'otherwise']
  const ctx: ExprCallContext = { ...context, evaluate(index) {
    seen.push(index)
    return values[index] ?? null
  } }
  expect(run('if', [0, null, null], ctx)).toBe(0)
  expect(run('if', [false, null, null], ctx)).toBe('otherwise')
  expect(run('coalesce', [null, null, null], ctx)).toBe(0)
  expect(run('coalesce', [null], ctx)).toBeNull()
  expect(seen).toEqual([1, 2, 0, 1, 0])
})

test('list predicates require true and the callback receives stable item indices', () => {
  const list = Object.freeze([1, 2, 3])
  const visited: number[] = []
  const predicate: ExprCallContext = { ...context, evaluate(index, scope) {
    if (index !== 1 || scope === undefined) throw new Error('Expected list argument scope')
    visited.push(scope.index)
    if (scope.item === 1) return 1
    return scope.item === 2
  } }
  expect(run('filter', [list, null], predicate)).toEqual([2])
  expect(run('count', [list, null], predicate)).toBe(1)
  expect(run('any', [list, null], predicate)).toBe(true)
  expect(run('all', [list, null], predicate)).toBe(false)
  expect(visited).toEqual([0, 1, 2, 0, 1, 2, 0, 1, 0])
  const project = (_: number, scope?: ExprArgumentScope): ExprValue => scope ? scope.index * 2 : null
  expect(run('map', [list, null], { ...context, evaluate: project })).toEqual([0, 2, 4])
  expect(run('sum', [list, null], { ...context, evaluate: project })).toBe(6)
  expect(run('avg', [list, null], { ...context, evaluate: project })).toBe(2)
})

test('list work is bounded and reports overlong lists', () => {
  const list = Object.freeze(Array.from({ length: 1002 }, (_, index) => index))
  const issues: string[] = []
  const ctx: ExprCallContext = { ...context, diagnose: issue => issues.push(issue) }
  expect(run('count', [list], ctx)).toBe(1000)
  expect(run('last', [list], ctx)).toBe(999)
  expect(issues).toEqual(['expr.list_limit', 'expr.list_limit'])
})

test('day arithmetic and difference remain inverses through Gregorian boundaries', () => {
  fc.assert(fc.property(
    fc.integer({ min: 29, max: 9971 }), fc.integer({ min: 1, max: 12 }),
    fc.integer({ min: 1, max: 28 }), fc.integer({ min: -10_000, max: 10_000 }),
    (year, month, day, delta) => {
      const before = `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`
      const after = run('addDays', [before, delta])
      expect(run('diffDays', [after, before])).toBe(delta)
    },
  ), { numRuns: 5_000, seed: 2026 })
})

test('the library produces the same result with frozen arguments and no clock or randomness', () => {
  const args = Object.freeze([Object.freeze([1, 2, null])])
  const before = Reflect.ownKeys(globalThis)
  const dateNow = Date.now
  const random = Math.random
  Date.now = () => { throw new Error('Clock read') }
  Math.random = () => { throw new Error('Random read') }
  try {
    expect(run('sum', args)).toBe(3)
    expect(run('sum', args)).toBe(3)
    expect(run('addDays', ['2024-02-29', 1])).toBe('2024-03-01')
    expect(Reflect.ownKeys(globalThis)).toEqual(before)
  } finally {
    Date.now = dateNow
    Math.random = random
  }
})

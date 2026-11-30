import { expect, test } from 'vitest'
import { standardFunctions } from './index.js'
import type { ExprCallContext, ExprValue } from './types.js'

const functions = new Map(standardFunctions.map(definition => [definition.name, definition]))
const file = Object.freeze({ fileId: 'fil_001', name: 'form.pdf', size: 1_048_576, mime: 'application/pdf' })
const context: ExprCallContext = { locale: 'tr', evaluate: () => null, diagnose: () => {} }

test.each([
  ['lower', ['Iİ'], 'ıi'], ['upper', ['iı'], 'İI'], ['trim', ['   abc  '], 'abc'],
  ['lower', [null], null], ['upper', [false], null], ['trim', [null], null],
  ['concat', ['a', null, 'b'], 'ab'], ['concat', [null], ''], ['concat', [1], null],
  ['contains', ['form', 'or'], true], ['contains', ['form', '.'], false], ['contains', [null, 'x'], null],
  ['startsWith', ['form', 'fo'], true], ['endsWith', ['form', 'rm'], true], ['endsWith', ['form', null], null],
  ['substring', ['wrongform', 5], 'form'], ['substring', ['wrongform', 5, 1], 'f'],
  ['substring', ['x', -1], null], ['substring', [null, 1], null], ['substring', ['x', 0, 0.5], null],
  ['replace', ['foo foo', 'foo', '$&'], '$& foo'], ['replace', ['text', 'unknown', 'x'], 'text'],
  ['replace', ['text', '', 'x'], 'xtext'], ['replace', ['text', 't', null], null],
  ['padStart', ['42', 4, '0'], '0042'], ['padStart', ['abc', 1, 'a'], 'abc'], ['padStart', ['abc', 10_001, 'x'], null],
  ['padStart', [null, 4, '0'], null], ['formatNumber', [1234.5, 2], '1.234,50'],
  ['formatNumber', [4.1, 0], '4'], ['formatNumber', [4.1, 21], null], ['formatNumber', [null, 2], null],
  ['money', [1.005, 'usd'], { amountMinor: 101, currency: 'USD' }],
  ['money', [-1.005, 'TRY'], { amountMinor: -101, currency: 'TRY' }],
  ['money', [123.5, 'JPY'], { amountMinor: 124, currency: 'JPY' }],
  ['money', [1.2345, 'KWD'], { amountMinor: 1235, currency: 'KWD' }],
  ['money', [1, '1AB'], null], ['money', [1, null], null], ['money', [Number.MAX_SAFE_INTEGER, 'EUR'], null],
  ['amount', [{ amountMinor: 12345, currency: 'EUR' }], 123.45],
  ['amount', [{ amountMinor: 123, currency: 'JPY' }], 123],
  ['amount', [{ amountMinor: 1.5, currency: 'EUR' }], null], ['amount', [null], null],
  ['fileCount', [file], 1], ['fileCount', [[file, null, file]], 2], ['fileCount', [[]], 0], ['fileCount', [null], 0],
  ['fileCount', [1], null], ['fileCount', [[file, {}]], null],
  ['totalSizeMb', [[file, null, file]], 2], ['totalSizeMb', [[{ ...file, size: 524288 }]], 0.5],
  ['totalSizeMb', [null], 0], ['totalSizeMb', [file], null], ['totalSizeMb', [[{}]], null],
  ['matches', ['WF-44', '^WF-[0-9]{2}$'], true], ['matches', ['X-44', '^WF-[0-9]{2}$'], false],
  ['matches', [null, '^WF'], null], ['matches', ['WF', null], null],
  ['label', [null], null],
] satisfies [string, ExprValue[], ExprValue][])('evaluates %s deterministically without modifying the frozen arguments (%#)', (name, args, value) => {
  const fn = functions.get(name)
  expect(fn).toBeDefined()
  const frozen = Object.freeze(args)
  expect(fn?.impl(frozen, context)).toEqual(value)
  expect(fn?.impl(frozen, context)).toEqual(value)
})

test('locale fallback and option labels come from the injected call context', () => {
  const fallback = { ...context, locale: 'x-tenant' }
  expect(functions.get('lower')?.impl(['I'], fallback)).toBe('i')
  expect(functions.get('upper')?.impl(['i'], fallback)).toBe('I')
  expect(functions.get('formatNumber')?.impl([1234.5, 2], fallback)).toBe('1,234.50')
  expect(functions.get('label')?.impl(['a'], { ...context, label: index => index === 0 ? 'Seçenek A, Seçenek B' : null }))
    .toBe('Seçenek A, Seçenek B')
  expect(functions.get('label')?.signature.fieldArgs).toEqual([0])
})

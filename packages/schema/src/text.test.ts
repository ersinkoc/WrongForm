import { expect, test } from 'vitest'
import { parseInterpolation, resolveText } from './text.js'

test('localized text is selected by exact locale and then default locale', () => {
  expect(resolveText({ tr: 'Merhaba', en: 'Hello' }, 'tr', 'en')).toBe('Merhaba')
  expect(resolveText({ en: 'Hello' }, 'en-GB', 'en')).toBe('Hello')
  expect(resolveText({ en: 'Hello', tr: '' }, 'tr', 'en')).toBe('')
  expect(resolveText({}, 'de', 'en')).toBe('')
})

test('interpolation preserves surrounding text and quoted closing braces', () => {
  expect(parseInterpolation('Hello {{ first_name }} {{ if(true, "\\"}}", "") }}!')).toEqual([
    { kind: 'text', value: 'Hello ' },
    { kind: 'expression', source: 'first_name' },
    { kind: 'text', value: ' ' },
    { kind: 'expression', source: 'if(true, "\\"}}", "")' },
    { kind: 'text', value: '!' },
  ])
})

test('empty text and incomplete interpolation preserve their literal meaning', () => {
  expect(parseInterpolation('')).toEqual([])
  expect(parseInterpolation('before {{ unclosed')).toEqual([{ kind: 'text', value: 'before {{ unclosed' }])
  expect(parseInterpolation('{{a}}{{b}}')).toEqual([
    { kind: 'expression', source: 'a' }, { kind: 'expression', source: 'b' },
  ])
})

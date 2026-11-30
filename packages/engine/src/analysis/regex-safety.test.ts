import { expect, test } from 'vitest'
import { checkRegexSafety } from './regex-safety.js'

test.each([
  '', '^WF-[0-9]{2,6}$', '(?:ab|cd){2}', 'a+?', '(ab+)(cd)*', '(?=ab)ab',
  String.raw`[()?+{}]{4}`, String.raw`^\(\+\)$`, String.raw`\u{1F642}+`, String.raw`\p{Letter}+`,
  '(?<code>WF)', 'a'.repeat(200),
])('accepts Unicode syntax within the permitted pattern rules (%#)', source => {
  expect(checkRegexSafety(source)).toEqual({ success: true, data: source, value: source })
})

test.each([
  ['(a+)+', 'nested_quantifier'], ['((ab{2})c)*', 'nested_quantifier'], ['(?:x?)?', 'nested_quantifier'],
  [String.raw`(.)\1`, 'backreference'], [String.raw`(?<part>x)\k<part>`, 'backreference'],
  ['(?<=a)b', 'lookbehind'], ['(?<!a)b', 'lookbehind'],
  ['[a', 'syntax'], ['(b', 'syntax'], ['a{5,2}', 'syntax'], ['a**', 'syntax'], ['a'.repeat(201), 'length'],
])('rejects a disallowed or malformed pattern (%#)', (source, reason) => {
  expect(checkRegexSafety(source)).toMatchObject({ success: false, error: [{ code: 'expr.regex_unsafe', reason }] })
})

import { expect, test } from 'vitest'
import { matchSafePattern } from './pattern.js'

test.each([
  ['wf', 'wf'], ['prefix-WF-123', 'WF-[0-9]{2,6}$'], ['wf', '^(?:wf|fm)$'], ['fm', '^(?:wf|fm)$'],
  ['prefix', '^(?:wf|fm)$'], ['å🙂', '^\\p{Letter}\\u{1F642}$'], ['🙂', '^\\uD83D\\uDE42$'],
  ['🙂', '^.$'], ['🙂', '^..$'], ['x', '(?<named>x)'], ['x', '(?:x){0}'],
  ['bb', 'a*?b+'], ['b', 'a?b+'], ['a', 'a+b+'], ['(a)+', '\\(a\\)\\+'],
  ['FORM', '(?i:^form$)'], ['x\nWF', '(?m:^WF$)'], ['WF', '(?=WF)\\w+'], ['WA', '(?!WF)\\w+'],
  ['WF', '^(?!WF)\\w+'], ['WF', '\\bW'], ['abc', '(?:){50}'], ['code-42', '\\w+-\\x34\\u0032'],
  ['test', '[^0-9]'], ['2', '[^0-9]'], ['[', '[\\[]'], ['?', '[?]'], ['a\nb', '(?s:^a.b$)'],
  ['ac', 'a(bc|c)$'], ['aaac', '^a{1,3}c$'], ['aaaac', '^a{1,3}c$'],
])('matches the same as native Unicode syntax within the engine budget (%#)', (text, pattern) => {
  expect(matchSafePattern(text, pattern)).toEqual({ matched: new RegExp(pattern, 'u').test(text) })
})

test('matches fail safely for invalid syntax, long input and exhausted work', () => {
  expect(matchSafePattern('WF', '[')).toEqual({ matched: false, diagnostic: 'expr.regex_unsafe' })
  expect(matchSafePattern('a'.repeat(10_001), 'a')).toEqual({ matched: false })
  expect(matchSafePattern('text', '[a-z]{2}', 1)).toEqual({ matched: false, diagnostic: 'expr.regex_budget' })
})

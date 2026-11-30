import { Err, Ok } from '@oxog/vld'
import type { Result } from '@oxog/vld'

export const MAX_PATTERN_LENGTH = 200

export interface RegexIssue {
  code: 'expr.regex_unsafe'
  reason: 'length' | 'nested_quantifier' | 'backreference' | 'lookbehind' | 'syntax'
  message: string
}

const BRACED_QUANTIFIER = /^\{[0-9]+(?:,[0-9]*)?\}/
const BACKREFERENCE = /^[1-9]$/

export function checkRegexSafety(pattern: string): Result<string, RegexIssue[]> {
  const fail = (reason: RegexIssue['reason'], message: string) => Err<RegexIssue[]>([{ code: 'expr.regex_unsafe', reason, message }])
  if (pattern.length > MAX_PATTERN_LENGTH) return fail('length', `Pattern exceeds ${MAX_PATTERN_LENGTH} characters.`)

  const groups = [false]
  let inClass = false
  let quantifiedGroup = false
  for (let index = 0; index < pattern.length; index++) {
    const char = pattern.charAt(index)
    if (char === '\\') {
      const escape = pattern.charAt(++index)
      if (!inClass && (BACKREFERENCE.test(escape) || escape === 'k')) {
        return fail('backreference', 'Backreferences are unavailable in form patterns.')
      }
      if (['u', 'p', 'P'].includes(escape) && pattern.charAt(index + 1) === '{') {
        const end = pattern.indexOf('}', index + 2)
        if (end !== -1) index = end
      }
      quantifiedGroup = false
      continue
    }
    if (char === '[') {
      inClass = true
      quantifiedGroup = false
      continue
    }
    if (inClass) {
      if (char === ']') inClass = false
      continue
    }
    if (char === '(') {
      groups.push(false)
      if (pattern.startsWith('(?<=', index) || pattern.startsWith('(?<!', index)) {
        return fail('lookbehind', 'Lookbehind is unavailable in form patterns.')
      }
      if (pattern.charAt(index + 1) === '?') {
        index++
        if (pattern.charAt(index + 1) === '<') {
          const end = pattern.indexOf('>', index + 2)
          if (end !== -1) index = end
        }
      }
      quantifiedGroup = false
      continue
    }
    if (char === ')' && groups.length > 1) {
      quantifiedGroup = groups.pop() === true
      if (quantifiedGroup) groups[groups.length - 1] = true
      continue
    }
    const bounded = char === '{' ? BRACED_QUANTIFIER.exec(pattern.slice(index))?.[0] : undefined
    if (char === '*' || char === '+' || char === '?' || bounded) {
      if (quantifiedGroup) return fail('nested_quantifier', 'Quantified groups cannot contain another quantifier.')
      groups[groups.length - 1] = true
      if (bounded) index += bounded.length - 1
      if (pattern.charAt(index + 1) === '?') index++
    }
    quantifiedGroup = false
  }
  try {
    // Syntax validation only. Runtime matching has a separate work budget.
    new RegExp(pattern, 'u')
    return Ok(pattern)
  } catch {
    return fail('syntax', 'Invalid Unicode pattern syntax.')
  }
}

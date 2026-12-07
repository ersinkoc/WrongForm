import { checkRegexSafety } from '../analysis/regex-safety.js'

export const MAX_PATTERN_INPUT_LENGTH = 10_000
export const MAX_PATTERN_STEPS = 200_000

type Pattern =
  | { kind: 'atom'; regex: RegExp }
  | { kind: 'sequence' | 'choice'; parts: Pattern[] }
  | { kind: 'repeat'; part: Pattern; min: number; max: number }
  | { kind: 'lookahead'; part: Pattern; negate: boolean }

export interface PatternMatch {
  matched: boolean
  diagnostic?: 'expr.regex_unsafe' | 'expr.regex_budget'
}

const QUANTIFIER = /^\{([0-9]+)(?:(,)([0-9]*))?\}/
const SURROGATE_PAIR = /^\\u[dD][89aAbB][0-9a-fA-F]{2}\\u[dD][c-fC-F][0-9a-fA-F]{2}/
const NO_POSITIONS: readonly number[] = Object.freeze([])

class PatternReader {
  #offset = 0

  readonly #source: string

  constructor(source: string) {
    this.#source = source
  }

  read(flags = ''): Pattern {
    const alternatives = [this.#sequence(flags)]
    while (this.#peek() === '|') {
      this.#offset++
      alternatives.push(this.#sequence(flags))
    }
    return alternatives.length === 1 ? alternatives[0] ?? { kind: 'sequence', parts: [] } : { kind: 'choice', parts: alternatives }
  }

  #peek(): string {
    return this.#source.charAt(this.#offset)
  }

  #sequence(flags: string): Pattern {
    const parts: Pattern[] = []
    while (this.#offset < this.#source.length && this.#peek() !== '|' && this.#peek() !== ')') {
      const atom = this.#atom(flags)
      const limits = this.#quantifier()
      parts.push(limits ? { kind: 'repeat', part: atom, ...limits } : atom)
    }
    return parts.length === 1 && parts[0] ? parts[0] : { kind: 'sequence', parts }
  }

  #atom(flags: string): Pattern {
    const start = this.#offset
    const char = this.#source.charAt(this.#offset++)
    if (char === '(') return this.#group(flags)
    if (char === '[') {
      while (this.#offset < this.#source.length) {
        if (this.#peek() === ']') {
          this.#offset++
          break
        }
        if (this.#peek() === '\\') this.#offset++
        this.#offset++
      }
    } else if (char === '\\') this.#escape(start)
    else if ((this.#source.codePointAt(start) ?? 0) > 0xffff) this.#offset++
    // The full pattern was validated; each native matcher handles one character class,
    // escaped character, literal or zero-width assertion at a specified offset.
    return { kind: 'atom', regex: new RegExp(this.#source.slice(start, this.#offset), `uy${flags}`) }
  }

  #escape(start: number): void {
    const kind = this.#source.charAt(this.#offset++)
    if ((kind === 'u' || kind === 'p' || kind === 'P') && this.#peek() === '{') {
      this.#offset = this.#source.indexOf('}', this.#offset + 1) + 1
    } else if (kind === 'u') {
      this.#offset = SURROGATE_PAIR.test(this.#source.slice(start)) ? start + 12 : this.#offset + 4
    } else if (kind === 'x') this.#offset += 2
    else if (kind === 'c') this.#offset++
  }

  #group(flags: string): Pattern {
    let assertion: string | undefined
    if (this.#peek() === '?') {
      const prefix = this.#source.charAt(++this.#offset)
      if (prefix === '=' || prefix === '!') {
        assertion = prefix
        this.#offset++
      } else if (prefix === '<') {
        this.#offset = this.#source.indexOf('>', this.#offset) + 1
      } else {
        const end = this.#source.indexOf(':', this.#offset)
        const [enable = '', disable = ''] = this.#source.slice(this.#offset, end).split('-')
        flags = [...'ims'].filter(flag => (flags.includes(flag) || enable.includes(flag)) && !disable.includes(flag)).join('')
        this.#offset = end + 1
      }
    }
    const part = this.read(flags)
    this.#offset++
    return assertion ? { kind: 'lookahead', part, negate: assertion === '!' } : part
  }

  #quantifier(): { min: number; max: number } | undefined {
    const token = this.#peek()
    let min: number
    let max: number
    if (token === '?' || token === '*' || token === '+') {
      min = token === '+' ? 1 : 0
      max = token === '?' ? 1 : Infinity
      this.#offset++
    } else if (token === '{') {
      const match = QUANTIFIER.exec(this.#source.slice(this.#offset))
      if (!match) return
      min = Number(match[1])
      max = match[2] ? match[3] ? Number(match[3]) : Infinity : min
      this.#offset += match[0].length
    } else {
      return
    }
    // Greediness cannot change whether at least one path matches.
    if (this.#peek() === '?') this.#offset++
    return { min, max }
  }
}

class PatternMatcher {
  readonly #memo = new Map<Pattern, Map<number, readonly number[]>>()
  exhausted = false

  readonly #text: string
  #steps: number
  readonly #sharedSpend: ((count: number) => boolean) | undefined

  constructor(text: string, steps: number, sharedSpend?: (count: number) => boolean) {
    this.#text = text
    this.#steps = steps
    this.#sharedSpend = sharedSpend
  }

  #spend(count = 1): boolean {
    if (count <= this.#steps && (this.#sharedSpend?.(count) ?? true)) {
      this.#steps -= count
      return true
    }
    this.exhausted = true
    return false
  }

  #merge(output: Set<number>, positions: readonly number[]): void {
    if (!this.#spend(positions.length)) return
    for (const position of positions) output.add(position)
  }

  #follow(pattern: Pattern, positions: readonly number[]): readonly number[] {
    const result = new Set<number>()
    for (const position of positions) {
      this.#merge(result, this.#ends(pattern, position))
      if (this.exhausted) break
    }
    return [...result]
  }

  #repeat(pattern: Extract<Pattern, { kind: 'repeat' }>, start: number): readonly number[] {
    const accepted = new Set<number>()
    let positions: readonly number[] = [start]
    for (let count = 0; count <= pattern.max && !this.exhausted; count++) {
      if (count >= pattern.min) this.#merge(accepted, positions)
      if (count === pattern.max) break
      const next = this.#follow(pattern.part, positions)
      if (next.length === 0 || !this.#spend(next.length)) break
      if (next.length === positions.length) {
        const nextSet = new Set(next)
        if (positions.every(position => nextSet.has(position))) {
          // The same set at consecutive repetitions is a fixed point even at a very large bound.
          if (count < pattern.min) this.#merge(accepted, next)
          break
        }
      }
      positions = next
    }
    return [...accepted]
  }

  #evaluate(pattern: Pattern, start: number): readonly number[] {
    switch (pattern.kind) {
      case 'atom': {
        pattern.regex.lastIndex = start
        return pattern.regex.exec(this.#text) ? [pattern.regex.lastIndex] : NO_POSITIONS
      }
      case 'sequence': {
        let positions: readonly number[] = [start]
        for (const part of pattern.parts) {
          positions = this.#follow(part, positions)
          if (positions.length === 0 || this.exhausted) break
        }
        return positions
      }
      case 'choice': {
        const positions = new Set<number>()
        for (const part of pattern.parts) {
          this.#merge(positions, this.#ends(part, start))
          if (this.exhausted) break
        }
        return [...positions]
      }
      case 'repeat':
        return this.#repeat(pattern, start)
      case 'lookahead':
        return (this.#ends(pattern.part, start).length > 0) !== pattern.negate ? [start] : NO_POSITIONS
    }
  }

  #ends(pattern: Pattern, start: number): readonly number[] {
    if (!this.#spend()) return NO_POSITIONS
    let positions = this.#memo.get(pattern)
    const known = positions?.get(start)
    if (known) return known
    if (!positions) {
      positions = new Map()
      this.#memo.set(pattern, positions)
    }
    const result = this.#evaluate(pattern, start)
    positions.set(start, result)
    return result
  }

  search(pattern: Pattern): boolean {
    for (let start = 0; start <= this.#text.length && !this.exhausted;) {
      if (this.#ends(pattern, start).length && !this.exhausted) return true
      start += (this.#text.codePointAt(start) ?? 0) > 0xffff ? 2 : 1
    }
    return false
  }
}

export function matchSafePattern(
  text: string, source: string, maxSteps = MAX_PATTERN_STEPS, sharedSpend?: (count: number) => boolean,
): PatternMatch {
  if (text.length > MAX_PATTERN_INPUT_LENGTH) return { matched: false }
  if (!checkRegexSafety(source).success) return { matched: false, diagnostic: 'expr.regex_unsafe' }
  const budget = Number.isSafeInteger(maxSteps) && maxSteps >= 0 ? Math.min(maxSteps, MAX_PATTERN_STEPS) : MAX_PATTERN_STEPS
  try {
    const pattern = new PatternReader(source).read()
    const matcher = new PatternMatcher(text, budget, sharedSpend)
    const matched = matcher.search(pattern)
    return matcher.exhausted ? { matched: false, diagnostic: 'expr.regex_budget' } : { matched }
  } catch {
    return { matched: false, diagnostic: 'expr.regex_unsafe' }
  }
}

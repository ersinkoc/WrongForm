import { Err, Ok } from '@oxog/vld'
import type { Result } from '@oxog/vld'
import type { BinaryOperator, Literal, LogicalOperator } from './ast.js'
import { MAX_EXPRESSION_LENGTH, syntaxIssue } from './errors.js'
import type { ExpressionIssue, Span } from './errors.js'

type SymbolKind = Exclude<BinaryOperator, 'not in'> | LogicalOperator | 'not' | '!'
  | '(' | ')' | '[' | ']' | ',' | '.' | '?' | ':' | 'eof'

type SymbolToken = Span & { kind: SymbolKind }
type NameToken = Span & { kind: 'identifier' | 'context'; value: string }
type LiteralToken = Span & { kind: 'literal'; value: Literal['value'] }
export type Token = SymbolToken | NameToken | LiteralToken

const SYMBOLS: ReadonlyMap<string, SymbolKind> = new Map([
  ['(', '('], [')', ')'], ['[', '['], [']', ']'], [',', ','], ['.', '.'], ['?', '?'], [':', ':'],
  ['+', '+'], ['-', '-'], ['*', '*'], ['/', '/'], ['%', '%'],
  ['<', '<'], ['>', '>'], ['<=', '<='], ['>=', '>='], ['==', '=='], ['!=', '!='],
  ['!', '!'], ['&&', 'and'], ['||', 'or'], ['and', 'and'], ['or', 'or'], ['not', 'not'], ['in', 'in'],
])

const ESCAPES: ReadonlyMap<string, string> = new Map([
  ['"', '"'], ["'", "'"], ['\\', '\\'],
  ['n', '\n'], ['r', '\r'], ['t', '\t'], ['b', '\b'], ['f', '\f'],
])

const LETTER = /^[a-zA-Z]$/
const IDENTIFIER_PART = /^[a-zA-Z0-9_]$/
const DIGIT = /^[0-9]$/

function stringToken(source: string, start: number): Result<LiteralToken, ExpressionIssue[]> {
  const delimiter = source.charAt(start)
  let value = ''
  for (let cursor = start + 1; cursor < source.length; cursor++) {
    const char = source.charAt(cursor)
    if (char === delimiter) return Ok({ kind: 'literal', value, start, end: cursor + 1 })
    if (char === '\n' || char === '\r') {
      return Err([syntaxIssue('Line break in string literal.', { start: cursor, end: cursor + 1 })])
    }
    if (char !== '\\') {
      value += char
      continue
    }

    const escape = source.charAt(cursor + 1)
    if (escape === 'u') {
      const hex = source.slice(cursor + 2, cursor + 6)
      if (!/^[0-9a-fA-F]{4}$/.test(hex)) {
        return Err([syntaxIssue('Invalid Unicode escape.', { start: cursor, end: Math.min(cursor + 6, source.length) })])
      }
      value += String.fromCharCode(Number.parseInt(hex, 16))
      cursor += 5
      continue
    }
    const decoded = ESCAPES.get(escape)
    if (decoded === undefined) {
      return Err([syntaxIssue('Invalid string escape.', { start: cursor, end: Math.min(cursor + 2, source.length) })])
    }
    value += decoded
    cursor++
  }
  return Err([syntaxIssue('Unterminated string literal.', { start, end: source.length })])
}

export function lexExpression(source: string): Result<Token[], ExpressionIssue[]> {
  if (source.length > MAX_EXPRESSION_LENGTH) {
    return Err([{
      code: 'expr.too_long',
      message: `Expression source exceeds ${MAX_EXPRESSION_LENGTH} characters.`,
      start: MAX_EXPRESSION_LENGTH,
      end: source.length,
    }])
  }
  const tokens: Token[] = []
  let cursor = 0
  while (cursor < source.length) {
    const start = cursor
    const char = source.charAt(cursor++)
    if (/\s/.test(char)) continue
    if (char === '"' || char === "'") {
      const result = stringToken(source, start)
      if (!result.success) return result
      tokens.push(result.data)
      cursor = result.data.end
      continue
    }
    if (DIGIT.test(char)) {
      while (DIGIT.test(source.charAt(cursor))) cursor++
      if (source.charAt(cursor) === '.' && DIGIT.test(source.charAt(cursor + 1))) {
        cursor++
        while (DIGIT.test(source.charAt(cursor))) cursor++
      }
      const value = Number(source.slice(start, cursor))
      if (!Number.isFinite(value)) return Err([syntaxIssue('Number is outside the finite range.', { start, end: cursor })])
      tokens.push({ kind: 'literal', value, start, end: cursor })
      continue
    }
    if (char === '$' || LETTER.test(char)) {
      if (char === '$' && !LETTER.test(source.charAt(cursor))) {
        return Err([syntaxIssue('Expected a context name after $.', { start, end: cursor })])
      }
      while (IDENTIFIER_PART.test(source.charAt(cursor))) cursor++
      const word = source.slice(start, cursor)
      const span = { start, end: cursor }
      const keyword = SYMBOLS.get(word)
      if (char === '$') tokens.push({ ...span, kind: 'context', value: word.slice(1) })
      else if (word === 'true' || word === 'false') tokens.push({ ...span, kind: 'literal', value: word === 'true' })
      else if (word === 'null') tokens.push({ ...span, kind: 'literal', value: null })
      else if (keyword) tokens.push({ ...span, kind: keyword })
      else tokens.push({ ...span, kind: 'identifier', value: word })
      continue
    }
    const compound = SYMBOLS.get(char + source.charAt(cursor))
    const symbol = SYMBOLS.get(char)
    if (compound && cursor < source.length) tokens.push({ kind: compound, start, end: ++cursor })
    else if (symbol) tokens.push({ kind: symbol, start, end: cursor })
    else return Err([syntaxIssue('Unexpected character.', { start, end: cursor })])
  }
  tokens.push({ kind: 'eof', start: cursor, end: cursor })
  return Ok(tokens)
}

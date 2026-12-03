type IssueCode = 'too_large' | 'invalid_syntax' | 'unsafe_rule' | 'unsafe_selector' | 'unsafe_value'
interface CssIssue { readonly code: IssueCode; readonly offset: number }
type CssResult = { readonly success: true; readonly css: string } | { readonly success: false; readonly issue: CssIssue }
type TokenKind = 'word' | 'space' | 'string' | 'punctuation'
interface Token { readonly kind: TokenKind; readonly value: string; readonly offset: number }

const maximumBytes = 20 * 1024
const space = /[ \t\n\r\f]/u
const punctuation = new Set('{}()[];,:@')
const media = /^@media[ \t\n\r\f]+[A-Za-z0-9 \t\n\r\f(),.:%<>=+/-]+$/iu
const position = /^(?:static|relative|absolute|sticky)(?:\s*!\s*important)?$/iu
const raster = /^data:image\/(?:png|jpeg|gif|webp|avif);base64,[A-Za-z0-9+/]+={0,2}$/iu
const harmlessFunctions = new Set([
  'var', 'calc', 'min', 'max', 'clamp', 'round', 'mod', 'rem',
  'rgb', 'rgba', 'hsl', 'hsla', 'hwb', 'lab', 'lch', 'oklab', 'oklch', 'color', 'color-mix', 'light-dark',
  'linear-gradient', 'radial-gradient', 'conic-gradient', 'repeating-linear-gradient', 'repeating-radial-gradient', 'repeating-conic-gradient',
  'repeat', 'minmax', 'fit-content', 'translate', 'translatex', 'translatey', 'translate3d', 'scale', 'scalex', 'scaley',
  'rotate', 'rotatex', 'rotatey', 'skew', 'matrix', 'cubic-bezier', 'steps', 'circle', 'ellipse', 'inset', 'polygon',
  'blur', 'brightness', 'contrast', 'grayscale', 'hue-rotate', 'invert', 'opacity', 'saturate', 'sepia', 'drop-shadow',
])

class CssError extends Error {
  constructor(readonly issue: CssIssue) { super(issue.code) }
}

function fail(code: IssueCode, offset: number): never {
  throw new CssError({ code, offset })
}

function at(source: string, offset: number) {
  return source.charAt(offset)
}

function tokenize(source: string): Token[] {
  const tokens: Token[] = []
  for (let offset = 0; offset < source.length;) {
    const character = at(source, offset)
    if (source.startsWith('/*', offset)) {
      const end = source.indexOf('*/', offset + 2)
      if (end < 0) fail('invalid_syntax', offset)
      tokens.push({ kind: 'space', value: ' ', offset })
      offset = end + 2
      continue
    }

    let end = offset + 1
    let kind: TokenKind = 'word'
    if (character === '"' || character === "'") {
      kind = 'string'
      end = source.indexOf(character, end)
      if (end < 0 || /[\r\n\f]/u.test(source.slice(offset, end))) fail('invalid_syntax', offset)
      end += 1
    } else if (space.test(character)) {
      kind = 'space'
      while (space.test(at(source, end))) end += 1
    } else if (punctuation.has(character)) {
      kind = 'punctuation'
    } else {
      while (end < source.length && !space.test(at(source, end)) && !punctuation.has(at(source, end)) &&
        at(source, end) !== '"' && at(source, end) !== "'" && !source.startsWith('/*', end)) end += 1
    }
    tokens.push({ kind, value: source.slice(offset, end), offset })
    offset = end
  }
  return tokens
}

const text = (tokens: readonly Token[]) => tokens.map(token => token.value).join('').trim()

function readUntil(tokens: readonly Token[], start: number, delimiters: ReadonlySet<string>) {
  const closing: string[] = []
  for (let index = start; index < tokens.length; index += 1) {
    const token = tokens[index]!
    if (token.kind !== 'punctuation') continue
    if (closing.length === 0 && delimiters.has(token.value)) {
      return { read: tokens.slice(start, index), end: index + 1, delimiter: token.value }
    }
    if (token.value === '(' || token.value === '[') closing.push(token.value === '(' ? ')' : ']')
    else if ((token.value === ')' || token.value === ']') && closing.pop() !== token.value) fail('invalid_syntax', token.offset)
    else if (token.value === '{' || token.value === '}') fail('invalid_syntax', token.offset)
  }
  if (closing.length) fail('invalid_syntax', tokens.at(-1)?.offset ?? 0)
  return { read: tokens.slice(start), end: tokens.length, delimiter: null }
}

function split(tokens: readonly Token[], delimiter: string) {
  const result: Token[][] = []
  const delimiters = new Set([delimiter])
  let start = 0
  for (;;) {
    const part = readUntil(tokens, start, delimiters)
    result.push(part.read)
    if (part.delimiter === null) return result
    start = part.end
  }
}

function scopeSelector(selector: readonly Token[]) {
  const value = text(selector)
  const syntax = text(selector.filter(token => token.kind !== 'string'))
  const offset = selector[0]?.offset ?? 0
  if (!value) fail('invalid_syntax', offset)
  if (value.toLowerCase() === ':scope') return '.wf-form'
  if (/^[+~|]|[&@<]|:scope\b/iu.test(syntax)) fail('unsafe_selector', offset)
  return '.wf-form ' + value
}

function validateValue(tokens: readonly Token[], atOffset: number) {
  for (let index = 0; index < tokens.length; index += 1) {
    const token = tokens[index]!
    if (token.kind !== 'punctuation') continue
    if (token.value === '@' || token.value === '{' || token.value === '}') fail('unsafe_value', token.offset)
    const previous = tokens[index - 1]
    if (token.value !== '(' || previous?.kind !== 'word') continue
    const name = previous.value.toLowerCase()
    if (name === 'url') {
      const argument = readUntil(tokens, index + 1, new Set([')']))
      const value = text(argument.read)
      const unquoted = /^(["'])(.*)\1$/u.exec(value)?.[2] ?? value
      if (!argument.delimiter || !raster.test(unquoted)) fail('unsafe_value', previous.offset)
      index = argument.end - 1
    } else if (!harmlessFunctions.has(name)) fail('unsafe_value', previous.offset)
  }
  const value = text(tokens)
  if (!value) fail('invalid_syntax', atOffset)
  return value
}

function cleanDeclarations(tokens: readonly Token[]) {
  return split(tokens, ';').flatMap(declaration => {
    const offset = declaration[0]?.offset ?? 0
    if (!text(declaration)) return []
    const delimiter = declaration.findIndex(item => item.kind === 'punctuation' && item.value === ':')
    if (delimiter < 0) fail('invalid_syntax', offset)
    const property = text(declaration.slice(0, delimiter))
    if (!/^(?:--[A-Za-z0-9_-]+|-?[A-Za-z][A-Za-z0-9-]*)$/u.test(property)) fail('invalid_syntax', offset)
    const name = property.toLowerCase()
    const value = validateValue(declaration.slice(delimiter + 1), offset)
    if (name === 'behavior' || name === '-moz-binding' || name === 'position' && !position.test(value)) fail('unsafe_value', offset)
    return [property + ': ' + value + ';']
  }).join(' ')
}

function cleanRules(tokens: readonly Token[], start = 0, depth = 0): { readonly css: string; readonly end: number } {
  if (depth > 4) fail('unsafe_rule', tokens[start]?.offset ?? 0)
  const rules: string[] = []
  let cursor = start
  while (cursor < tokens.length) {
    const first = tokens[cursor]!
    if (first.kind === 'space') { cursor += 1; continue }
    if (first.value === '}' && depth > 0) return { css: rules.join('\n'), end: cursor + 1 }
    const heading = readUntil(tokens, cursor, new Set(['{', '}', ';']))
    const rule = text(heading.read)
    if (rule.startsWith('@') && !media.test(rule)) fail('unsafe_rule', first.offset)
    if (heading.delimiter !== '{') fail('invalid_syntax', first.offset)
    if (rule.startsWith('@')) {
      const nested = cleanRules(tokens, heading.end, depth + 1)
      rules.push(rule + ' {\n' + nested.css + '\n}')
      cursor = nested.end
    } else {
      const selectors = split(heading.read, ',').map(scopeSelector).join(', ')
      const content = readUntil(tokens, heading.end, new Set(['{', '}']))
      if (content.delimiter !== '}') fail('invalid_syntax', first.offset)
      rules.push(selectors + ' { ' + cleanDeclarations(content.read) + ' }')
      cursor = content.end
    }
  }
  if (depth > 0) fail('invalid_syntax', tokens.at(-1)?.offset ?? 0)
  return { css: rules.join('\n'), end: cursor }
}

function forbiddenSourceOffset(source: string) {
  const escape = /[\\]|<\//u.exec(source)?.index
  for (let index = 0; index < (escape ?? source.length); index += 1) {
    const code = source.charCodeAt(index)
    if (code === 0x7f || (code < 0x20 && !space.test(source.charAt(index)))) return index
  }
  return escape
}

export function sanitizeThemeCss(source: string): CssResult {
  if (source.length > maximumBytes || new TextEncoder().encode(source).byteLength > maximumBytes) {
    return { success: false, issue: { code: 'too_large', offset: 0 } }
  }
  const hazardous = forbiddenSourceOffset(source)
  if (hazardous !== undefined) return { success: false, issue: { code: 'unsafe_value', offset: hazardous } }
  try { return { success: true, css: cleanRules(tokenize(source)).css } }
  catch (error) {
    if (!(error instanceof CssError)) throw error
    return { success: false, issue: error.issue }
  }
}

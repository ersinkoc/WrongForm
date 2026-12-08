export interface MigrationIssue {
  readonly line: number
  readonly kind: 'drop-column' | 'rename-column' | 'change-column-type' | 'add-required-column'
}

interface Token {
  readonly word: string
  readonly offset: number
}

function commentEnd(source: string, start: number): number {
  const marker = /\/\*|\*\//gu
  marker.lastIndex = start
  let depth = 1
  for (let match = marker.exec(source); match; match = marker.exec(source)) {
    depth += match[0] === '/*' ? 1 : -1
    if (depth === 0) return marker.lastIndex
  }
  return source.length
}

function tokenize(source: string, base = 0): Token[] {
  const lexeme = /\s+|--[^\n]*|\/\*|e'(?:\\.|''|[^'\\])*'|'(?:''|[^'])*'|(?:u&)?"(?:""|[^"])*"|\$(?:[a-z_]\w*)?\$|[a-z_\p{L}][a-z0-9_$\p{L}]*|./giysu
  const tokens: Token[] = []
  for (let match = lexeme.exec(source); match; match = lexeme.exec(source)) {
    const text = match[0]
    const offset = base + match.index
    if (/^\s/u.test(text) || text.startsWith('--')) continue
    if (text === '/*') {
      lexeme.lastIndex = commentEnd(source, lexeme.lastIndex)
      continue
    }
    if (text.startsWith('$') && text.endsWith('$') && text.length > 1) {
      const start = lexeme.lastIndex
      const end = source.indexOf(text, start)
      if (end === -1) break
      if (tokens.at(-1)?.word === 'DO') tokens.push(...tokenize(source.slice(start, end), base + start))
      else tokens.push({ word: '<value>', offset })
      lexeme.lastIndex = end + text.length
      continue
    }
    const word = text.endsWith("'") ? '<value>' : text.endsWith('"') ? '<identifier>' : text.toUpperCase()
    tokens.push({ word, offset })
  }
  return tokens
}

function firstClause(tokens: readonly Token[], start: number): number {
  let cursor = start
  if (tokens[cursor]?.word === 'IF' && tokens[cursor + 1]?.word === 'EXISTS') cursor += 2
  if (tokens[cursor]?.word === 'ONLY') cursor++
  cursor++
  while (tokens[cursor]?.word === '.') cursor += 2
  if (tokens[cursor]?.word === '*') cursor++
  return cursor
}

function incompatible(clause: readonly Token[]): MigrationIssue['kind'] | undefined {
  const words = clause.map(token => token.word)
  const [action, subject] = words
  if (action === 'DROP' && subject && subject !== 'CONSTRAINT') return 'drop-column'
  if (action === 'RENAME' && subject && subject !== 'TO' && subject !== 'CONSTRAINT') return 'rename-column'
  const column = subject === 'COLUMN' ? 2 : 1
  if (action === 'ALTER') {
    const [operation, data, type] = words.slice(column + 1)
    if (operation === 'TYPE' || (operation === 'SET' && data === 'DATA' && type === 'TYPE')) return 'change-column-type'
  }
  if (action === 'ADD' && subject !== 'CONSTRAINT') {
    const definition = words.slice(column + 1)
    const required = definition.some((word, index) => word === 'NOT' && definition[index + 1] === 'NULL')
    const defaultAt = definition.indexOf('DEFAULT')
    if (required && (defaultAt === -1 || definition[defaultAt + 1] === 'NULL')) return 'add-required-column'
  }
  return undefined
}

export function lintMigration(source: string): MigrationIssue[] {
  if (/^\s*-- wrongform:migration contract[ \t]*(?:\r?\n|$)/u.test(source)) return []
  const tokens = tokenize(source)
  const issues: MigrationIssue[] = []
  for (let index = 0; index < tokens.length; index++) {
    if (tokens[index]?.word !== 'ALTER' || tokens[index + 1]?.word !== 'TABLE') continue
    const clause: Token[] = []
    let depth = 0
    for (index = firstClause(tokens, index + 2); index <= tokens.length; index++) {
      const token = tokens[index]
      const word = token?.word
      if (depth === 0 && (word === ',' || word === ';' || word === undefined)) {
        const first = clause[0]
        const kind = incompatible(clause)
        if (first && kind) issues.push({ kind, line: source.slice(0, first.offset).split('\n').length })
        if (word !== ',') break
        clause.length = 0
      } else if (word === '(' || word === '[') depth++
      else if (word === ')' || word === ']') depth--
      else if (token && depth === 0) clause.push(token)
    }
  }
  return issues
}

import { tokenize } from '@oxog/codeshine'
import type { LanguageDefinition } from '@oxog/codeshine'

const wfx: LanguageDefinition = {
  name: 'wfx',
  keywords: ['and', 'or', 'not', 'in'],
  constants: ['true', 'false', 'null'],
  operators: /^(?:&&|\|\||>=|<=|==|!=|[!<>+*/%?:-])/u,
  patterns: [{ pattern: /\$[A-Za-z][A-Za-z0-9_]*/u, type: 'meta' }],
  strings: [{ start: '"', end: '"', escape: '\\' }, { start: "'", end: "'", escape: '\\' }],
  brackets: [{ open: '(', close: ')' }, { open: '[', close: ']' }],
}

export function wfxTokens(source: string) {
  return tokenize(source, wfx, () => undefined)
}

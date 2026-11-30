import { matchSafePattern, MAX_PATTERN_INPUT_LENGTH } from './pattern.js'
import { defineFunction, finiteNumber } from './types.js'
import type { ExprCallContext, ExprFunctionDef, ExprValue } from './types.js'

const STRING = Object.freeze({ type: 'string' as const })
const NUMBER = Object.freeze({ type: 'number' as const })

function transform(name: string, read: (value: string, locale: string) => string): ExprFunctionDef {
  return defineFunction(name, { params: [STRING], returns: 'string' }, ([value], context) => (
    typeof value === 'string' ? read(value, context.locale) : null
  ))
}

function predicate(name: string, compare: (a: string, b: string) => boolean): ExprFunctionDef {
  return defineFunction(name, { params: [STRING, STRING], returns: 'boolean' }, ([text, query]) => (
    typeof text === 'string' && typeof query === 'string' ? compare(text, query) : null
  ))
}

function languageCase(value: string, locale: string, upper: boolean): string {
  try {
    return upper ? value.toLocaleUpperCase(locale) : value.toLocaleLowerCase(locale)
  } catch {
    return upper ? value.toUpperCase() : value.toLowerCase()
  }
}

function naturalNumber(input: ExprValue | undefined): input is number {
  return finiteNumber(input) && Number.isSafeInteger(input) && input >= 0
}

function formatNumber([value, decimals]: readonly ExprValue[], context: ExprCallContext): string | null {
  if (!finiteNumber(value) || !naturalNumber(decimals) || decimals > 20) return null
  const options = { minimumFractionDigits: decimals, maximumFractionDigits: decimals }
  try {
    return new Intl.NumberFormat([context.locale, 'en'], options).format(value)
  } catch {
    return new Intl.NumberFormat('en', options).format(value)
  }
}

export const textFunctions = Object.freeze([
  transform('lower', (text, locale) => languageCase(text, locale, false)),
  transform('upper', (text, locale) => languageCase(text, locale, true)),
  transform('trim', text => text.trim()),
  defineFunction('concat', { params: [{ ...STRING, optional: true }], returns: 'string', variadic: true }, args => (
    args.every(value => typeof value === 'string' || value === null) ? args.join('') : null
  )),
  predicate('contains', (text, query) => text.includes(query)),
  predicate('startsWith', (text, query) => text.startsWith(query)),
  predicate('endsWith', (text, query) => text.endsWith(query)),
  defineFunction('substring', {
    params: [STRING, NUMBER, { ...NUMBER, optional: true }], returns: 'string',
  }, ([text, start, length]) => {
    if (typeof text !== 'string' || !naturalNumber(start)) return null
    if (length === undefined) return text.slice(start)
    return naturalNumber(length) ? text.slice(start, start + length) : null
  }),
  defineFunction('replace', { params: [STRING, STRING, STRING], returns: 'string' }, ([text, find, replacement]) => (
    typeof text === 'string' && typeof find === 'string' && typeof replacement === 'string'
      ? text.replace(find, () => replacement) : null
  )),
  defineFunction('padStart', { params: [STRING, NUMBER, STRING], returns: 'string' }, ([text, length, pad]) => (
    typeof text === 'string' && naturalNumber(length) && length <= MAX_PATTERN_INPUT_LENGTH && typeof pad === 'string'
      ? text.padStart(length, pad) : null
  )),
  defineFunction('matches', { params: [STRING, STRING], returns: 'boolean' }, ([text, pattern], context) => {
    if (typeof text !== 'string' || typeof pattern !== 'string') return null
    const match = matchSafePattern(text, pattern, undefined, context.spend)
    if (match.diagnostic) context.diagnose(match.diagnostic)
    return match.matched
  }),
  defineFunction('formatNumber', { params: [NUMBER, NUMBER], returns: 'string' }, formatNumber),
])

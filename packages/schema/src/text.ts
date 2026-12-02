import type { Locale, Text } from './types.js'

export function hasLocale(locales: readonly Locale[], candidate: Locale): boolean {
  const comparable = candidate.toLowerCase()
  return locales.some(locale => locale.toLowerCase() === comparable)
}

export function resolveText(text: Text, locale: Locale, defaultLocale: Locale): string {
  const translation = Object.hasOwn(text, locale) ? text[locale] : undefined
  const fallback = Object.hasOwn(text, defaultLocale) ? text[defaultLocale] : undefined
  return translation ?? fallback ?? ''
}

export type InterpolationPart = { kind: 'text'; value: string } | { kind: 'expression'; source: string }

export function parseInterpolation(text: string): InterpolationPart[] {
  const parts: InterpolationPart[] = []
  let start = 0
  while (start < text.length) {
    const open = text.indexOf('{{', start)
    const close = open === -1 ? -1 : findClosingDelimiter(text, open + 2)
    if (close === -1) {
      parts.push({ kind: 'text', value: text.slice(start) })
      break
    }
    if (open > start) parts.push({ kind: 'text', value: text.slice(start, open) })
    parts.push({ kind: 'expression', source: text.slice(open + 2, close).trim() })
    start = close + 2
  }
  return parts
}

function findClosingDelimiter(text: string, start: number): number {
  let quote: string | undefined
  for (let cursor = start; cursor < text.length; cursor++) {
    const char = text.charAt(cursor)
    if (quote) {
      if (char === '\\') cursor++
      else if (char === quote) quote = undefined
    } else if (char === '"' || char === "'") {
      quote = char
    } else if (char === '}' && text.charAt(cursor + 1) === '}') {
      return cursor
    }
  }
  return -1
}

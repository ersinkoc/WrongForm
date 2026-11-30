import { parseInterpolation, resolveText } from '@wrongform/schema'
import type { Text } from '@wrongform/schema'
import type { ExprValue } from '../stdlib/types.js'

export function interpolateText(
  text: Text, locale: string, defaultLocale: string, evaluate: (source: string) => ExprValue,
): string {
  let result = ''
  for (const part of parseInterpolation(resolveText(text, locale, defaultLocale))) {
    if (part.kind === 'text') {
      result += part.value
    } else {
      const value = evaluate(part.source)
      if (value !== null) result += typeof value === 'object' ? JSON.stringify(value) : String(value)
    }
  }
  return result
}

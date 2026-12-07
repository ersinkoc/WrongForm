import { parseInterpolation } from '@wrongform/schema'

export type TranslationTextIssue = 'translation.interpolations_changed' | 'translation.link_targets_changed'

function protectedParts(text: string) {
  const expressions: string[] = []
  const encoded = parseInterpolation(text).map(part => {
    if (part.kind === 'text') return part.value
    expressions.push(part.source)
    // Keep interpolation delimiters while keeping expression punctuation out of the link scan.
    const source = part.source.split('').map(unit => unit.charCodeAt(0).toString(16).padStart(4, '0')).join('')
    return '{{' + source + '}}'
  }).join('')
  const destinations = Array.from(encoded.matchAll(/\[[^[\]\r\n]+\]\(([^()\s]+)\)/gu), match => match[1]!)
  return { expressions, destinations }
}

function hasSameOccurrences(original: string[], translated: string[]): boolean {
  if (original.length !== translated.length) return false
  original.sort()
  translated.sort()
  return original.every((value, index) => translated[index] === value)
}

export function translationTextIssues(source: string, candidate: string): readonly TranslationTextIssue[] {
  const issues: TranslationTextIssue[] = []
  const original = protectedParts(source)
  const translated = protectedParts(candidate)
  if (!hasSameOccurrences(original.expressions, translated.expressions)) issues.push('translation.interpolations_changed')
  if (!hasSameOccurrences(original.destinations, translated.destinations)) issues.push('translation.link_targets_changed')
  return issues
}

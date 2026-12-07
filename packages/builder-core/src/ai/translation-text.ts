import { parseInterpolation } from '@wrongform/schema'

export type TranslationTextIssue = 'translation.interpolations_changed' | 'translation.link_targets_changed'

function expressions(text: string): string[] {
  return parseInterpolation(text).flatMap(part => part.kind === 'expression' ? [part.source] : [])
}

function destinations(text: string): string[] {
  return Array.from(text.matchAll(/\[[^[\]\r\n]+\]\(([^()\s]+)\)/gu), match => match[1]!)
}

function hasSameOccurrences(original: string[], translated: string[]): boolean {
  if (original.length !== translated.length) return false
  original.sort()
  translated.sort()
  return original.every((value, index) => translated[index] === value)
}

export function translationTextIssues(source: string, candidate: string): readonly TranslationTextIssue[] {
  const issues: TranslationTextIssue[] = []
  if (!hasSameOccurrences(expressions(source), expressions(candidate))) issues.push('translation.interpolations_changed')
  if (!hasSameOccurrences(destinations(source), destinations(candidate))) issues.push('translation.link_targets_changed')
  return issues
}

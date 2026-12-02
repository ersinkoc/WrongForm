import type { RuleReference } from '@wrongform/builder-core'

export interface CompletionRange {
  readonly start: number
  readonly end: number
  readonly prefix: string
}

export function completionRange(source: string, start: number, end: number, complete: boolean): CompletionRange {
  if (!complete || start !== end) return { start, end, prefix: '' }
  const prefix = source.slice(0, start).match(/[A-Za-z0-9_$.]+$/u)?.[0] ?? ''
  const suffix = source.slice(end).match(/^[A-Za-z0-9_$.]+/u)?.[0] ?? ''
  return { start: start - prefix.length, end: end + suffix.length, prefix }
}

export function insertRuleReference(source: string, range: CompletionRange, reference: RuleReference) {
  const tail = source.slice(range.end)
  const newCall = reference.kind === 'function' && !/^\s*\(/u.test(tail)
  const inserted = newCall ? `${reference.name}()` : reference.name
  const caret = range.start + inserted.length - Number(newCall && reference.takesArguments)
  return { value: source.slice(0, range.start) + inserted + tail, caret }
}

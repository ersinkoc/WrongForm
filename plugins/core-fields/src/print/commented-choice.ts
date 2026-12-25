import { resolveText } from '@wrongform/plugin-sdk/client'
import type { FieldPrintContext, FieldPrintValue } from '@wrongform/plugin-sdk/client'
import { commentOf, selectedValues } from '../types/commented-choice.js'
import type { CommentedAnswer, RadioCommentProps } from '../types/commented-choice.js'

/** Prints each chosen option next to its comment. */
export function printCommentedChoice(value: CommentedAnswer<string | string[]> | undefined, { choices }: Pick<RadioCommentProps, 'choices'>,
  { locale, defaultLocale, showAllOptions, showEmpty }: FieldPrintContext): FieldPrintValue | null {
  const selected = new Set(value ? selectedValues(value.selected) : [])
  if (!selected.size && !showEmpty) return null
  const options = choices.map(option => ({
    label: resolveText(option.label, locale, defaultLocale) || option.value, checked: selected.has(option.value),
    comment: selected.has(option.value) ? commentOf(value?.comments, option.value) : undefined,
  }))
  if (showAllOptions) return { items: options.map(({ label, checked, comment }) => ({ label: comment ? `${label}: ${comment}` : label, checked })) }
  const rows = options.filter(option => option.checked).map(({ label, comment }) => ({ label, values: comment ? [comment] : [] }))
  if (!rows.length) return ''
  return rows.some(row => row.values.length) ? { rows } : rows.map(row => row.label).join(', ')
}

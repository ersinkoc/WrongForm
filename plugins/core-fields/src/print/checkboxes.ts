import { resolveText } from '@wrongform/plugin-sdk/client'
import type { FieldPrintChecklist, FieldPrintContext } from '@wrongform/plugin-sdk/client'
import type { CheckboxesProps } from '../types/checkboxes.js'
import { hasDynamicChoices } from '../types/choice.js'

export function printCheckboxes(value: readonly string[] | undefined, props: CheckboxesProps,
  { showAllOptions, showEmpty, locale, defaultLocale, options }: FieldPrintContext): FieldPrintChecklist | null | undefined {
  if (!showAllOptions || (value !== undefined && !Array.isArray(value))) return
  const choices = options ?? (hasDynamicChoices(props) ? [] : props.options)
  if (!choices.length) return
  if (!value?.length && !showEmpty) return null
  const selected = new Set(value)
  return { items: choices.map(choice => ({
    label: resolveText(choice.label, locale, defaultLocale) || choice.value, checked: selected.has(choice.value),
  })) }
}

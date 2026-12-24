import { resolveText } from '@wrongform/plugin-sdk/client'
import type { FieldPrintContext, FieldPrintTable } from '@wrongform/plugin-sdk/client'
import { rowAnswer } from '../types/multiple-input.js'
import type { InputRows, MultipleNumberProps, MultipleTextProps } from '../types/multiple-input.js'

type PrintRow = MultipleTextProps['rows'][number] | MultipleNumberProps['rows'][number]

export function printInputRows(value: InputRows<string | number> | undefined, { rows }: { readonly rows: readonly PrintRow[] },
  { locale, defaultLocale, showEmpty }: FieldPrintContext): FieldPrintTable | null {
  const printed = rows.flatMap(row => {
    // An answered field has no entry for a row that its rule hid.
    if (value && !Object.hasOwn(value, row.value)) return []
    const answer = rowAnswer(value, row.value)
    if (answer === null && !showEmpty) return []
    const text = typeof answer === 'number'
      ? new Intl.NumberFormat(locale, { maximumSignificantDigits: 21, useGrouping: false }).format(answer) : answer
    const unit = 'unit' in row && row.unit ? ` ${row.unit}` : ''
    return [{ label: resolveText(row.label, locale, defaultLocale).trim() || row.value, values: text === null ? [] : [text + unit] }]
  })
  return printed.length ? { rows: printed } : null
}

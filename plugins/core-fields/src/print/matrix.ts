import { resolveText } from '@wrongform/plugin-sdk/client'
import type { FieldPrintContext, FieldPrintTable, Option } from '@wrongform/plugin-sdk/client'
import { matrixField } from '../types/matrix.js'
import type { MatrixProps, MatrixValue } from '../types/matrix.js'
import { visibleItems } from '../types/visible-items.js'

export function printMatrix(value: MatrixValue | undefined, props: MatrixProps, context: FieldPrintContext): FieldPrintTable | null {
  const matrix = matrixField.normalize?.(value, props)
  const label = (option: Option) => resolveText(option.label, context.locale, context.defaultLocale).trim()
    || resolveText(option.label, context.defaultLocale, context.defaultLocale).trim() || option.value
  const columns = new Map(props.columns.map((column, index) => [column.value, { index, label: label(column) }]))
  const shown = new Set(visibleItems('rows', props.rows, context.expressionProps))
  const rows = props.rows.flatMap(row => {
    const answer = matrix && Object.hasOwn(matrix, row.value) ? matrix[row.value] : undefined
    const selected = props.multiple ? (Array.isArray(answer) ? answer : []) : (typeof answer === 'string' ? [answer] : [])
    const values = [...new Set(selected)].flatMap(key => {
      const column = columns.get(key)
      return column ? [column] : []
    }).sort((a, b) => a.index - b.index).map(column => column.label)
    return values.length || context.showEmpty && shown.has(row) ? [{ label: label(row), values }] : []
  })
  return rows.length ? { rows } : null
}

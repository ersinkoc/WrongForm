import { resolveText } from '@wrongform/plugin-sdk/client'
import type { FieldPrintContext, FieldPrintTable, Text } from '@wrongform/plugin-sdk/client'
import { cellAnswer, scaleParts, scales } from '../types/matrix-cells.js'
import type { MatrixCells, MatrixDualProps, MatrixDualValue, MatrixNumberProps, MatrixTextProps } from '../types/matrix-cells.js'
import { visibleItems } from '../types/visible-items.js'

interface Labeled { readonly value: string; readonly label: Text; readonly visible?: string | undefined }

function printGrid<Row extends Labeled>(rows: readonly Row[], columns: readonly string[], read: (row: Row, column: number) => string,
  { locale, defaultLocale, showEmpty, expressionProps }: FieldPrintContext): FieldPrintTable | null {
  const shown = new Set(visibleItems('rows', rows, expressionProps))
  const printed = rows.flatMap(row => {
    const values = columns.map((_, column) => read(row, column))
    return values.some(Boolean) || showEmpty && shown.has(row) ? [{ label: resolveText(row.label, locale, defaultLocale).trim() || row.value, values }] : []
  })
  return printed.length ? { columns: [...columns], rows: printed } : null
}

export function printMatrixCells(value: MatrixCells<string | number> | undefined, props: MatrixTextProps | MatrixNumberProps, context: FieldPrintContext) {
  const { locale, defaultLocale, expressionProps } = context
  const shown = new Set(visibleItems('columns', props.columns, expressionProps))
  const columns = props.columns.filter(column => shown.has(column) || props.rows.some(row => cellAnswer(value, row.value, column.value) !== undefined))
  const format = new Intl.NumberFormat(locale, { maximumSignificantDigits: 21, useGrouping: false })
  return printGrid<MatrixTextProps['rows'][number] | MatrixNumberProps['rows'][number]>(props.rows,
    columns.map(column => resolveText(column.label, locale, defaultLocale).trim() || column.value), (row, index) => {
      const answer = cellAnswer(value, row.value, columns[index]?.value ?? '')
      if (typeof answer !== 'number') return answer ?? ''
      return format.format(answer) + ('unit' in row && row.unit ? ` ${row.unit}` : '')
    }, context)
}

export function printMatrixDual(value: MatrixDualValue | undefined, props: MatrixDualProps, context: FieldPrintContext) {
  const text = (label: Text, key: string) => resolveText(label, context.locale, context.defaultLocale).trim() || key
  const parts = scaleParts(props)
  return printGrid(props.rows, scales.map(scale => text(parts[scale].title, scale)), (row, index) => {
    const scale = scales[index]
    const answer = scale && value && Object.hasOwn(value, row.value) ? value[row.value]?.[scale] : undefined
    const column = scale && parts[scale].columns.find(item => item.value === answer)
    return column ? text(column.label, column.value) : ''
  }, context)
}

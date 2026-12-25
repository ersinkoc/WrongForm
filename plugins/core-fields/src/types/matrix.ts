import { v } from '@oxog/vld'
import { textSchema } from '@wrongform/plugin-sdk/client'
import type { FieldTypeDef, VldSchema } from '@wrongform/plugin-sdk/client'
import { pinned, shuffleRows, usableChoices } from './choice.js'
import { exportComponentLabel } from './export-label.js'
import { checkMatrixRules } from './matrix-check.js'
import { hiddenValues, visibleRule } from './visible-items.js'

const matrixItem = v.strictObject({
  value: v.string(), label: textSchema, description: textSchema.optional(), image: v.string().optional(), visible: visibleRule, pinned,
})
type MatrixItem = v.infer<typeof matrixItem>
const rows: MatrixItem[] = [
  { value: 'row-1', label: { en: 'Row 1', tr: 'Satır 1' } },
  { value: 'row-2', label: { en: 'Row 2', tr: 'Satır 2' } },
]
const columns: MatrixItem[] = [
  { value: 'column-1', label: { en: 'Column 1', tr: 'Sütun 1' } },
  { value: 'column-2', label: { en: 'Column 2', tr: 'Sütun 2' } },
]
/** Which side heads the cards. The answer always goes from a row to its columns. */
export const matrixLayout = v.enum(['rowsFirst', 'columnsFirst']).default('rowsFirst')

function itemList(defaults: MatrixItem[], scales = false): VldSchema<MatrixItem[]> {
  return v.array(matrixItem).min(1).refine(usableChoices, 'Use distinct option values and a label for each choice.')
    .meta({ 'x-wrongform-ui': 'input-rows', ...(scales && { 'x-wrongform-scales': true }) }).default(defaults)
}
const propsSchema = v.strictObject({ rows: itemList(rows), shuffle: shuffleRows, columns: itemList(columns, true), multiple: v.boolean().default(false), layout: matrixLayout })
const cell: v.Schema<string | string[], unknown, unknown> = v.union([v.string(), v.array(v.string())])
const rawMatrix = v.record(v.string(), cell)

export type MatrixProps = v.infer<typeof propsSchema>
export type MatrixValue = v.infer<typeof rawMatrix>

export const matrixField: Extract<FieldTypeDef<MatrixProps, MatrixValue>, { readonly kind: 'field' }> = {
  name: 'matrix', version: 1, kind: 'field', category: 'choice', icon: 'grid',
  label: { en: 'Choice matrix', tr: 'Seçim matrisi' }, propsSchema, defaultProps: { rows, columns, multiple: false, layout: 'rowsFirst' },
  exprType: 'record', expressions: { 'rows.*.visible': 'boolean', 'columns.*.visible': 'boolean' }, check: checkMatrixRules,
  valueSchema(props) {
    const rowKeys = new Set(props.rows.map(row => row.value))
    const columnKeys = new Set(props.columns.map(column => column.value))
    const row = v.string().refine(value => rowKeys.has(value), 'Choose a listed row.')
    const column = v.string().refine(value => columnKeys.has(value), 'Choose a listed column.')
    const answer: v.Schema<string | string[], unknown, unknown> = props.multiple
      ? v.array(column).min(1).refine(values => new Set(values).size === values.length, 'Choose each column once.')
      : column
    return v.record(row, answer)
  },
  normalize: raw => rawMatrix.safeParse(raw).data ?? null,
  // Unknown rows and columns are kept so that valueSchema rejects them.
  resolveValue(value, props, expressionProps) {
    const hiddenRows = hiddenValues('rows', props.rows, expressionProps)
    const hiddenColumns = hiddenValues('columns', props.columns, expressionProps)
    if (!hiddenRows.size && !hiddenColumns.size) return value
    const kept = Object.entries(value).flatMap(([row, answer]): [string, string | string[]][] => {
      if (hiddenRows.has(row)) return []
      if (!Array.isArray(answer)) return hiddenColumns.has(answer) ? [] : [[row, answer]]
      const columns = answer.filter(column => !hiddenColumns.has(column))
      return answer.length && !columns.length ? [] : [[row, columns]]
    })
    return kept.length ? Object.fromEntries(kept) : null
  },
  isEmpty: value => !value || !Object.keys(value).length,
  export: {
    columns: (node, props) => props.rows.map(({ value, label }) => ({
      suffix: `row.${value}`, label: exportComponentLabel(node, label, value),
    })),
    cells: (value, props) => props.rows.map(({ value: key }) => {
      const answer = value && Object.hasOwn(value, key) ? value[key] : undefined
      return Array.isArray(answer) ? JSON.stringify(answer) : answer ?? null
    }),
  },
  ai: { description: 'Answer several rows using the same options.', propsHint: 'Give rows and columns stable keys and distinct labels. visible on a row or column is an expression over other fields.' },
}

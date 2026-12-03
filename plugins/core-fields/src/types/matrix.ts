import { v } from '@oxog/vld'
import { defineFieldType } from '@wrongform/plugin-sdk/client'
import type { Option } from '@wrongform/plugin-sdk/client'
import { staticChoiceList } from './choice.js'
import { exportComponentLabel } from './export-label.js'

const rows: Option[] = [
  { value: 'row-1', label: { en: 'Row 1', tr: 'Satır 1' } },
  { value: 'row-2', label: { en: 'Row 2', tr: 'Satır 2' } },
]
const columns: Option[] = [
  { value: 'column-1', label: { en: 'Column 1', tr: 'Sütun 1' } },
  { value: 'column-2', label: { en: 'Column 2', tr: 'Sütun 2' } },
]
const propsSchema = v.strictObject({ rows: staticChoiceList(rows), columns: staticChoiceList(columns), multiple: v.boolean().default(false) })
const cell: v.Schema<string | string[], unknown, unknown> = v.union([v.string(), v.array(v.string())])
const rawMatrix = v.record(v.string(), cell)

export type MatrixProps = v.infer<typeof propsSchema>
export type MatrixValue = v.infer<typeof rawMatrix>

export const matrixField = defineFieldType<MatrixProps, MatrixValue>({
  name: 'matrix', version: 1, kind: 'field', category: 'choice', icon: 'grid',
  label: { en: 'Choice matrix', tr: 'Seçim matrisi' }, propsSchema, defaultProps: { rows, columns, multiple: false },
  exprType: 'record',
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
  ai: { description: 'Answer several rows using the same options.', propsHint: 'Give rows and columns stable keys and distinct labels.' },
})

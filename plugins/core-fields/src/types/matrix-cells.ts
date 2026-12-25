import { v } from '@oxog/vld'
import { textSchema } from '@wrongform/plugin-sdk/client'
import type { ExprType, FieldNode, FieldTypeDef, FieldValidateContext, Text } from '@wrongform/plugin-sdk/client'
import { pinned, shuffleRows } from './choice.js'
import { exportComponentLabel } from './export-label.js'
import { matrixLayout } from './matrix.js'
import { checkMatrixRules } from './matrix-check.js'
import { numberField } from './number.js'
import { characterLimit, textValue } from './text-value.js'
import { hiddenValues, visibleItems, visibleRule } from './visible-items.js'

const finite = v.number().refine(Number.isFinite, 'Expected a finite number.')
const label = textSchema.refine(text => Object.values(text).some(value => value.trim()), 'Enter a label.')
const item = { value: v.string().regex(/^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/u), label, visible: visibleRule }
const columnItem = v.strictObject(item)
const textRow = v.strictObject({ ...item, pinned, required: v.boolean().default(false), maxLength: characterLimit.exactOptional() })
const numberRow = v.strictObject({
  ...item, pinned, required: v.boolean().default(false), min: finite.exactOptional(), max: finite.exactOptional(),
  decimals: v.number().int().min(0).max(15).exactOptional(), unit: v.string().min(1).max(32).exactOptional(),
})
const scaleRow = v.strictObject({ ...item, pinned })
const distinct = (items: readonly { readonly value: string }[]) => new Set(items.map(({ value }) => value)).size === items.length
const distinctError = 'Use distinct keys.'
const listMeta = { 'x-wrongform-ui': 'input-rows' }
const scaleMeta = { ...listMeta, 'x-wrongform-scales': true }
const defaultRows = [1, 2].map(number => ({ value: `row-${number}`, label: { en: `Row ${number}`, tr: `Satır ${number}` }, required: false }))
const defaultScaleRows = defaultRows.map(({ value, label: text }) => ({ value, label: text }))
const defaultColumns = [1, 2].map(number => ({ value: `column-${number}`, label: { en: `Column ${number}`, tr: `Sütun ${number}` } }))
const columnList = v.array(columnItem).min(1).max(20).refine(distinct, distinctError)

const textProps = v.strictObject({
  rows: v.array(textRow).min(1).max(100).refine(distinct, distinctError).meta(listMeta).default(defaultRows), shuffle: shuffleRows,
  columns: columnList.meta(listMeta).default(defaultColumns), layout: matrixLayout,
})
const numberProps = v.strictObject({
  rows: v.array(numberRow).min(1).max(100).refine(distinct, distinctError)
    .refine(rows => rows.every(({ min, max }) => min === undefined || max === undefined || min <= max), 'Minimum must be at most maximum.')
    .meta(listMeta).default(defaultRows), shuffle: shuffleRows,
  columns: columnList.meta(listMeta).default(defaultColumns), layout: matrixLayout,
})

export type MatrixTextProps = v.infer<typeof textProps>
export type MatrixNumberProps = v.infer<typeof numberProps>
export type MatrixCells<Answer> = Record<string, Record<string, Answer>>
type Item = Pick<v.infer<typeof textRow>, 'value' | 'label' | 'visible'>
type Row = Item & { readonly required: boolean }
interface CellProps<R extends Row> { rows: R[]; columns: Item[] }

const rawCells = v.record(v.string(), v.record(v.string(), v.unknown()))

export function cellAnswer<Answer>(value: Readonly<Record<string, Readonly<Record<string, Answer>>>> | null | undefined, row: string, column: string): Answer | undefined {
  const cells = value && Object.hasOwn(value, row) ? value[row] : undefined
  return cells && Object.hasOwn(cells, column) ? cells[column] : undefined
}

/** Listed keys in their form order, then the unknown ones, so that valueSchema can reject those. */
function orderedKeys(items: readonly { readonly value: string }[], input: object): string[] {
  return [...new Set([...items.map(({ value }) => value).filter(key => Object.hasOwn(input, key)), ...Object.keys(input)])]
}

const cellLabel = (row: Item, column: Item) => exportComponentLabel({ key: row.value, label: row.label }, column.label, column.value)
const withLabel = (key: string, text: Text, message: Text) => exportComponentLabel({ key, label: text }, message, key, ': ')

function keepCells<Answer>(value: MatrixCells<Answer>, keep: (row: string, column: string) => boolean): MatrixCells<Answer> | null {
  const rows = Object.entries(value).flatMap(([row, cells]): [string, Record<string, Answer>][] => {
    const kept = Object.entries(cells).filter(([column]) => keep(row, column))
    return kept.length ? [[row, Object.fromEntries(kept)]] : []
  })
  return rows.length ? Object.fromEntries(rows) : null
}

function matrixCells<R extends Row, Answer extends string | number>(answer: v.Schema<Answer, unknown, unknown>, exprType: ExprType,
  normalizeAnswer: (raw: unknown) => unknown, validateAnswer: (value: Answer, row: R, context: FieldValidateContext) => readonly { code: string; message: Text | string }[]) {
  type Props = CellProps<R>
  type Value = MatrixCells<Answer>
  return {
    exprType: ({ rows, columns }: Props): ExprType => ({ kind: 'record', fields: Object.fromEntries(rows.map(row => [row.value,
      { kind: 'record' as const, fields: Object.fromEntries(columns.map(column => [column.value, exprType])) }])) }),
    expressions: { 'rows.*.visible': 'boolean', 'columns.*.visible': 'boolean' } as const,
    check: checkMatrixRules,
    valueSchema({ rows, columns }: Props) {
      const [rowKeys, columnKeys] = [rows, columns].map(items => new Set(items.map(({ value }) => value)))
      return v.record(v.string().refine(key => rowKeys?.has(key) === true, 'Use a listed row.'),
        v.record(v.string().refine(key => columnKeys?.has(key) === true, 'Use a listed column.'), answer))
    },
    normalize(raw: unknown, { rows, columns }: Props): Value | null {
      const input = rawCells.safeParse(raw).data
      if (!input) return null
      const result = orderedKeys(rows, input).flatMap((row): [string, Record<string, unknown>][] => {
        const cells = input[row] ?? {}
        const answered = orderedKeys(columns, cells).map(column => [column, normalizeAnswer(cells[column])] as const).filter(([, value]) => value !== null)
        return answered.length ? [[row, Object.fromEntries(answered)]] : []
      })
      return result.length ? Object.fromEntries(result) as Value : null
    },
    isEmpty: (value: Value | null) => !value || !Object.keys(value).length,
    resolveValue(value: Value, { rows, columns }: Props, expressionProps: Readonly<Record<string, unknown>>): Value | null {
      const hiddenRows = hiddenValues('rows', rows, expressionProps)
      const hiddenColumns = hiddenValues('columns', columns, expressionProps)
      if (!hiddenRows.size && !hiddenColumns.size) return value
      return keepCells(value, (row, column) => !hiddenRows.has(row) && !hiddenColumns.has(column))
    },
    validatesEmpty: ({ rows }: Props) => rows.some(row => row.required),
    validate(raw: Value | null, { rows, columns }: Props, context: FieldValidateContext) {
      const value = raw && typeof raw === 'object' ? raw : null
      const shownColumns = visibleItems('columns', columns, context.expressionProps)
      return visibleItems('rows', rows, context.expressionProps).flatMap(row => shownColumns.flatMap(column => {
        const cell = cellAnswer(value, row.value, column.value)
        const issues = cell !== undefined ? validateAnswer(cell, row, context) : row.required
          ? [{ code: 'core-fields.cell_required', message: { en: 'Enter an answer.', tr: 'Bir yanıt gir.' } }] : []
        return issues.map(issue => ({ ...issue, path: [row.value, column.value],
          message: typeof issue.message === 'string' ? issue.message : withLabel(column.value, cellLabel(row, column), issue.message) }))
      }))
    },
    export: {
      columns: (node: FieldNode, { rows, columns }: Props) => rows.flatMap(row => columns.map(column => ({
        suffix: `cell.${row.value}.${column.value}`, label: exportComponentLabel(node, cellLabel(row, column), column.value),
      }))),
      cells: (value: Value | undefined, { rows, columns }: Props) =>
        rows.flatMap(row => columns.map(column => cellAnswer(value, row.value, column.value) ?? null)),
    },
  }
}

const cellHint = 'Give rows and columns stable values and distinct labels. Read one answer as field["row"]["column"].'

export const matrixTextField: Extract<FieldTypeDef<MatrixTextProps, MatrixCells<string>>, { readonly kind: 'field' }> = {
  ...matrixCells<MatrixTextProps['rows'][number], string>(v.string(), 'string',
    raw => typeof raw === 'string' ? raw.trim() ? raw.replace(/\r\n?|\n/gu, ' ') : null : raw ?? null,
    (value, row) => textValue.validate(value, row)),
  name: 'matrix-text', version: 1, kind: 'field', category: 'choice', icon: 'grid',
  label: { en: 'Text matrix', tr: 'Metin matrisi' }, propsSchema: textProps,
  defaultProps: { rows: defaultRows, columns: defaultColumns, layout: 'rowsFirst' },
  ai: { description: 'A grid of rows and columns with a short text answer in each cell.', propsHint: cellHint },
}

export const matrixNumberField: Extract<FieldTypeDef<MatrixNumberProps, MatrixCells<number>>, { readonly kind: 'field' }> = {
  ...matrixCells<MatrixNumberProps['rows'][number], number>(finite, 'number', raw => raw ?? null,
    (value, { min, max, decimals }, context) => numberField.validate?.(value, {
      thousandsSeparator: false, ...(min !== undefined && { min }), ...(max !== undefined && { max }), ...(decimals !== undefined && { decimals }),
    }, context) ?? []),
  name: 'matrix-number', version: 1, kind: 'field', category: 'choice', icon: 'grid',
  label: { en: 'Number matrix', tr: 'Sayı matrisi' }, propsSchema: numberProps,
  defaultProps: { rows: defaultRows, columns: defaultColumns, layout: 'rowsFirst' },
  ai: { description: 'A grid of rows and columns with a number in each cell.', propsHint: `${cellHint} min and max are inclusive for every cell of their row.` },
}

export const scales = ['first', 'second'] as const
export type Scale = typeof scales[number]
const title = (text: Text) => label.meta({ 'x-wrongform-ui': 'localized-text' }).default(text)
const firstTitle = { en: 'Importance', tr: 'Önem' }
const secondTitle = { en: 'Satisfaction', tr: 'Memnuniyet' }
const dualProps = v.strictObject({
  rows: v.array(scaleRow).min(1).max(100).refine(distinct, distinctError).meta(listMeta).default(defaultScaleRows), shuffle: shuffleRows,
  firstTitle: title(firstTitle), firstColumns: columnListOf(), secondTitle: title(secondTitle), secondColumns: columnListOf(),
})
export type MatrixDualProps = v.infer<typeof dualProps>
const dualAnswer = v.strictObject({ first: v.string().exactOptional(), second: v.string().exactOptional() })
type DualAnswer = v.infer<typeof dualAnswer>
export type MatrixDualValue = Record<string, DualAnswer>

function columnListOf() {
  return v.array(v.strictObject({ value: item.value, label })).min(1).max(20).refine(distinct, distinctError).meta(scaleMeta).default(defaultColumns)
}

export const scaleParts = (props: MatrixDualProps) => ({
  first: { title: props.firstTitle, columns: props.firstColumns },
  second: { title: props.secondTitle, columns: props.secondColumns },
})

const rawDual = v.record(v.string(), v.record(v.string(), v.unknown()))

export const matrixDualField: Extract<FieldTypeDef<MatrixDualProps, MatrixDualValue>, { readonly kind: 'field' }> = {
  name: 'matrix-dual', version: 1, kind: 'field', category: 'choice', icon: 'grid',
  label: { en: 'Dual-scale matrix', tr: 'Çift ölçekli matris' }, propsSchema: dualProps,
  defaultProps: { rows: defaultScaleRows, firstTitle, firstColumns: defaultColumns, secondTitle, secondColumns: defaultColumns },
  exprType: ({ rows }) => ({ kind: 'record', fields: Object.fromEntries(rows.map(row => [row.value,
    { kind: 'record' as const, fields: { first: 'string' as const, second: 'string' as const } }])) }),
  expressions: { 'rows.*.visible': 'boolean' }, check: checkMatrixRules,
  valueSchema(props) {
    const rows = new Set(props.rows.map(({ value }) => value))
    const parts = scaleParts(props)
    const keys = { first: new Set(parts.first.columns.map(({ value }) => value)), second: new Set(parts.second.columns.map(({ value }) => value)) }
    const answers: v.Schema<DualAnswer, unknown, unknown> = dualAnswer.refine(answer => scales.every(scale => {
      const key = answer[scale]
      return key === undefined || keys[scale].has(key)
    }), 'Choose a listed column of each scale.')
    return v.record(v.string().refine(key => rows.has(key), 'Use a listed row.'), answers)
  },
  normalize(raw, { rows }) {
    const input = rawDual.safeParse(raw).data
    if (!input) return null
    const kept = orderedKeys(rows, input).flatMap((row): [string, Record<string, unknown>][] => {
      const answers = Object.entries(input[row] ?? {}).filter(([, answer]) => answer !== null && answer !== '')
      return answers.length ? [[row, Object.fromEntries(answers)]] : []
    })
    return kept.length ? Object.fromEntries(kept) as MatrixDualValue : null
  },
  isEmpty: value => !value || !Object.keys(value).length,
  resolveValue(value, { rows }, expressionProps) {
    const hidden = hiddenValues('rows', rows, expressionProps)
    const kept = Object.entries(value).filter(([row]) => !hidden.has(row))
    return kept.length ? Object.fromEntries(kept) : null
  },
  validate: (value, props) => props.rows.flatMap(row => {
    const answer = Object.hasOwn(value, row.value) ? value[row.value] : undefined
    if (!answer) return []
    const parts = scaleParts(props)
    return scales.filter(scale => answer[scale] === undefined).map(scale => ({
      code: 'core-fields.scale_required', path: [row.value, scale],
      message: withLabel(row.value, exportComponentLabel({ key: row.value, label: row.label }, parts[scale].title, scale),
        { en: 'Answer both scales.', tr: 'İki ölçeği de yanıtla.' }),
    }))
  }),
  export: {
    columns: (node, props) => props.rows.flatMap(row => scales.map(scale => ({
      suffix: `cell.${row.value}.${scale}`,
      label: exportComponentLabel(node, exportComponentLabel({ key: row.value, label: row.label }, scaleParts(props)[scale].title, scale), scale),
    }))),
    cells: (value, { rows }) => rows.flatMap(row => scales.map(scale => (value && Object.hasOwn(value, row.value) ? value[row.value]?.[scale] : undefined) ?? null)),
  },
  ai: { description: 'Rate each row on two separate scales, such as importance and satisfaction.',
    propsHint: 'Give rows and columns stable values and distinct labels. Read an answer as field["row"].first or field["row"].second.' },
}

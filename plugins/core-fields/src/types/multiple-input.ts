import { v } from '@oxog/vld'
import { resolveText, textSchema } from '@wrongform/plugin-sdk/client'
import type { ExprType, FieldCheckIssue, FieldNode, FieldTypeDef, FieldValidateContext, FormSchema, Text } from '@wrongform/plugin-sdk/client'
import { exportComponentLabel } from './export-label.js'
import { numberField } from './number.js'
import { characterLimit, textValue } from './text-value.js'

const finite = v.number().refine(Number.isFinite, 'Expected a finite number.')
const baseRow = {
  value: v.string().regex(/^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/u),
  label: textSchema.refine(label => Object.values(label).some(text => text.trim()), 'Enter a row label.'),
  required: v.boolean().default(false),
  visible: v.string().min(1).max(2_000).meta({ 'x-wrongform-ui': 'expression' }).exactOptional(),
}
const textRow = v.strictObject({ ...baseRow, maxLength: characterLimit.exactOptional() })
const numberRow = v.strictObject({
  ...baseRow, min: finite.exactOptional(), max: finite.exactOptional(),
  decimals: v.number().int().min(0).max(15).exactOptional(), unit: v.string().min(1).max(32).exactOptional(),
})
const distinctRows = (rows: readonly { readonly value: string }[]) => new Set(rows.map(row => row.value)).size === rows.length
const orderedLimits = (rows: readonly { readonly min?: number | undefined; readonly max?: number | undefined }[]) =>
  rows.every(({ min, max }) => min === undefined || max === undefined || min <= max)
const defaultRows = [1, 2].map(number => ({ value: `row-${number}`, label: { en: `Row ${number}`, tr: `Satır ${number}` }, required: false }))
const listMeta = { 'x-wrongform-ui': 'input-rows' }
const textProps = v.strictObject({
  rows: v.array(textRow).min(1).max(100).refine(distinctRows, 'Use distinct row keys.').meta(listMeta).default(defaultRows),
})
const numberProps = v.strictObject({
  rows: v.array(numberRow).min(1).max(100).refine(distinctRows, 'Use distinct row keys.')
    .refine(orderedLimits, 'Minimum must be at most maximum.').meta(listMeta).default(defaultRows),
})

type BaseRow = Pick<v.infer<typeof textRow>, 'value' | 'label' | 'required' | 'visible'>
export type NumberRow = v.infer<typeof numberRow>
export type MultipleTextProps = v.infer<typeof textProps>
export type MultipleNumberProps = v.infer<typeof numberProps>
type Node = FormSchema['nodes'][keyof FormSchema['nodes']]
export type InputRows<Answer> = Record<string, Answer | null> | null

const record = v.record(v.string(), v.unknown())

export function rowAnswer<Answer>(value: InputRows<Answer> | undefined, key: string): Answer | null {
  return value && Object.hasOwn(value, key) ? value[key] ?? null : null
}

/** Rows without a rule are always shown. A rule that has no result hides its row, like any other visibility rule. */
export function visibleRows<Row extends BaseRow>(rows: readonly Row[], expressionProps: Readonly<Record<string, unknown>> | undefined): Row[] {
  return rows.filter((row, index) => row.visible === undefined || expressionProps?.[`rows.${index}.visible`] === true)
}

function rowText(row: BaseRow, message: Text): Text {
  return Object.fromEntries(Object.entries(message).map(([locale, text]) => [locale, `${resolveText(row.label, locale, 'en') || row.value}: ${text}`]))
}

function repeatKeys(schema: FormSchema): ReadonlySet<string> {
  const keys = new Set<string>()
  const pending = Object.values(schema.nodes).flatMap(node => node.kind === 'repeat' ? [node, ...node.children.map(id => schema.nodes[id])] : [])
  const seen = new Set<string>()
  for (const node of pending) {
    if (!node || seen.has(node.id)) continue
    seen.add(node.id)
    if ('key' in node && node.key) keys.add(node.key)
    if (node.kind === 'section') pending.push(...node.children.map(id => schema.nodes[id]))
  }
  return keys
}

/** Warns when a row or the field reuses a data key of a repeating group, since both then appear in exports under one name. */
function checkRepeatKeys(node: Node, schema: FormSchema): readonly FieldCheckIssue[] {
  const props = v.object({ rows: v.array(v.object({ value: v.string() })) }).safeParse(node.props).data
  const others = Object.fromEntries(Object.entries(schema.nodes).filter(([id]) => id !== node.id))
  const taken = repeatKeys({ ...schema, nodes: others })
  const warning = (key: string, path: FieldCheckIssue['path']): FieldCheckIssue => ({
    code: 'core-fields.repeat_key_conflict', severity: 'warning', path: ['nodes', node.id, ...path],
    message: `The data key ${key} is also used by a repeating group.`,
  })
  return [
    ...(node.kind === 'field' && taken.has(node.key) ? [warning(node.key, ['key'])] : []),
    ...(props?.rows ?? []).flatMap(({ value }, index) => taken.has(value) ? [warning(value, ['props', 'rows', index, 'value'])] : []),
  ]
}

function inputRows<Row extends BaseRow, Answer extends string | number>(answer: v.Schema<Answer, unknown, unknown>, exprType: ExprType,
  normalizeAnswer: (raw: unknown) => unknown, validateAnswer: (value: Answer, row: Row, context: FieldValidateContext) => readonly { code: string; message: Text | string }[]) {
  type Props = { rows: Row[] }
  type Value = InputRows<Answer>
  const answers = v.record(v.string(), answer.nullable())
  return {
    exprType: ({ rows }: Props): ExprType => ({ kind: 'record', fields: Object.fromEntries(rows.map(row => [row.value, exprType])) }),
    expressions: { 'rows.*.visible': 'boolean' as const },
    valueSchema({ rows }: Props) {
      const keys = new Set(rows.map(row => row.value))
      return v.record(v.string().refine(key => keys.has(key), 'Use a listed row.'), answer.nullable()).nullable()
    },
    // Unknown rows and answers of another type are kept so that valueSchema rejects them.
    normalize(raw: unknown, { rows }: Props): Value {
      const input = record.safeParse(raw).data
      if (!input) return null
      const normalized = Object.fromEntries([...new Set([...rows.map(row => row.value), ...Object.keys(input)])]
        .map(key => [key, normalizeAnswer(Object.hasOwn(input, key) ? input[key] : null)]))
      return Object.values(normalized).some(value => value !== null) ? normalized as Value : null
    },
    isEmpty: (value: Value) => !value || Object.values(value).every(answer => answer === null),
    resolveValue(value: Value, { rows }: Props, expressionProps: Readonly<Record<string, unknown>>): Value {
      if (!value) return null
      const shown = new Set(visibleRows(rows, expressionProps).map(row => row.value))
      const known = new Set(rows.map(row => row.value))
      const entries = Object.entries(value).filter(([key]) => shown.has(key) || !known.has(key))
      return entries.some(([, answer]) => answer !== null) ? Object.fromEntries(entries) : null
    },
    validatesEmpty: ({ rows }: Props) => rows.some(row => row.required),
    validate(raw: Value, { rows }: Props, context: FieldValidateContext) {
      const value = answers.nullable().safeParse(raw).data ?? null
      return visibleRows(rows, context.expressionProps).flatMap(row => {
        const answer = rowAnswer(value, row.value)
        const issues = answer !== null ? validateAnswer(answer, row, context) : row.required
          ? [{ code: 'core-fields.row_required', message: { en: 'Enter an answer.', tr: 'Bir yanıt gir.' } }] : []
        return issues.map(issue => ({
          ...issue, path: [row.value], message: typeof issue.message === 'string' ? issue.message : rowText(row, issue.message),
        }))
      })
    },
    check: checkRepeatKeys,
    export: {
      columns: (node: FieldNode, { rows }: Props) => rows.map(({ value, label }) => ({
        suffix: `row.${value}`, label: exportComponentLabel(node, label, value),
      })),
      cells: (value: Value | undefined, { rows }: Props) => rows.map(row => rowAnswer(value, row.value)),
    },
  }
}

export const multipleTextField: Extract<FieldTypeDef<MultipleTextProps, InputRows<string>>, { readonly kind: 'field' }> = {
  ...inputRows<MultipleTextProps['rows'][number], string>(v.string(), 'string',
    raw => typeof raw === 'string' ? raw.trim() ? raw.replace(/\r\n?|\n/gu, ' ') : null : raw,
    (value, row) => textValue.validate(value, row)),
  name: 'multiple-text', version: 1, kind: 'field', category: 'basic', icon: 'text',
  label: { en: 'Multiple short texts', tr: 'Çoklu kısa metin' }, propsSchema: textProps, defaultProps: { rows: defaultRows },
  ai: { description: 'Several labeled short text answers under one question.',
    propsHint: 'Give each row a stable value and a distinct label. Use repeat when the respondent decides the number of rows.' },
}

export const multipleNumberField: Extract<FieldTypeDef<MultipleNumberProps, InputRows<number>>, { readonly kind: 'field' }> = {
  ...inputRows<NumberRow, number>(finite, 'number', raw => raw ?? null,
    (value, { min, max, decimals }, context) => numberField.validate?.(value, {
      thousandsSeparator: false, ...(min !== undefined && { min }), ...(max !== undefined && { max }), ...(decimals !== undefined && { decimals }),
    }, context) ?? []),
  name: 'multiple-number', version: 1, kind: 'field', category: 'basic', icon: 'number',
  label: { en: 'Multiple numbers', tr: 'Çoklu sayı' }, propsSchema: numberProps, defaultProps: { rows: defaultRows },
  ai: { description: 'Several labeled numeric answers under one question, such as a quantity for each product.',
    propsHint: 'Give each row a stable value and a distinct label. min and max are inclusive for their row. Read one answer as field["row"].' },
}

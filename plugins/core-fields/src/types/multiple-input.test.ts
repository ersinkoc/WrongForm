import type { FieldNode, FormSchema } from '@wrongform/plugin-sdk/client'
import { expect, test } from 'vitest'
import { printInputRows } from '../print/multiple-input.js'
import { multipleNumberField, multipleTextField } from './multiple-input.js'

const label = { en: 'Apples', tr: 'Elma' }
const props = multipleNumberField.propsSchema.parse({ rows: [
  { value: 'apples', label, required: true, min: 1, max: 5, decimals: 1, unit: 'kg' }, { value: 'pears', label: { en: 'Pears' }, visible: 'extra' },
] })
const context = (visible: boolean | null) => ({ locale: 'en', now: '2026-12-24T10:00:00Z', path: [], expressionProps: { 'rows.1.visible': visible } })

const field: FieldNode = { id: 'nd_01', kind: 'field', type: 'core-fields/multiple-number', typeVersion: 1, key: 'fruit', layout: { span: 12 },
  label: { en: 'Fruit' }, props }
const emptyForm: FormSchema = {
  schemaVersion: 1, nodes: {}, variables: [], plugins: {}, pages: [{ id: 'pg_01', children: [] }],
  settings: { defaultLocale: 'en', locales: ['en'], mode: 'single', saveAndResume: { enabled: false, emailLink: false, ttlDays: 30 },
    limits: { onePer: 'none' }, antiAbuse: { pow: 'off', honeypot: true, minFillSeconds: 0 }, statuses: [], analytics: { enabled: false } },
  print: { paper: 'A4', orientation: 'portrait', marginsMm: { top: 15, right: 15, bottom: 15, left: 15 }, showEmpty: false, showQr: false },
  submit: { confirmation: { kind: 'message', title: { en: 'Done' }, body: { en: '' }, showPdfDownload: false, showEditLink: false } },
}

test('validates row settings', () => {
  const accepts = (rows: unknown) => multipleNumberField.propsSchema.safeParse({ rows }).success
  expect(accepts([{ value: 'a', label }])).toBe(true)
  for (const rows of [[], [{ value: 'a', label }, { value: 'a', label }], [{ value: 'a', label, min: 3, max: 2 }],
    [{ value: 'a.b', label }], [{ value: '__proto__', label }], [{ value: 'a', label: { en: ' ' } }]]) expect(accepts(rows), JSON.stringify(rows)).toBe(false)
})

test('keeps one entry per row and rejects unknown rows and types', () => {
  expect(multipleNumberField.normalize?.({ apples: 2 }, props)).toEqual({ apples: 2, pears: null })
  expect(multipleNumberField.normalize?.({ apples: null }, props)).toBeNull()
  const text = multipleTextField.propsSchema.parse({})
  expect(multipleTextField.normalize?.({ 'row-1': '  ', 'row-2': 'a\nb' }, text)).toEqual({ 'row-1': null, 'row-2': 'a b' })
  const schema = multipleNumberField.valueSchema(props)
  expect(schema.safeParse({ apples: 2, pears: null }).success).toBe(true)
  for (const value of [{ apples: '2' }, { other: 2 }, { apples: Infinity }]) {
    expect(schema.safeParse(multipleNumberField.normalize?.(value, props)).success).toBe(false)
  }
})

test('requires and limits only the visible rows and drops hidden answers', () => {
  const issues = (value: Record<string, number | null> | null, visible: boolean | null = true) => multipleNumberField.validate?.(value, props, context(visible))
  expect(multipleNumberField.validatesEmpty?.(props)).toBe(true)
  expect(issues(null)).toMatchObject([{ code: 'core-fields.row_required', path: ['apples'], message: { en: 'Apples: Enter an answer.', tr: 'Elma: Bir yanıt gir.' } }])
  expect(issues({ apples: 0, pears: 1 })).toMatchObject([{ code: 'core-fields.number_min', path: ['apples'] }])
  expect(issues({ apples: 6.25, pears: null })?.map(issue => issue.code)).toEqual(['core-fields.number_max', 'core-fields.number_decimals'])
  expect(issues({ apples: 2, pears: null })).toEqual([])
  const resolve = (visible: boolean | null) => multipleNumberField.resolveValue?.({ apples: null, pears: 3 }, props, { 'rows.1.visible': visible })
  expect(resolve(true)).toEqual({ apples: null, pears: 3 })
  expect(resolve(false)).toBeNull()
  expect(resolve(null)).toBeNull()
})

test('exports and prints a line for each row', () => {
  expect(multipleNumberField.export?.columns(field, props).map(column => [column.suffix, column.label.en])).toEqual([
    ['row.apples', 'Fruit · Apples'], ['row.pears', 'Fruit · Pears']])
  expect(multipleNumberField.export?.cells({ apples: 0, pears: null }, props, 'en')).toEqual([0, null])
  const print = { locale: 'tr', defaultLocale: 'en', showEmpty: false }
  expect(printInputRows({ apples: 2.5, pears: null }, props, print)).toEqual({ rows: [{ label: 'Elma', values: ['2,5 kg'] }] })
  expect(printInputRows({ apples: 1, pears: null }, props, { ...print, showEmpty: true })?.rows).toEqual([
    { label: 'Elma', values: ['1 kg'] }, { label: 'Pears', values: [] }])
  expect(printInputRows({ apples: 1 }, props, { ...print, showEmpty: true })?.rows).toHaveLength(1)
  expect(printInputRows(undefined, props, print)).toBeNull()
})

test('warns when a repeating group uses the same data key', () => {
  const base = { typeVersion: 1, props: {}, layout: { span: 12 } } as const
  const others: FormSchema['nodes'][keyof FormSchema['nodes']][] = [
    { ...base, id: 'nd_02', kind: 'repeat', type: 'core-fields/repeat', key: 'orders', children: ['nd_03'] },
    { ...base, id: 'nd_03', kind: 'section', type: 'core-fields/section', children: ['nd_04', 'nd_05'] },
    { ...base, id: 'nd_04', kind: 'field', type: 'core-fields/number', key: 'apples' },
    { ...base, id: 'nd_05', kind: 'field', type: 'core-fields/number', key: 'fruit' },
  ]
  const schema = (nodes: typeof others) => ({ ...emptyForm, nodes: Object.fromEntries(nodes.map(node => [node.id, node])) })
  expect(multipleNumberField.check?.(field, schema([field]))).toEqual([])
  expect(multipleNumberField.check?.(field, schema([field, ...others]))).toMatchObject([
    { severity: 'warning', path: ['nodes', 'nd_01', 'key'] }, { severity: 'warning', path: ['nodes', 'nd_01', 'props', 'rows', 0, 'value'] }])
})

import { v } from '@oxog/vld'
import type { FieldNode, FormSchema } from '@wrongform/builder-core'
import { createRegistryCatalog, emptySchema } from '@wrongform/kernel'
import { expect, test } from 'vitest'
import { enabledFields } from '../builder-catalog/contributions.js'
import type { ExportSubmission } from './projection.js'
import { compileExportPublication, createExportProjection, projectExportRow } from './projection.js'

const registry = createRegistryCatalog(() => new Set(['fixture']))
const propsSchema = v.strictObject({})
const dateContribution = { name: 'date', kind: 'field', version: 1, propsSchema, exprType: 'date' }
registry.fields.register('fixture', dateContribution)
const splitContribution = {
  name: 'parts', kind: 'field', version: 1, propsSchema, exprType: 'record',
  export: {
    columns: () => [{ suffix: 'name', label: { en: 'Office' } }, { suffix: 'city', label: { en: 'City' } }],
    cells: (value: unknown) => {
      const answer = v.object({ name: v.string(), city: v.string() }).optional().parse(value)
      return [answer?.name ?? null, answer?.city ?? null]
    },
  },
}
registry.fields.register('fixture', splitContribution)
const fields = enabledFields(registry, new Set(['fixture']))
const base = emptySchema('en')
const nodeBase = { kind: 'field', typeVersion: 1, props: {}, layout: { span: 12 } } as const
const office: FieldNode = { ...nodeBase, id: 'nd_office', type: 'fixture/parts', key: 'office' }
const date: FieldNode = { ...nodeBase, id: 'nd_date', type: 'fixture/date', key: 'date', label: { en: 'Date' } }
const note: FieldNode = { ...nodeBase, id: 'nd_note', type: 'fixture/text', key: 'note', label: { en: 'Note' } }
const secret: FieldNode = { ...nodeBase, id: 'nd_secret', type: 'fixture/text', key: 'secret', sensitive: true }

function publication(...nodes: FieldNode[]) {
  const schema: FormSchema = {
    ...base, pages: [{ id: 'pg_first', children: nodes.map(node => node.id) }],
    nodes: Object.fromEntries(nodes.map(node => [node.id, node])),
  }
  return compileExportPublication(schema, fields, 'en')
}

const row: ExportSubmission = {
  summary: {
    id: 'sub_row', formId: 'frm_form', versionId: 'fv_old', version: 1, number: 7, status: 'new',
    createdAt: '2026-12-03T08:00:00Z', updatedAt: '2026-12-03T09:00:00Z', assigneeId: null,
    tags: ['incoming'], respondentEmail: null, meta: { locale: 'tr', country: 'TR', device: 'mobile', source: 'web' },
  },
  values: {},
}

test('expands selected fields in order and carries date metadata to the writer', () => {
  const source = publication(office, date, note)
  const projection = createExportProjection(source, ['values.office', 'createdAt', 'values.date'])
  expect(projection.columns).toEqual([
    { key: 'values.office.name', label: { en: 'Office' } }, { key: 'values.office.city', label: { en: 'City' } },
    { key: 'createdAt', label: { en: 'Received', tr: 'Alınma zamanı' }, format: 'datetime' },
    { key: 'values.date', label: { en: 'Date' }, format: 'date' },
  ])
  expect(projectExportRow(projection, source, {
    ...row, values: { office: { name: 'Demo', city: 'Tallinn' }, date: '2026-12-03', note: 'excluded fixture' },
  })).toEqual({ 'values.office.name': 'Demo', 'values.office.city': 'Tallinn', createdAt: row.summary.createdAt, 'values.date': '2026-12-03' })
})

test('uses the original field key and leaves a replacement field blank', () => {
  const current = publication(office, note)
  const original = publication({ ...office, key: 'former_office' }, { ...note, id: 'nd_replaced' })
  const projection = createExportProjection(current, ['values.office', 'values.note'])
  expect(projectExportRow(projection, original, {
    ...row, values: { former_office: { name: 'Original', city: 'Ankara' }, note: 'other field' },
  })).toEqual({ 'values.office.name': 'Original', 'values.office.city': 'Ankara', 'values.note': null })
})

test('excludes sensitive selections and preserves JSON values for fields without an export callback', () => {
  const source = publication(note, secret)
  expect(() => createExportProjection(source, ['values.secret'])).toThrow('The export contains an unavailable column')
  expect(() => createExportProjection(source, ['values.unknown'])).toThrow('The export contains an unavailable column')
  const projection = createExportProjection(source)
  expect(projection.columns.map(column => column.key)).toEqual(['number', 'status', 'createdAt', 'values.note'])
  expect(projectExportRow(projection, source, { ...row, values: { note: { source: 'demo' }, secret: 'masked fixture' } })).toEqual({
    number: 7, status: 'new', createdAt: row.summary.createdAt, 'values.note': { source: 'demo' },
  })
  expect(projectExportRow(projection, publication({ ...note, sensitive: true }), { ...row, values: { note: 'masked fixture' } }))
    .toMatchObject({ 'values.note': null })
})

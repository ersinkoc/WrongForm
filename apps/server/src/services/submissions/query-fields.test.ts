import { emptySchema } from '@wrongform/kernel'
import type { FormSchema, Node } from '@wrongform/builder-core'
import { expect, test } from 'vitest'
import { describeQueryField, submissionQueryFields } from './query-fields.js'

const options = [{ value: 'annual', label: { en: 'Annual leave', tr: 'Yıllık izin' }, pinned: true }, { value: '', label: { en: 'Empty' } }]
const shape = { kind: 'field', layout: { span: 12 }, typeVersion: 1 } as const
const nodes: Node[] = [
  { ...shape, id: 'nd_01', type: 'fixture/choice', key: 'leave', props: { options } },
  { ...shape, id: 'nd_02', type: 'fixture/choices', key: 'days', props: { options, optionsSource: { kind: 'static' } } },
  { ...shape, id: 'nd_03', type: 'fixture/choice', key: 'branch', props: { options, optionsSource: { kind: 'dataset', datasetKey: 'branches', valueColumn: 'id', labelColumn: 'name' } } },
  { ...shape, id: 'nd_04', type: 'fixture/number', key: 'total', props: { options } },
  { ...shape, id: 'nd_05', type: 'fixture/choice', key: 'note', props: {} },
]
const base = emptySchema('en')
const form: FormSchema = { ...base, pages: [{ id: 'pg_01', children: nodes.map(node => node.id) }],
  nodes: Object.fromEntries(nodes.map(node => [node.id, node])) }
const catalog = submissionQueryFields(form, new Map([
  ['fixture/choice', { exprType: 'string' as const }], ['fixture/number', { exprType: 'number' as const }],
  ['fixture/choices', { exprType: { kind: 'list', item: 'string' } as const }],
]))

test('describes fixed choices only for callers that ask for them', () => {
  const described = (includeOptions: boolean) => Object.fromEntries([...catalog].filter(([field]) => field.startsWith('values.'))
    .map(([field, column]) => [field.slice(7), describeQueryField(field, column, includeOptions)]))
  const fixed = [{ value: 'annual', label: { en: 'Annual leave', tr: 'Yıllık izin' } }]
  const withOptions = described(true)
  expect(withOptions.leave).toEqual({ field: 'values.leave', kind: 'text', label: { en: 'leave' }, options: fixed })
  expect(withOptions.days).toEqual({ field: 'values.days', kind: 'textList', label: { en: 'days' }, options: fixed })
  for (const key of ['branch', 'total', 'note']) expect(withOptions[key]).not.toHaveProperty('options')
  for (const field of Object.values(described(false))) expect(field).not.toHaveProperty('options')
})

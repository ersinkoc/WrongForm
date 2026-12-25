import { emptySchema } from '@wrongform/schema'
import type { FormSchema, Node } from '@wrongform/schema'
import { expect, test } from 'vitest'
import { scoreSources } from './score-sources.js'

const list = ['a', 'b'].map(value => ({ value, label: { en: value } }))
const field = (id: string, key: string, type: string, props = {}) => ({ id, key, kind: 'field', type, typeVersion: 1, props, layout: { span: 12 } }) as Node
const nodes: Node[] = [
  field('nd_01', 'choice', 'core-fields/radio', { options: list }), field('nd_02', 'many', 'core-fields/checkboxes', { options: list }),
  field('nd_03', 'agree', 'core-fields/toggle'), field('nd_04', 'age', 'core-fields/number'), field('nd_05', 'name', 'core-fields/text'),
  field('nd_06', 'grid', 'core-fields/matrix', { rows: [{ ...list[0], visible: 'agree', pinned: true }], columns: list }),
  field('nd_07', 'why', 'core-fields/radio-comment', { choices: [{ ...list[0], comment: 'required' }] }),
  field('nd_08', 'inner', 'core-fields/number'), field('nd_10', 'score', 'core-fields/score'),
  { id: 'nd_09', key: 'group', kind: 'repeat', type: 'core-fields/repeat', typeVersion: 1, props: {}, layout: { span: 12 }, children: ['nd_08'] },
]
const schema: FormSchema = { ...emptySchema('en'), nodes: Object.fromEntries(nodes.map(node => [node.id, node])),
  pages: [{ id: 'pg_01', children: ['nd_01', 'nd_02', 'nd_03', 'nd_04', 'nd_05', 'nd_06', 'nd_07', 'nd_09', 'nd_10'] }] }
const registry = { fields: new Map([
  ['core-fields/radio', { exprType: 'string' as const }], ['core-fields/checkboxes', { exprType: { kind: 'list' as const, item: 'string' as const } }],
  ['core-fields/toggle', { exprType: 'boolean' as const }], ['core-fields/number', { exprType: 'number' as const }],
  ['core-fields/text', { exprType: 'string' as const }], ['core-fields/score', { exprType: 'number' as const }],
]) }

test('lists the questions that can add points and leaves out free text and repeating groups', () => {
  expect(scoreSources(schema, 'nd_10', registry).map(({ source, kind, options, rows }) =>
    [source, kind, options?.map(option => option.value).join(), rows?.map(row => row.value).join()])).toEqual([
    ['choice', 'options', 'a,b', undefined], ['many', 'options', 'a,b', undefined], ['agree', 'boolean', undefined, undefined],
    ['age', 'number', undefined, undefined], ['grid', 'cells', 'a,b', 'a'], ['why.selected', 'options', 'a', undefined],
  ])
  expect(scoreSources(schema, 'nd_08', registry)).toEqual([])
})

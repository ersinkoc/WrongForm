import { expect, test } from 'vitest'
import { emptySchema } from '../empty-schema.js'
import { exampleSchema } from '../fixtures/example.js'
import type { FieldNode, FormSchema, NodeId, RepeatNode } from '../types.js'
import { checkStructural } from './structural.js'

function field(id: NodeId, key: string): FieldNode {
  return { id, key, kind: 'field', type: 'core-fields/text', typeVersion: 1, layout: { span: 12 }, props: {} }
}

function repeat(id: NodeId, key: string, children: NodeId[]): RepeatNode {
  return { id, key, kind: 'repeat', children, type: 'core-fields/repeat', typeVersion: 1, layout: { span: 12 }, props: {} }
}

function formWith(nodes: FormSchema['nodes'], children: NodeId[]): FormSchema {
  const schema = emptySchema('en')
  return { ...schema, nodes, pages: [{ id: 'pg_01', children }] }
}

test('the normative example structurally passes with missing translations as warnings', () => {
  const issues = checkStructural(exampleSchema)
  expect(issues.length).toBeGreaterThan(0)
  expect(issues.every(issue => issue.code === 'text.missing_translation' && issue.severity === 'warning')).toBe(true)
  expect(checkStructural(emptySchema('tr'))).toEqual([])
})

test('a reference to a missing node and a mismatched node dictionary ID are invalid', () => {
  const schema = formWith({ nd_01: field('nd_02', 'name') }, ['nd_01', 'nd_03'])
  expect(checkStructural(schema)).toEqual([
    { code: 'schema.invalid', severity: 'error', path: ['pages', 0, 'children', 1] },
    { code: 'schema.invalid', severity: 'error', path: ['nodes', 'nd_01', 'id'] },
  ])
  expect(checkStructural(formWith({ nd_01: field('nd_01', 'name') }, ['nd_01']))).toEqual([])
})

test('orphans, duplicate references and cycles are detected without traversing them repeatedly', () => {
  const nodes = { nd_01: repeat('nd_01', 'group', ['nd_01']), nd_02: field('nd_02', 'orphan') }
  expect(checkStructural(formWith(nodes, ['nd_01']))).toEqual([
    { code: 'node.multi_parent', severity: 'error', path: ['nodes', 'nd_01', 'children', 0] },
    { code: 'node.orphan', severity: 'error', path: ['nodes', 'nd_02'] },
  ])
  expect(checkStructural(formWith(nodes, ['nd_01', 'nd_02'])).map(issue => issue.code)).toEqual(['node.multi_parent'])
  expect(checkStructural(formWith({ nd_01: field('nd_01', 'first') }, ['nd_01', 'nd_01']))).toHaveLength(1)
})

test('repeat isolates keys while sections keep the current scope', () => {
  const flat = field('nd_01', 'person')
  const inner = field('nd_02', 'person')
  const container = repeat('nd_03', 'people', ['nd_02'])
  expect(checkStructural(formWith({ nd_01: flat, nd_02: inner, nd_03: container }, ['nd_01', 'nd_03']))).toEqual([])
  const section = { ...container, kind: 'section' as const }
  expect(checkStructural(formWith({ nd_01: flat, nd_02: inner, nd_03: section }, ['nd_01', 'nd_03'])))
    .toContainEqual({ code: 'key.duplicate', severity: 'error', path: ['nodes', 'nd_02', 'key'] })
})

test('invalid data keys and variables are errors', () => {
  const schema = {
    ...formWith({ nd_01: field('nd_01', 'Bad-key') }, ['nd_01']),
    variables: [{ name: 'name', value: '1' }, { name: 'name', value: '2' }, { name: '3bad', value: '3' }],
  }
  expect(checkStructural(schema).map(issue => issue.code)).toEqual(['key.duplicate', 'key.invalid', 'key.invalid'])
})

test('missing localized labels have separate errors and warnings, empty translations are allowed', () => {
  const node = { ...field('nd_01', 'name'), label: { en: '', fr: 'Nom' }, placeholder: { fr: 'Nom' } }
  const schema = formWith({ nd_01: node }, ['nd_01'])
  schema.settings.locales.push('fr')
  expect(checkStructural(schema)).toEqual([
    { code: 'text.missing_default', severity: 'error', path: ['nodes', 'nd_01', 'placeholder', 'en'] },
    ...schema.settings.statuses.map((_, index) => ({
      code: 'text.missing_translation', severity: 'warning', path: ['settings', 'statuses', index, 'label', 'fr'],
    })),
    { code: 'text.missing_translation', severity: 'warning', path: ['submit', 'confirmation', 'title', 'fr'] },
    { code: 'text.missing_translation', severity: 'warning', path: ['submit', 'confirmation', 'body', 'fr'] },
  ])
})

test('invalid navigation, locale settings and deeply nested repeats are reported', () => {
  const base = formWith({
    nd_01: repeat('nd_01', 'a', ['nd_02']), nd_02: repeat('nd_02', 'b', ['nd_03']),
    nd_03: repeat('nd_03', 'c', ['nd_04']), nd_04: repeat('nd_04', 'd', []),
  }, ['nd_01'])
  const schema: FormSchema = {
    ...base,
    settings: { ...base.settings, locales: ['tr', 'tr'] },
    pages: [
      { id: 'pg_01', children: ['nd_01'], next: [{ when: 'true', goto: 'pg_03' }] },
      { id: 'pg_01', children: [], next: [{ when: 'true', goto: '$submit' }] },
    ],
  }
  expect(checkStructural(schema).filter(issue => issue.code === 'schema.invalid').map(issue => issue.path)).toEqual([
    ['settings', 'locales'], ['pages'], ['pages', 0, 'next', 0, 'goto'], ['pages', 1, 'id'], ['nodes', 'nd_04'],
  ])
})

import { expect, test } from 'vitest'
import { diff } from './diff.js'
import { draft, field } from './ops/fixtures/draft.js'

test('reports stable field, page and settings changes in the chosen direction', () => {
  const before = draft()
  const first = before.pages[0] ?? expect.unreachable()
  const second = before.pages[1] ?? expect.unreachable()
  const { nd_01: previous, nd_02: removed, ...remaining } = before.nodes
  if (!previous || !removed) expect.unreachable()
  const after = {
    ...before,
    pages: [
      { ...first, title: { en: 'Intake' }, children: ['nd_07', 'nd_03'] },
      { ...second, children: ['nd_04', 'nd_01', 'nd_05'] },
    ],
    nodes: { ...remaining, nd_01: { ...previous, label: { en: 'Contact' } }, nd_07: field('nd_07') },
    settings: { ...before.settings, defaultLocale: 'tr', locales: ['en', 'tr'] },
  } satisfies typeof before
  expect(diff(before, after)).toEqual({
    nodes: [
      { id: 'nd_01', kind: 'changed', moved: true, paths: [['label']], label: { en: 'Contact' }, key: 'nd_01' },
      { id: 'nd_02', kind: 'removed', moved: false, paths: [], key: 'nd_02' },
      { id: 'nd_07', kind: 'added', moved: false, paths: [], key: 'nd_07' },
    ],
    pages: [{ id: 'pg_01', position: 1, kind: 'changed', moved: false, paths: [['title']], label: { en: 'Intake' } }],
    settings: [['settings', 'defaultLocale'], ['settings', 'locales', 1]],
  })
  expect(diff(after, before).nodes.map(node => node.kind)).toEqual(['changed', 'added', 'removed'])
})

test('reports relative reordering with nested edits and ignores inserted or removed siblings', () => {
  const schema = draft()
  const first = schema.pages[0] ?? expect.unreachable()
  const second = schema.pages[1] ?? expect.unreachable()
  const labelled = { ...field('nd_01'), label: { en: 'Before', tr: 'İletişim' }, props: { labels: ['one', 'two'], a: 1 } }
  const before = { ...schema, nodes: { ...schema.nodes, nd_01: labelled } }
  const after = {
    ...before,
    pages: [second, { id: 'pg_03', children: [] }, { ...first, children: ['nd_03', 'nd_02', 'nd_01'] }],
    nodes: { ...before.nodes, nd_01: { ...labelled, label: { tr: 'İletişim', en: 'After' }, props: { a: 1, labels: ['one', 'three'] } } },
  } satisfies typeof before
  expect(diff(before, after)).toMatchObject({
    nodes: [
      { id: 'nd_01', moved: true, paths: [['label', 'en'], ['props', 'labels', 1]] },
      { id: 'nd_03', moved: true, paths: [] },
    ],
    pages: [
      { id: 'pg_01', position: 3, kind: 'changed', moved: true, paths: [] },
      { id: 'pg_02', position: 1, kind: 'changed', moved: true, paths: [] },
      { id: 'pg_03', position: 2, kind: 'added', moved: false, paths: [] },
    ],
    settings: [],
  })
  expect(diff(after, after)).toEqual({ nodes: [], pages: [], settings: [] })
  expect(diff(before, { ...before, pages: [{ id: 'pg_03', children: [] }, first] }).pages).toEqual([
    { id: 'pg_02', position: 2, kind: 'removed', moved: false, paths: [] },
    { id: 'pg_03', position: 1, kind: 'added', moved: false, paths: [] },
  ])
})

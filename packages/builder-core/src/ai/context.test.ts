import type { EngineRegistry } from '@wrongform/engine'
import { emptySchema } from '@wrongform/schema'
import type { FieldNode, FormSchema, Node, NodeId } from '@wrongform/schema'
import { expect, test } from 'vitest'
import { describeForm } from './context.js'

const registry: EngineRegistry = {
  fields: new Map([['sample/text', { exprType: 'string' }], ['sample/repeat', { kind: 'repeat', exprType: { kind: 'list', item: 'record' } }]]),
  functions: new Map(),
}

function field(id: NodeId, key: string, label: string, details?: Partial<FieldNode>): FieldNode {
  return { id, key, kind: 'field', type: 'sample/text', typeVersion: 1, props: {}, layout: { span: 12 }, label: { en: label }, ...details }
}

function repeat(id: NodeId, key: string, children: NodeId[]): Node {
  return { id, key, children, kind: 'repeat', type: 'sample/repeat', typeVersion: 1, props: {}, layout: { span: 12 }, label: { en: key } }
}

function schema(): FormSchema {
  const start = emptySchema('en')
  const nodes = [
    repeat('nd_01', 'primary_items', ['nd_02', 'nd_03']), field('nd_02', 'quantity', 'In-scope quantity', { props: { maxLength: 9 } }),
    field('nd_03', 'detail', 'Requested field', { label: { en: 'Requested field', tr: 'İstenen alan' },
      logic: { visible: "$item.quantity == '5' && $var.region_allowed", required: true } }),
    repeat('nd_04', 'other_items', ['nd_05']), field('nd_05', 'quantity', 'Other quantity', { props: { maxLength: 991 } }),
    field('nd_06', 'region', 'Region', { props: { maxLength: 2 } }),
    field('nd_07', 'notes', 'Notes', { description: { en: 'Extended instructions' } }),
  ]
  return { ...start, settings: { ...start.settings, locales: ['en', 'tr'], mode: 'wizard' },
    pages: [
      { id: 'pg_01', children: ['nd_06', 'nd_01', 'nd_04'], title: { tr: 'İlk adım', en: 'First step' } },
      { id: 'pg_02', children: ['nd_07'], title: { en: 'Next step' }, description: { en: 'More details' } },
    ],
    nodes: Object.fromEntries(nodes.map(node => [node.id, node])),
    variables: [{ name: 'region_allowed', value: "region == 'TR'" }, { name: 'unrelated', value: "'unrelated example'" }],
  }
}

test('describes the localized form and reads the page tree in display order', () => {
  const input = schema()
  const original = structuredClone(input)
  const description = describeForm(input, 'tr', { title: 'Sipariş "A"' })
  expect(description).toContain('form "Sipariş \\"A\\"" locales=[en,tr] default=en mode=wizard')
  expect(description).toContain('page pg_01 "İlk adım"')
  expect(description).toContain('page pg_02 "Next step"')
  expect(description).toContain('label="İstenen alan"')
  expect(description).toContain('description="Extended instructions"')
  expect(description).toContain('"maxLength":991')
  expect(description).toContain('unrelated example')
  expect(description.split('\n').flatMap(line => /^\s*(nd_\w+)/u.exec(line)?.[1] ?? []))
    .toEqual(['nd_06', 'nd_01', 'nd_02', 'nd_03', 'nd_04', 'nd_05', 'nd_07'])
  expect(input).toEqual(original)
})

test('expands selected subtrees, scoped WFX dependencies and ancestors without including sibling details', () => {
  const input = schema()
  const focus = { selection: ['nd_03'] as const, registry }
  const description = describeForm(input, 'en', { focus })
  expect(description).toContain('selection=[nd_03]')
  expect(description).toContain('key=primary_items')
  expect(description).toContain('key=quantity')
  expect(description).toContain('"maxLength":9')
  expect(description).toContain('key=region')
  expect(description).toContain("region == 'TR'")
  expect(description).toContain('nd_05 sample/text label="Other quantity"')
  expect(description).toContain('page pg_02 "Next step"')
  expect(description).not.toContain('991')
  expect(description).not.toContain('key=other_items')
  expect(description).not.toContain('More details')
  expect(description).not.toContain('Extended instructions')
  expect(description).not.toContain('unrelated example')
  const subtree = describeForm(input, 'en', { focus: { selection: ['nd_04'], registry } })
  expect(subtree).toContain('selection=[nd_04]')
  expect(subtree).toContain('"maxLength":991')
  expect(subtree).not.toContain('key=detail')
})

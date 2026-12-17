import { expect, test } from 'vitest'
import { checkBlockFragment, instantiateFragment } from './fragment.js'
import { newId } from './ids.js'
import type { BlockFragment, FieldNode, NodeId } from './types.js'

function field(id: NodeId, key: string): FieldNode {
  return {
    id, key, kind: 'field', type: 'core-fields/text', typeVersion: 1, layout: { span: 6 },
    props: { style: { color: 'blue' } },
  }
}

test('new IDs carry 26 Crockford characters and preserve prefix and time ordering', () => {
  const first = newId('pg')
  const generated = Array.from({ length: 100 }, () => newId('pg'))
  expect(first).toMatch(/^pg_[0-7][0-9A-HJKMNP-TV-Z]{25}$/)
  expect(new Set(generated).size).toBe(generated.length)
  expect(generated.every(id => id.slice(0, 13) >= first.slice(0, 13))).toBe(true)
})

test('fragment remaps node IDs and chooses free suffixes without renaming nested repeat keys', () => {
  const fragment: BlockFragment = {
    rootIds: ['nd_01', 'nd_02', 'nd_03'],
    nodes: {
      nd_01: field('nd_01', 'person'),
      nd_02: field('nd_02', 'person_2'),
      nd_03: {
        id: 'nd_03', kind: 'repeat', type: 'core-fields/repeat', typeVersion: 1, key: 'people',
        children: ['nd_04'], props: {}, layout: { span: 12 },
      },
      nd_04: field('nd_04', 'person'),
    },
    variables: [{ name: 'count', value: 'count(people)' }],
  }
  const result = instantiateFragment(fragment, { existingKeys: ['person', 'person_3'], block: { blockId: 'blk_1', version: 2 } })
  expect(result.success).toBe(true)
  if (!result.success) return
  const { fragment: copy, nodeIds, keyRenames } = result.data
  const firstId = nodeIds.get('nd_01')
  const repeatId = nodeIds.get('nd_03')
  const childId = nodeIds.get('nd_04')
  expect(firstId).toMatch(/^nd_[0-9A-HJKMNP-TV-Z]{26}$/)
  expect(copy.rootIds).toEqual([firstId, nodeIds.get('nd_02'), repeatId])
  expect(copy.nodes[firstId ?? 'nd_01']).toMatchObject({
    id: firstId, key: 'person_4', blockRef: { blockId: 'blk_1', version: 2, detached: false },
  })
  expect(copy.nodes[repeatId ?? 'nd_03']).toMatchObject({ children: [childId] })
  expect(copy.nodes[childId ?? 'nd_04']).toMatchObject({ key: 'person' })
  expect(copy.nodes[childId ?? 'nd_04']?.blockRef).toBeUndefined()
  expect(keyRenames).toEqual([{ from: 'person', to: 'person_4', nodeId: firstId }])
  expect(copy.nodes[firstId ?? 'nd_01']?.props.style).not.toBe(fragment.nodes.nd_01?.props.style)
  expect(copy.variables).toEqual(fragment.variables)
  expect(copy.variables).not.toBe(fragment.variables)
})

test('suffixing long data keys leaves the resulting key within 64 characters', () => {
  const key = 'a'.repeat(64)
  const result = instantiateFragment({ rootIds: ['nd_01'], nodes: { nd_01: field('nd_01', key) } }, { existingKeys: [key] })
  expect(result.data?.keyRenames[0]?.to).toBe(`${'a'.repeat(62)}_2`)
})

test('reserves the attached field identity and key before allocating new fields', () => {
  const fragment = { rootIds: ['nd_01', 'nd_02'], nodes: {
    nd_01: field('nd_01', 'contact'), nd_02: field('nd_02', 'person'),
  } } satisfies BlockFragment
  const result = instantiateFragment(fragment, { existingKeys: ['contact'], preferredNodeIds: new Map([['nd_01', 'nd_08']]),
    preferredKeys: new Map([['nd_01', 'person']]) })
  expect(result.data?.fragment.nodes.nd_08).toMatchObject({ key: 'person' })
  expect(result.data?.keyRenames).toMatchObject([{ nodeId: 'nd_08', from: 'contact', to: 'person' }, { from: 'person', to: 'person_2' }])
  expect(instantiateFragment(fragment, { existingNodeIds: ['nd_08'], preferredNodeIds: new Map([['nd_01', 'nd_08']]) }))
    .toMatchObject({ success: false, error: [{ code: 'schema.invalid', path: ['nodes', 'nd_01', 'id'] }] })
  expect(instantiateFragment(fragment, { existingKeys: ['person'], preferredKeys: new Map([['nd_01', 'person']]) }))
    .toMatchObject({ success: false, error: [{ code: 'key.duplicate', path: ['nodes', 'nd_01', 'key'] }] })
})

test('a broken fragment returns path-specific schema issues', () => {
  expect(instantiateFragment({ rootIds: ['nd_01'], nodes: {} })).toMatchObject({
    success: false, error: [{ code: 'schema.invalid', path: ['rootIds', 0] }],
  })
  expect(instantiateFragment({ rootIds: ['invalid'], nodes: {} })).toMatchObject({
    success: false, error: [{ code: 'schema.invalid', path: ['rootIds', 0] }],
  })
})

test('stored blocks require reachable nodes and independent, unique definitions', () => {
  const first = field('nd_01', 'name')
  const second = field('nd_02', 'name')
  expect(checkBlockFragment({ rootIds: [first.id], nodes: { [first.id]: first } })).toEqual([])
  expect(checkBlockFragment({ rootIds: [], nodes: {} })).toMatchObject([{ code: 'schema.invalid', path: ['rootIds'] }])
  expect(checkBlockFragment({
    rootIds: [first.id, second.id],
    nodes: { [first.id]: first, [second.id]: { ...second, blockRef: { blockId: 'blk_old', version: 1, detached: true } } },
    variables: [{ name: 'answer', value: '1' }, { name: 'answer', value: '2' }],
  })).toMatchObject([
    { code: 'key.duplicate', path: ['nodes', second.id, 'key'] },
    { code: 'key.duplicate', path: ['variables', 1, 'name'] },
    { code: 'schema.invalid', path: ['nodes', second.id, 'blockRef'] },
  ])
})

test('display nodes and sections preserve content and have their child references remapped', () => {
  const display = { ...field('nd_02', 'unused') }
  const result = instantiateFragment({
    rootIds: ['nd_01'],
    nodes: {
      nd_01: {
        id: 'nd_01', kind: 'section', children: ['nd_02'],
        type: 'core-fields/section', typeVersion: 1, layout: { span: 12 }, props: {},
      },
      nd_02: {
        id: display.id, kind: 'display', type: 'core-display/divider',
        typeVersion: display.typeVersion, layout: display.layout, props: display.props,
      },
    },
  })
  expect(result.success).toBe(true)
  if (!result.success) return
  const { fragment, nodeIds } = result.data
  const child = nodeIds.get('nd_02')
  expect(fragment.nodes[nodeIds.get('nd_01') ?? 'nd_01']).toMatchObject({ children: [child] })
  expect(fragment.nodes[child ?? 'nd_02']).toMatchObject({ kind: 'display', props: display.props })
})

test('fragment cloning returns an issue for uncloneable values', () => {
  const node = { ...field('nd_01', 'value'), props: { action: () => 1 } }
  expect(instantiateFragment({ rootIds: [node.id], nodes: { [node.id]: node } })).toMatchObject({
    success: false, error: [{ code: 'schema.invalid', path: ['nodes'] }],
  })
})

test('remaps checkout field IDs inside a copied fragment and retains references outside it', () => {
  const payer = { ...field('nd_01', 'payer'), sensitive: true }
  const checkout: FieldNode = {
    ...field('nd_02', 'payment'), type: 'payment-fixture/payment',
    props: { checkoutFields: { buyer_name: payer.id, email: 'nd_03' } },
  }
  const result = instantiateFragment({ rootIds: [payer.id, checkout.id], nodes: { [payer.id]: payer, [checkout.id]: checkout } })
  if (!result.success) return expect.unreachable()
  const { fragment, nodeIds } = result.data
  const copied = nodeIds.get(checkout.id) ?? expect.unreachable()
  expect(fragment.nodes[copied]?.props.checkoutFields).toEqual({ buyer_name: nodeIds.get(payer.id), email: 'nd_03' })
  expect(checkout.props.checkoutFields).toEqual({ buyer_name: payer.id, email: 'nd_03' })
})

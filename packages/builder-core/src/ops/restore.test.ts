import { emptySchema } from '@wrongform/schema'
import type { FormSchema, Node, NodeId, PageId } from '@wrongform/schema'
import { expect, test } from 'vitest'
import { planFormRestore } from '../diff.js'
import { operationWrites, overlaps } from '../client/history-effects.js'
import { apply } from './apply.js'
import type { Op } from './types.js'
import { rebase, transform } from './transform.js'

type Keys = readonly number[]

function snapshot(keys: Keys, variant: number): FormSchema {
  const schema = emptySchema('en')
  const first: PageId = 'pg_01'
  const second: PageId = 'pg_02'
  const section: NodeId = 'nd_A'
  const children = keys.map<NodeId>(key => `nd_${key}`)
  const split = variant % (keys.length + 1)
  const nodes: FormSchema['nodes'] = {
    [section]: { id: section, type: 'sample/section', kind: 'section', typeVersion: 1, children: children.slice(0, split),
      layout: { span: 12 }, props: {}, label: { en: `Group ${variant % 5}` } },
    ...Object.fromEntries(keys.map((key, index): [NodeId, Node] => [`nd_${key}`, {
      id: `nd_${key}`, type: 'sample/text', kind: 'field', typeVersion: 1, key: `key_${index}`, props: {}, layout: { span: 6 },
      label: { en: `Option ${variant % 3}/${key}` }, ...(variant % 3 === 0 && { logic: { visible: 'false' } }),
    }])),
  }
  const pages = [
    { id: first, title: { en: 'Office' }, children: [section] },
    { id: second, title: { en: 'Remote' }, children: children.slice(split) },
  ]
  return { ...schema, nodes, pages: variant % 2 ? pages : pages.toReversed(),
    settings: { ...schema.settings, mode: 'wizard', locales: variant % 3 ? ['en'] : ['en', 'tr'] },
    variables: variant % 2 ? [] : [{ name: 'limit', value: String(variant) }],
    print: { ...schema.print, showQr: variant % 4 === 0 },
  }
}

test('applies and reverses deterministic snapshot differences without intermediate key or page collisions', () => {
  const possible = [1, 2, 3, 4, 5, 6, 7]
  let seed = 261
  function keys() {
    seed = (Math.imul(seed, 1_664_525) + 1_013_904_223) >>> 0
    const result = possible.filter((_, digit) => (seed & (1 << digit)) !== 0)
    return seed % 2 ? result : result.toReversed()
  }
  for (let trial = 0; trial < 100; trial++) {
    const from = snapshot(keys(), trial)
    const to = snapshot(keys(), trial + 1)
    const op = planFormRestore(from, to) ?? expect.unreachable('Expected a version difference')
    const result = apply(from, op)
    if (!result.success) expect.unreachable(JSON.stringify(result.error))
    expect(result.data.schema).toEqual(to)
    expect(result.data.inverse).toHaveLength(1)
    expect(apply(result.data.schema, result.data.inverse[0])).toMatchObject({ success: true, data: { schema: from } })
    expect(planFormRestore(to, structuredClone(to))).toBeUndefined()
  }
})

test('keeps unchanged nodes shared and rejects an invalid or concurrent replacement', () => {
  const initial = snapshot([1, 2], 1)
  const next = { ...initial, print: { ...initial.print, showQr: true } }
  const op = planFormRestore(initial, next) ?? expect.unreachable()
  expect(op.nodes).toEqual({})
  const stored = apply(initial, op)
  if (!stored.success) expect.unreachable()
  expect(stored.data.schema.nodes['nd_1']).toBe(initial.nodes['nd_1'])
  expect(apply(initial, { kind: 'form.restore', nodes: { nd_1: null } })).toMatchObject({ success: false })
  const change: Op = { kind: 'node.set', nodeId: 'nd_1', path: ['label', 'en'], value: 'Unsubmitted change' }
  const barrier = operationWrites(initial, op, false)[0] ?? expect.unreachable()
  const previous = operationWrites(initial, change, false)[0] ?? expect.unreachable()
  expect(overlaps(barrier, previous)).toBe(true)
  expect(transform(initial, change, op)).toMatchObject({ success: false, error: { code: 'revision_changed' } })
  const rebased = rebase(initial, 0, [{ txId: 'client', baseRev: 0, source: 'user', ops: [{ opId: 'rename', op: change }] }],
    [{ txId: 'restore', opId: 'restored', op, rev: 1 }])
  expect(rebased).toMatchObject({ success: true, data: { schema: next, pending: [], rejected: [{ opId: 'rename', error: { code: 'revision_changed' } }] } })
})

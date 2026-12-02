import { emptySchema, newId } from '@wrongform/schema'
import type { FormSchema, Node } from '@wrongform/schema'
import { expect, test } from 'vitest'
import { apply } from '../ops/apply.js'
import type { Op } from '../ops/types.js'
import { planBlockDetach } from './block-instance.js'

test('detaches an entire instance in place and preserves neighboring linked or legacy nodes', () => {
  const instanceId = newId('bki')
  const blockId = newId('blk')
  const linked = { blockId, version: 3, detached: false }
  const repeat = { id: 'nd_01', kind: 'repeat', type: 'core-fields/repeat', typeVersion: 1, key: 'rows', props: { max: 10 },
    layout: { span: 12 }, children: ['nd_02'], blockRef: { ...linked, link: { instanceId, sourceNodeId: 'nd_05' } } } satisfies Node
  const item = { id: 'nd_02', kind: 'field', type: 'core-fields/text', typeVersion: 1, key: 'reason', props: { maxLength: 50 },
    layout: { span: 6 }, blockRef: { ...linked, link: { instanceId, sourceNodeId: 'nd_06' } } } satisfies Node
  const other = { ...item, id: 'nd_03', key: 'external', blockRef: { ...item.blockRef, link: { ...item.blockRef.link, instanceId: newId('bki') } } } satisfies Node
  const legacy = { ...item, id: 'nd_04', key: 'legacy', blockRef: linked } satisfies Node
  const base = emptySchema('en')
  const page = base.pages[0]!
  const schema: FormSchema = { ...base, pages: [{ ...page, children: ['nd_01', 'nd_03', 'nd_04'] }],
    nodes: { nd_01: repeat, nd_02: item, nd_03: other, nd_04: legacy } }
  const ops = planBlockDetach(schema, item.id)
  expect(ops).toMatchObject([{ nodeId: repeat.id, value: { ...repeat.blockRef, detached: true } },
    { nodeId: item.id, value: { ...item.blockRef, detached: true } }])
  expect(planBlockDetach(schema, legacy.id)).toMatchObject([{ nodeId: legacy.id, value: { ...legacy.blockRef, detached: true } }])
  let modified = schema
  const inverses: Op[] = []
  for (const op of ops) {
    const result = apply(modified, op)
    if (!result.success) return expect.unreachable(result.error.code)
    modified = result.data.schema
    inverses.unshift(...result.data.inverse)
  }
  expect(modified.pages).toBe(schema.pages)
  expect(modified.nodes[other.id]).toBe(other)
  expect(modified.nodes[legacy.id]).toBe(legacy)
  expect(modified.nodes[item.id]).toEqual({ ...item, blockRef: { ...item.blockRef, detached: true } })
  expect(planBlockDetach(modified, item.id)).toEqual([])
  for (const op of inverses) {
    const result = apply(modified, op)
    if (!result.success) return expect.unreachable(result.error.code)
    modified = result.data.schema
  }
  expect(modified).toEqual(schema)
})

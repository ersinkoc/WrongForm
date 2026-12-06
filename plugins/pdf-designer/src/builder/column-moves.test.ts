import { expect, test } from 'vitest'
import type { DesignedBlock } from '../model.js'
import { moveColumnBlock } from './column-moves.js'

const spacer: DesignedBlock = { type: 'spacer', heightMm: 7 }
const section: DesignedBlock = { type: 'conditional', when: 'true', children: [spacer] }
const heading: DesignedBlock = { type: 'heading', level: 2, content: { tr: 'Belge' } }

test('moves a block and all of its children into an empty or occupied column', () => {
  const columns = [[section], [], [heading, spacer]]
  const moved = moveColumnBlock(columns, { column: 0, index: 0 }, { column: 1, index: 0 })
  expect(moved).toEqual([[], [section], [heading, spacer]])
  expect(moved?.[1]?.[0]).toBe(section)
  const inserted = moveColumnBlock(moved ?? [], { column: 1, index: 0 }, { column: 2, index: 1 })
  expect(inserted?.[2]).toEqual([heading, section, spacer])
  expect(inserted?.[0]).toBe(moved?.[0])
  expect(columns).toEqual([[section], [], [heading, spacer]])
})

test('reorders within a column and ignores illegal or unchanged moves', () => {
  expect(moveColumnBlock([[heading, spacer]], { column: 0, index: 0 }, { column: 0, index: 2 })).toEqual([[spacer, heading]])
  const columns = [[heading], Array.from({ length: 100 }, () => spacer)]
  for (const to of [{ column: 0, index: 0 }, { column: 0, index: -1 }, { column: 0, index: 2 }, { column: 1, index: 0 }, { column: 2, index: 0 }]) {
    expect(moveColumnBlock(columns, { column: 0, index: 0 }, to)).toBeUndefined()
  }
  expect(moveColumnBlock(columns, { column: 0, index: 1 }, { column: 0, index: 0 })).toBeUndefined()
})

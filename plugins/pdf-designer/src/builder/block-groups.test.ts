import { expect, test } from 'vitest'
import type { DesignedBlock } from '../model.js'
import { groupAt, moveBlock, repeatAt, replaceGroup } from './block-groups.js'

test('reorders a nested column while preserving other groups and ancestor settings', () => {
  const title = { type: 'heading', level: 2, content: { tr: 'Başlık' } } as const
  const spacer = { type: 'spacer', heightMm: 7 } as const
  const note = { type: 'text', content: { tr: 'Not' } } as const
  const original: DesignedBlock[] = [
    { type: 'conditional', when: 'true', children: [
      { type: 'columns', widthsPct: [40, 60], columns: [[title, spacer], [note]] },
    ] },
  ]
  const path = [{ index: 0 }, { index: 0, column: 0 }]
  const current = groupAt(original, path) ?? expect.unreachable('Expected the first column')
  expect(current).toEqual([title, spacer])
  const revised = replaceGroup(original, path, moveBlock(current, 0, 1))
  expect(groupAt(revised, path)).toEqual([spacer, title])
  expect(groupAt(revised, [{ index: 0 }, { index: 0, column: 1 }])).toEqual([note])
  expect(groupAt(original, path)).toEqual([title, spacer])
  expect(revised[0]).toMatchObject({ type: 'conditional', when: 'true', children: [{ widthsPct: [40, 60] }] })
  expect(groupAt(revised, [{ index: 0 }, { index: 0, column: 3 }])).toBeUndefined()
})

test('keeps the existing order when a drag source or target does not exist', () => {
  const group: DesignedBlock[] = [{ type: 'pageBreak' }, { type: 'divider' }]
  expect(moveBlock(group, -1, 0)).toBe(group)
  expect(moveBlock(group, 0, 2)).toBe(group)
  expect(moveBlock(group, 1, 1)).toBe(group)
})


test('binds printable fields to the innermost repeat through intervening column and condition groups', () => {
  const groups: DesignedBlock[] = [{ type: 'repeat', source: { repeatKey: 'lines' }, children: [
    { type: 'columns', widthsPct: [100], columns: [[{ type: 'conditional', when: 'true', children: [
      { type: 'repeat', source: { repeatKey: 'details' }, children: [] },
    ] }]] },
  ] }]
  const row = [{ index: 0 }, { index: 0, column: 0 }, { index: 0 }]
  expect(repeatAt(groups, row)).toBe('lines')
  expect(repeatAt(groups, [...row, { index: 0 }])).toBe('details')
  expect(repeatAt(groups, [])).toBeUndefined()
  expect(repeatAt(groups, [...row, { index: 1 }])).toBeUndefined()
})

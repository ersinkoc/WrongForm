import type { FieldNode } from '@wrongform/plugin-sdk/client'
import { expect, test } from 'vitest'
import { rankingField } from './ranking.js'

const options = [
  { value: 'speed', label: { en: 'Speed', tr: 'Hız' } },
  { value: 'price', label: { en: 'Price', tr: 'Fiyat' } },
  { value: 'support', label: { en: 'Support', tr: 'Destek' } },
]
const context = { locale: 'en', now: '2026-01-01T00:00:00.000Z', path: [], expressionProps: {} }

test('keeps the order and rejects duplicate or unknown options', () => {
  const props = rankingField.propsSchema.parse({ options })
  const schema = rankingField.valueSchema?.(props)
  expect(schema?.safeParse(['support', 'speed', 'price'])).toMatchObject({ success: true, data: ['support', 'speed', 'price'] })
  expect(schema?.safeParse(['speed', 'speed', 'price']).success).toBe(false)
  expect(schema?.safeParse(['speed', 'unknown', 'price']).success).toBe(false)
  expect(schema?.safeParse('speed').success).toBe(false)
  expect(rankingField.isEmpty?.([], props)).toBe(true)
})

test('requires every rank unless a shorter ranking is allowed', () => {
  const codes = (settings: object, value: string[]) =>
    rankingField.validate?.(value, rankingField.propsSchema.parse({ options, ...settings }), context)?.map(issue => issue.code)
  expect(codes({}, ['speed', 'price'])).toEqual(['core-fields.ranking_min'])
  expect(codes({}, ['speed', 'price', 'support'])).toEqual([])
  expect(codes({ maxRank: 2 }, ['speed'])).toEqual(['core-fields.ranking_min'])
  expect(codes({ maxRank: 2 }, ['speed', 'price'])).toEqual([])
  expect(codes({ maxRank: 2 }, ['speed', 'price', 'support'])).toEqual(['core-fields.ranking_max'])
  expect(codes({ minRank: 1, maxRank: 2 }, ['speed'])).toEqual([])
})

test('refuses limits that do not fit the options', () => {
  for (const settings of [{ maxRank: 4 }, { minRank: 4 }, { minRank: 3, maxRank: 2 }, { maxRank: 0 }]) {
    expect(rankingField.propsSchema.safeParse({ options, ...settings }).success).toBe(false)
  }
})

test('exports one labeled column per rank', () => {
  const props = rankingField.propsSchema.parse({ options, minRank: 1, maxRank: 2 })
  const node: FieldNode = { id: 'nd_01', kind: 'field', key: 'priority', type: 'core-fields/ranking', typeVersion: 1,
    label: { en: 'Priorities', tr: 'Öncelikler' }, props, layout: { span: 12 } }
  expect(rankingField.export?.columns(node, props)).toEqual([
    { suffix: 'rank.1', label: { en: 'Priorities · Rank 1', tr: 'Öncelikler · 1. sıra' } },
    { suffix: 'rank.2', label: { en: 'Priorities · Rank 2', tr: 'Öncelikler · 2. sıra' } },
  ])
  expect(rankingField.export?.cells(['support', 'speed'], props, 'tr')).toEqual(['Destek', 'Hız'])
  expect(rankingField.export?.cells(['retired'], props, 'en')).toEqual(['retired', null])
  expect(rankingField.export?.cells(undefined, props, 'en')).toEqual([null, null])
})

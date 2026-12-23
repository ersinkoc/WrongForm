import { expect, test } from 'vitest'
import { rankingField } from '../types/ranking.js'
import { printRanking } from './ranking.js'

const props = rankingField.propsSchema.parse({ options: [
  { value: 'speed', label: { en: 'Speed', tr: 'Hız' } }, { value: 'price', label: { en: 'Price' } },
] })
const context = { locale: 'tr', defaultLocale: 'en', showEmpty: false, showAllOptions: false }

test('numbers the stored order in the response language', () => {
  expect(printRanking(['price', 'speed'], props, context)).toBe('1. Price\n2. Hız')
  expect(printRanking(['retired'], props, context)).toBe('1. retired')
  expect(printRanking([], props, context)).toBeUndefined()
  expect(printRanking(undefined, props, context)).toBeUndefined()
})

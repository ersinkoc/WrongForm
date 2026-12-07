import { expect, test } from 'vitest'
import { ruleCases } from './datasets/rules/cases.ts'
import { scoreRuleExpression } from './rule-metrics.ts'

test('gives 80 bilingual rule cases independent positive and negative expectation rows', () => {
  expect(ruleCases).toHaveLength(80)
  expect(new Set(ruleCases.map(({ id }) => id)).size).toBe(80)
  expect(ruleCases.filter(({ locale }) => locale === 'tr')).toHaveLength(40)
  for (const item of ruleCases) {
    expect(new Set(item.examples.map(([, expected]) => expected))).toEqual(new Set([true, false]))
    expect(scoreRuleExpression(item.expression, item), item.id).toBe(true)
  }
})

test('scores behavior at equality and null boundaries independently of expression spelling', () => {
  const age = ruleCases.find(({ id }) => id === 'adult-en') ?? expect.unreachable()
  expect(scoreRuleExpression('18 <= age', age)).toBe(true)
  expect(scoreRuleExpression('age > 18', age)).toBe(false)
  expect(scoreRuleExpression('not (age < 18)', age)).toBe(false)
  expect(scoreRuleExpression('not (age <', age)).toBe(false)
})

import { expect, test } from 'vitest'
import { printVisualRuleGroup, readVisualRuleGroup } from './visual-rule.js'
import type { VisualRule, VisualRuleGroup } from './visual-rule.js'

test('round-trips 500 groups of typed visual conditions without changing their order', () => {
  const cases: VisualRule[] = [
    { field: 'priority', operator: '>=', value: -2.5 },
    { field: 'contact', operator: '==', value: 'Ada "quoted"' },
    { field: 'confirmed', operator: '!=', value: true },
    { field: 'contact_methods', operator: 'in', value: 'email' },
    { field: 'contact_methods', operator: 'not in', value: 'phone' },
    { field: 'contact', operator: 'isFilled' },
    { field: 'contact', operator: 'isEmpty' },
  ]
  let seed = 97
  function next(): VisualRule {
    seed = (Math.imul(seed, 1_664_525) + 1_013_904_223) >>> 0
    return cases[seed % cases.length]!
  }
  for (let index = 0; index < 500; index++) {
    const group: VisualRuleGroup = {
      operator: index % 2 === 0 ? 'and' : 'or',
      rules: [next(), next(), ...Array.from({ length: index % 4 }, next)],
    }
    expect(readVisualRuleGroup(printVisualRuleGroup(group))).toEqual(group)
  }
})

test('keeps mixed, right-associated, and incompatible logic available in expression mode', () => {
  for (const source of [
    'isFilled(contact) or (confirmed == true and priority > 1)',
    'isFilled(contact) and (confirmed == true and priority > 1)',
    'priority > 1 or contact == name',
    'priority > 1 and not isFilled(contact)',
    'isFilled(contact)',
  ]) expect(readVisualRuleGroup(source)).toBeUndefined()
  expect(printVisualRuleGroup({
    operator: 'or',
    rules: [{ field: 'priority', operator: '>=', value: 4 }, { field: 'contact', operator: 'isFilled' }],
  })).toBe('priority >= 4 or isFilled(contact)')
})

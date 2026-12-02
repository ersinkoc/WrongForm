import { expect, test } from 'vitest'
import { printVisualRuleTree, readVisualRuleTree } from './visual-rule.js'
import type { VisualRule, VisualRuleTree } from './visual-rule.js'

test('round-trips 500 ordered visual trees with negation and nested groups', () => {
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
  function next(): VisualRuleTree {
    seed = (Math.imul(seed, 1_664_525) + 1_013_904_223) >>> 0
    const rule = cases[seed % cases.length]!
    return seed % 4 === 1 ? { ...rule, negated: true } : rule
  }
  for (let index = 0; index < 500; index++) {
    const operator = index % 2 === 0 ? 'and' : 'or'
    const subtree: VisualRuleTree = { operator: index % 4 === 1 ? 'or' : 'and', rules: [next(), next()],
      ...(index % 7 === 0 && { negated: true as const }) }
    const term = next()
    const tree: VisualRuleTree = {
      operator, rules: index % 3 === 0 ? [subtree, term, next()] : [term, subtree],
      ...(index % 11 === 0 && { negated: true as const }),
    }
    expect(readVisualRuleTree(printVisualRuleTree(tree))).toEqual(tree)
  }
  const exact = '(priority >= 4 and isFilled(contact)) and not confirmed == false'
  const tree = readVisualRuleTree(exact) ?? expect.unreachable()
  expect(printVisualRuleTree(tree)).toBe(exact)
})

test('loads implicit mixed precedence and keeps unsupported expressions in expression mode', () => {
  const tree = readVisualRuleTree('priority >= 4 or isFilled(contact) and confirmed == true') ?? expect.unreachable()
  expect(printVisualRuleTree(tree)).toBe('priority >= 4 or (isFilled(contact) and confirmed == true)')
  for (const source of [
    'isFilled(contact) or (confirmed == true and (priority > 1 or priority < -1))',
    'priority > 1 or contact == name',
    'priority > 1 and not not isFilled(contact)',
    'true and isFilled(contact)',
  ]) expect(readVisualRuleTree(source)).toBeUndefined()
})

import { evaluateExpression, parseExpression, standardFunctions } from '@wrongform/engine'
import type { ruleCases } from './datasets/rules/cases.ts'

const functions = new Map(standardFunctions.map(definition => [definition.name, definition]))
type RuleCase = typeof ruleCases[number]

export function scoreRuleExpression(expression: string, { examples, locale }: Pick<RuleCase, 'examples' | 'locale'>) {
  const parsed = parseExpression(expression)
  if (!parsed.success) return false
  return examples.every(([values, expected]) => {
    const result = evaluateExpression(parsed.data, { values, context: {}, locale, functions })
    return result.diagnostics.length === 0 && result.value === expected
  })
}

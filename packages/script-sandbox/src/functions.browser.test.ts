import { evaluateExpression, parseExpression } from '@wrongform/engine'
import { expect, test } from 'vitest'
import { createTenantExpressionFunctions, createTenantScriptEvaluator } from './index.js'

test('evaluates a tenant function with the same argument array in Chromium', async () => {
  const evaluate = await createTenantScriptEvaluator()
  const functions = createTenantExpressionFunctions([
    { name: 'price', source: 'export default ([amount, places], ctx) => [ctx.round(amount, places), ctx.locale]' },
  ], evaluate)
  const parsed = parseExpression('tenant.price(9.987, 2)')
  if (!parsed.success) throw new Error('Invalid test expression')
  expect(evaluateExpression(parsed.data, { values: {}, context: {}, locale: 'tr', functions }))
    .toEqual({ value: [9.99, 'tr'], diagnostics: [] })
})

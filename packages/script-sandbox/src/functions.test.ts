import { evaluateExpression, EvaluationBudget, parseExpression } from '@wrongform/engine'
import { expect, test, vi } from 'vitest'
import { createTenantExpressionFunctions, createTenantScriptEvaluator } from './index.js'

function expression(source: string) {
  const parsed = parseExpression(source)
  if (!parsed.success) throw new Error('Invalid test expression')
  return parsed.data
}

test('passes the entire argument list and locale to a namespaced tenant function', async () => {
  const evaluate = await createTenantScriptEvaluator()
  const functions = createTenantExpressionFunctions([
    { name: 'price', source: 'export default ([amount, places], ctx) => [ctx.round(amount, places), ctx.locale]' },
  ], evaluate)
  const result = evaluateExpression(expression('tenant.price(9.987, 2)'), { values: {}, context: {}, locale: 'tr', functions })
  expect(result).toEqual({ value: [9.99, 'tr'], diagnostics: [] })
})

test('reports only an opaque diagnostic and skips script work after budget exhaustion', async () => {
  const evaluate = vi.fn(await createTenantScriptEvaluator())
  const functions = createTenantExpressionFunctions([
    { name: 'broken', source: 'export default () => { throw new Error("private script error") }' },
  ], evaluate)
  const call = expression('tenant.broken()')
  const options = { values: {}, context: {}, locale: 'en', functions }
  expect(evaluateExpression(call, { ...options, budget: new EvaluationBudget(1_000) })).toMatchObject({
    value: null, diagnostics: [{ code: 'engine.budget_exceeded' }],
  })
  expect(evaluate).not.toHaveBeenCalled()
  expect(evaluateExpression(call, options)).toMatchObject({
    value: null, diagnostics: [{ code: 'expr.tenant_script_failure', function: 'tenant.broken' }],
  })
})

test('rejects duplicate declarations and invalid tenant identifiers', async () => {
  const evaluate = await createTenantScriptEvaluator()
  const script = { name: 'total', source: 'export default () => 1' }
  expect(() => createTenantExpressionFunctions([script, script], evaluate)).toThrow('Duplicate organization expression function')
  expect(() => createTenantExpressionFunctions([{ ...script, name: 'x.y' }], evaluate)).toThrow()
})

test('requires a boolean result for organization workflow conditions', async () => {
  const evaluate = await createTenantScriptEvaluator()
  const functions = createTenantExpressionFunctions([
    { name: 'allowed', source: 'export default ([number]) => number === 1' },
    { name: 'malformed', source: 'export default () => "true"' },
  ], evaluate, 'condition')
  const context = { values: {}, context: {}, locale: 'en', functions }
  expect(evaluateExpression(expression('tenant.allowed(2)'), context)).toEqual({ value: false, diagnostics: [] })
  expect(evaluateExpression(expression('tenant.malformed()'), context)).toMatchObject({
    value: null, diagnostics: [{ code: 'expr.tenant_script_failure', function: 'tenant.malformed' }],
  })
})

test('lets evaluation budgets stop guest work before its wall-clock deadline', async () => {
  const evaluate = await createTenantScriptEvaluator()
  const spend = vi.fn(() => false)
  const result = evaluate({ source: 'export default () => { while (true) {} }', inputJson: '[]', locale: 'en' }, spend)
  expect(result).toEqual({ ok: false, code: 'timeout' })
  expect(spend).toHaveBeenCalledWith(100)
})

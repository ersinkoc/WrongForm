import { expect, test } from 'vitest'
import { createTenantScriptEvaluator, createTenantValidators } from './index.js'

const context = { locale: 'tr', now: '2026-12-08T00:00:00Z', path: ['code'], expressionProps: {} }

test('validates a value and JSON parameters with a synchronous tenant script', async () => {
  const scripts = [{ name: 'prefix', source: 'export default ({ value, params }, ctx) => ctx.locale === "tr" && value.startsWith(params.prefix)' }]
  const validators = createTenantValidators(scripts, await createTenantScriptEvaluator())
  const validator = validators.get('tenant/prefix') ?? expect.unreachable('Expected a namespaced validator')
  expect(validator.validate('TR-42', { prefix: 'TR-' }, context)).toBeNull()
  expect(validator.validate('EE-42', { prefix: 'TR-' }, context)).toEqual({ code: 'tenant.validator_invalid', message: 'tenant.validator_invalid' })
  expect(validator.paramsSchema.safeParse({ prefix: 'TR-', range: [1, 3] }).success).toBe(true)
  expect(validator.paramsSchema.safeParse(['TR-']).success).toBe(false)
})

test('returns fixed diagnostics for invalid output or guest failure', async () => {
  const value = 'private fixture value'
  const evaluate = await createTenantScriptEvaluator()
  const validators = createTenantValidators([
    { name: 'non_boolean', source: 'export default ({ value }) => value' },
    { name: 'throwing', source: 'export default ({ value }) => { throw new Error(value) }' },
  ], evaluate)
  for (const validator of validators.values()) {
    expect(validator.validate(value, {}, context)).toEqual({ code: 'tenant.validator_unavailable', message: 'tenant.validator_unavailable' })
  }
  const script = { name: 'duplicate', source: 'export default () => true' }
  expect(() => createTenantValidators([script, script], evaluate)).toThrow('Duplicate organization validator')
  expect(() => createTenantValidators([{ ...script, name: 'other/validator' }], evaluate)).toThrow()
})

import { expect, test } from 'vitest'
import { createTenantScriptEvaluator, createTenantValidators } from './index.js'

test('evaluates a tenant field validator with the same JSON input in Chromium', async () => {
  const evaluate = await createTenantScriptEvaluator()
  const validators = createTenantValidators([{ name: 'prefix',
    source: 'export default ({ value, params }, ctx) => ctx.locale === "tr" && value.startsWith(params.prefix)' }], evaluate)
  const validator = validators.get('tenant/prefix') ?? expect.unreachable('Expected a namespaced validator')
  const context = { locale: 'tr', now: '2026-12-08T00:00:00Z', path: ['code'], expressionProps: {} }
  expect(validator.validate('TR-42', { prefix: 'TR-' }, context)).toBeNull()
  expect(validator.validate('EE-42', { prefix: 'TR-' }, context)).toEqual({ code: 'tenant.validator_invalid', message: 'tenant.validator_invalid' })
})

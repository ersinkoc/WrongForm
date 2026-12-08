import { expect, test } from 'vitest'
import { arithmeticInput, arithmeticResult } from './fixtures.js'
import { checkTenantScript, createTenantScriptEvaluator, runTenantScript } from './index.js'

test('runs the same deterministic module in Chromium', async () => {
  await expect(runTenantScript(arithmeticInput)).resolves.toEqual(arithmeticResult)
  await expect(runTenantScript({ ...arithmeticInput, source: 'export default () => Date.now()' }))
    .resolves.toEqual({ ok: false, code: 'execution_failed' })
})

test('checks the module entry point without executing its body in Chromium', async () => {
  await expect(checkTenantScript('export default () => { throw new Error("body only") }')).resolves.toEqual({ ok: true })
  await expect(checkTenantScript('export default 42')).resolves.toEqual({ ok: false, code: 'invalid_script' })
})

test('evaluates the same input synchronously from a prepared runtime in Chromium', async () => {
  const evaluate = await createTenantScriptEvaluator()
  expect(evaluate(arithmeticInput)).toEqual(arithmeticResult)
  expect(evaluate({ ...arithmeticInput, inputJson: '{' })).toEqual({ ok: false, code: 'invalid_input' })
})

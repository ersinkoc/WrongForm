import { expect, test } from 'vitest'
import { arithmeticInput, arithmeticResult } from './fixtures.js'
import { runTenantScript } from './index.js'

test('runs the same deterministic module in Chromium', async () => {
  await expect(runTenantScript(arithmeticInput)).resolves.toEqual(arithmeticResult)
  await expect(runTenantScript({ ...arithmeticInput, source: 'export default () => Date.now()' }))
    .resolves.toEqual({ ok: false, code: 'execution_failed' })
})

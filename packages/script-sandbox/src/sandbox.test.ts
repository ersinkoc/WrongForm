import { expect, test } from 'vitest'
import { arithmeticInput, arithmeticResult } from './fixtures.js'
import { runTenantScript } from './index.js'

test('runs a deterministic module on the server', async () => {
  await expect(runTenantScript(arithmeticInput)).resolves.toEqual(arithmeticResult)
})

test('starts every invocation with fresh globals and no host facilities', async () => {
  const script = { ...arithmeticInput, source: `export default function () {
    globalThis.count = (globalThis.count || 0) + 1
    return [count, typeof Date, typeof Math.random, typeof Function, typeof (() => {}).constructor, typeof eval, typeof fetch, typeof process]
  }` }
  const expected = { ok: true, outputJson: '[1,"undefined","undefined","undefined","undefined","undefined","undefined","undefined"]' }
  await expect(runTenantScript(script)).resolves.toEqual(expected)
  await expect(runTenantScript(script)).resolves.toEqual(expected)
  await expect(runTenantScript({ ...script, source: 'import x from "./file.js"; export default () => x' }))
    .resolves.toEqual({ ok: false, code: 'invalid_script' })
})

test('interrupts runaway scripts and reports failures without exposing their values', async () => {
  const start = performance.now()
  await expect(runTenantScript({ ...arithmeticInput, source: 'export default function () { while (true) {} }' }))
    .resolves.toEqual({ ok: false, code: 'timeout' })
  expect(performance.now() - start).toBeLessThan(800)
  await expect(runTenantScript({ ...arithmeticInput, source: 'export default () => Date.now()' }))
    .resolves.toEqual({ ok: false, code: 'execution_failed' })
  await expect(runTenantScript({ ...arithmeticInput, source: 'export default async () => 1' }))
    .resolves.toEqual({ ok: false, code: 'invalid_result' })
  await expect(runTenantScript({ ...arithmeticInput, source: 'export default () => new Uint8Array(32 * 1024 * 1024).length' }))
    .resolves.toEqual({ ok: false, code: 'execution_failed' })
  await expect(runTenantScript(arithmeticInput)).resolves.toEqual(arithmeticResult)
})

test('rejects malformed or oversized JSON at the sandbox boundary', async () => {
  await expect(runTenantScript({ ...arithmeticInput, inputJson: '{' })).resolves.toEqual({ ok: false, code: 'invalid_input' })
  await expect(runTenantScript({ ...arithmeticInput, source: 'é'.repeat(20_000) })).resolves.toEqual({ ok: false, code: 'invalid_input' })
  await expect(runTenantScript({ ...arithmeticInput, source: 'export default () => "x".repeat(70000)' }))
    .resolves.toEqual({ ok: false, code: 'invalid_result' })
})

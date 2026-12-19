import { DEBUG_SYNC, getQuickJS, newQuickJSWASMModule, TestQuickJSWASMModule } from 'quickjs-emscripten'
import { afterEach, beforeAll, expect, test, vi } from 'vitest'
import { arithmeticInput, arithmeticResult } from './fixtures.js'
import { checkTenantScript, createTenantScriptEvaluator, runTenantScript } from './index.js'

let tracked: TestQuickJSWASMModule

vi.mock(import('quickjs-emscripten'), async importOriginal => ({
  ...await importOriginal(),
  getQuickJS: vi.fn(),
}))

beforeAll(async () => {
  const module = await newQuickJSWASMModule(DEBUG_SYNC)
  tracked = new TestQuickJSWASMModule(module)
  const newRuntime = module.newRuntime.bind(module)
  vi.spyOn(module, 'newRuntime').mockImplementation(options => {
    const runtime = newRuntime(options)
    tracked.runtimes.add(runtime)
    const newContext = runtime.newContext.bind(runtime)
    vi.spyOn(runtime, 'newContext').mockImplementation(options => {
      const context = newContext(options)
      tracked.contexts.add(context)
      return context
    })
    return runtime
  })
  vi.mocked(getQuickJS).mockResolvedValue(module)
})

afterEach(() => {
  tracked.disposeAll()
})

function expectReleased(invocations: number) {
  expect(tracked.contexts.size).toBe(invocations)
  expect(tracked.runtimes.size).toBe(invocations)
  for (const context of tracked.contexts) {
    expect(context.alive).toBe(false)
    tracked.contexts.delete(context)
  }
  for (const runtime of tracked.runtimes) {
    expect(runtime.alive).toBe(false)
    tracked.runtimes.delete(runtime)
  }
  tracked.assertNoMemoryAllocated()
}

test('releases the guest after a successful evaluation', async () => {
  await expect(runTenantScript(arithmeticInput)).resolves.toEqual(arithmeticResult)
  expectReleased(1)
})

test('releases the guest when script checking refuses an invalid module', async () => {
  await expect(checkTenantScript('export default ;')).resolves.toEqual({ ok: false, code: 'invalid_script' })
  expectReleased(1)
})

test.each([
  ['export default () => { throw new Error("guest failure") }', 'execution_failed'],
  ['export default async () => 1', 'invalid_result'],
])('releases the guest when evaluation ends with %s', async (source, code) => {
  await expect(runTenantScript({ ...arithmeticInput, source })).resolves.toEqual({ ok: false, code })
  expectReleased(1)
})

test('releases an interrupted guest and can evaluate a new script', async () => {
  const evaluate = await createTenantScriptEvaluator()
  const spend = vi.fn(() => false)
  expect(evaluate({ ...arithmeticInput, source: 'export default () => { while (true) {} }' }, spend))
    .toEqual({ ok: false, code: 'timeout' })
  expect(spend).toHaveBeenCalled()
  expectReleased(1)
  expect(evaluate(arithmeticInput)).toEqual(arithmeticResult)
  expectReleased(1)
})

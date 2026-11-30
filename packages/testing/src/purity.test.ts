import { expect, test, vi } from 'vitest'
import { checkPurity } from './purity.js'

test('detects named nondeterminism and restores the originals and global keys', () => {
  const clock = Date.now
  const random = Math.random
  const key = Symbol('fixture')
  const issues = checkPurity({ value: 1 }, (input: { value: number }) => {
    Reflect.set(globalThis, key, input)
    try { Date.now() } catch { /* The plugin can swallow the clock error. */ }
    try { Math.random() } catch { /* Detection survives the catch. */ }
    return input
  })
  expect(issues).toEqual(expect.arrayContaining(['purity.clock', 'purity.random', 'purity.global_keys']))
  expect(Reflect.has(globalThis, key)).toBe(false)
  expect(Date.now).toBe(clock)
  expect(Math.random).toBe(random)
})

test('checks frozen inputs, asynchronous callbacks and unequal outputs', () => {
  expect(checkPurity({ nested: { value: 1 } }, input => { input.nested.value = 2 })).toContain('purity.threw')
  expect(checkPurity(null, async () => 1)).toContain('purity.async')
  let count = 0
  expect(checkPurity(null, () => ++count)).toContain('purity.result_changed')
  expect(checkPurity({ value: 1 }, input => ({ result: input.value + 1 }))).toEqual([])
})

test('preserves runtime keys created during the initial global descriptor reads', () => {
  const runtimeKey = Symbol('lazy runtime dispatch')
  const getDescriptor = Reflect.getOwnPropertyDescriptor
  const read = vi.spyOn(Reflect, 'getOwnPropertyDescriptor').mockImplementation((target, key) => {
    if (target === globalThis && key === 'FormData') Reflect.set(globalThis, runtimeKey, true)
    return getDescriptor(target, key)
  })
  try {
    expect(checkPurity('sample', value => value)).toEqual([])
    expect(Reflect.has(globalThis, runtimeKey)).toBe(true)
  } finally {
    read.mockRestore()
    Reflect.deleteProperty(globalThis, runtimeKey)
  }
})

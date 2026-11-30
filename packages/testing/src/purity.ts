import { isDeepStrictEqual } from 'node:util'

export type PurityIssue =
  | 'purity.clock' | 'purity.random' | 'purity.network' | 'purity.global_keys'
  | 'purity.threw' | 'purity.async' | 'purity.result_changed'

function freezeInput(value: unknown, visited = new WeakSet<object>()): void {
  if (value === null || typeof value !== 'object' || visited.has(value)) return
  visited.add(value)
  for (const child of Object.values(value)) freezeInput(child, visited)
  Object.freeze(value)
}

function snapshotGlobalKeys(): ReadonlyMap<PropertyKey, PropertyDescriptor | undefined> {
  const descriptors = new Map<PropertyKey, PropertyDescriptor | undefined>()
  let pending = Reflect.ownKeys(globalThis)
  while (pending.length > 0) {
    for (const key of pending) descriptors.set(key, Reflect.getOwnPropertyDescriptor(globalThis, key))
    // Node may initialize a lazy web API and add globals during descriptor lookup.
    pending = Reflect.ownKeys(globalThis).filter(key => !descriptors.has(key))
  }
  return descriptors
}

export function checkPurity<Input>(input: Input, run: (input: Input) => unknown): readonly PurityIssue[] {
  const issues = new Set<PurityIssue>()
  const interruption = new Error('Impure operation')
  function deny(code: PurityIssue): never {
    issues.add(code)
    throw interruption
  }
  const keys = snapshotGlobalKeys()
  const clock = Date.now
  const random = Math.random
  const fetch = globalThis.fetch
  function evaluate(): { readonly value: unknown } | undefined {
    try {
      const copy = structuredClone(input)
      freezeInput(copy)
      const value = run(copy)
      if (typeof value === 'object' && value !== null && 'then' in value && typeof value.then === 'function') {
        issues.add('purity.async')
        void Promise.resolve(value).catch(() => {})
        return
      }
      return { value: structuredClone(value) }
    } catch (error) {
      if (error !== interruption) issues.add('purity.threw')
      return
    }
  }
  function restoreGlobalKeys() {
    for (const key of Reflect.ownKeys(globalThis)) {
      if (keys.has(key)) continue
      issues.add('purity.global_keys')
      Reflect.deleteProperty(globalThis, key)
    }
    for (const [key, descriptor] of keys) {
      if (Reflect.has(globalThis, key) || descriptor === undefined) continue
      issues.add('purity.global_keys')
      Reflect.defineProperty(globalThis, key, descriptor)
    }
  }
  try {
    Date.now = () => deny('purity.clock')
    Math.random = () => deny('purity.random')
    globalThis.fetch = () => deny('purity.network')
    const first = evaluate()
    restoreGlobalKeys()
    const second = evaluate()
    if (first && second && !isDeepStrictEqual(first.value, second.value)) issues.add('purity.result_changed')
  } finally {
    Date.now = clock
    Math.random = random
    globalThis.fetch = fetch
    restoreGlobalKeys()
  }
  return [...issues]
}

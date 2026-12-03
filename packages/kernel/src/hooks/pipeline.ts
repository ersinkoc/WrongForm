import type { HookContext, HookHandler, HookInput, HookInvocation, HookName, HookOptions } from '@wrongform/plugin-sdk'
import { WfError } from '../errors.js'
import type { EnabledPluginIds } from '../registry/registry.js'
import { HOOKS, isHookName } from './catalog.js'

const WARN_AFTER_MS = 200
const TIMEOUT_MS = 2_000

export interface HookLogger {
  warn(fields: Readonly<Record<string, unknown>>, message: string): void
  error(fields: Readonly<Record<string, unknown>>, message: string): void
}

interface HookOwner {
  readonly id: string
  readonly trust: 'core' | 'platform'
}

interface Registration {
  readonly owner: HookOwner
  readonly priority: number
  readonly handler: (input: never, context: HookContext) => unknown
}

export class HookPipeline {
  readonly #handlers = new Map<HookName, readonly Registration[]>()

  constructor(
    private readonly enabledPluginIds: EnabledPluginIds,
    private readonly log: HookLogger,
  ) {}

  on<Name extends HookName>(
    owner: HookOwner,
    name: Name,
    handler: HookHandler<Name>,
    options: HookOptions = {},
  ): void {
    if (!isHookName(name)) throw new WfError('hook.not_found', 'Unknown hook')
    const priority = options.priority ?? 100
    if (!Number.isFinite(priority) || typeof handler !== 'function') {
      throw new WfError('hook.invalid_registration', 'Hook handlers require a callback and a finite priority')
    }
    const registered = [...this.#handlers.get(name) ?? [], { owner, handler, priority }]
    this.#handlers.set(name, registered.sort((left, right) => left.priority - right.priority))
  }

  has(name: HookName): boolean { return this.#handlers.has(name) }

  unregisterPlugin(pluginId: string): void {
    for (const [name, group] of this.#handlers) {
      const remaining = group.filter(registration => registration.owner.id !== pluginId)
      if (remaining.length) this.#handlers.set(name, remaining)
      else this.#handlers.delete(name)
    }
  }

  async run<Name extends HookName>(
    name: Name,
    input: HookInput<Name>,
    invocation: HookInvocation,
    enabledTenantPlugins?: ReadonlySet<string>,
  ): Promise<HookInput<Name>> {
    const registered = this.#handlers.get(name)
    if (!registered?.length) return input

    const enabled = invocation.tenantId === null ? undefined : enabledTenantPlugins ?? await this.enabledPluginIds(invocation.tenantId)
    let current = input
    for (const entry of registered) {
      if (enabled ? !enabled.has(entry.owner.id) : entry.owner.trust !== 'core') continue
      if (!this.#handlers.get(name)?.includes(entry)) continue
      current = await this.#invoke(name, entry, current, invocation)
    }
    return current
  }

  async #invoke<Name extends HookName>(
    name: Name,
    entry: Registration,
    input: HookInput<Name>,
    invocation: HookInvocation,
  ): Promise<HookInput<Name>> {
    const controller = new AbortController()
    const fields = {
      hook: name, pluginId: entry.owner.id, requestId: invocation.requestId ?? null, tenantId: invocation.tenantId,
    }
    const timeout = new WfError('hook.timeout', `Hook ${name} exceeded its time budget`)
    let veto: WfError | undefined
    const context: HookContext = {
      tenantId: invocation.tenantId,
      ...(invocation.requestId === undefined ? {} : { requestId: invocation.requestId }),
      signal: controller.signal,
      veto(code, message) {
        veto = new WfError(code, message)
        throw veto
      },
    }
    const start = performance.now()
    let warned = false
    const warn = () => {
      warned = true
      this.log.warn(fields, 'Hook handler exceeded 200 ms')
    }
    const warningTimer = setTimeout(warn, WARN_AFTER_MS)
    let deadlineTimer: ReturnType<typeof setTimeout> | undefined
    const deadline = new Promise<never>((_resolve, reject) => {
      deadlineTimer = setTimeout(() => {
        reject(timeout)
        controller.abort(timeout)
      }, TIMEOUT_MS)
    })
    try {
      // Only on(name, handler) can add entries to the group selected by run(name).
      const handler = entry.handler as HookHandler<Name>
      const work = Promise.resolve().then(() => handler(structuredClone(input), context))
      const result = await Promise.race([work, deadline])
      if (veto) throw veto
      const patched = result === undefined ? input : applyPatch(name, input, result)
      if (performance.now() - start >= TIMEOUT_MS) throw timeout
      return patched
    } catch (error) {
      if (veto) throw veto
      const failure = error === timeout || performance.now() - start >= TIMEOUT_MS
        ? timeout
        : new WfError('hook.failed', `Hook ${name} failed`, undefined, error)
      if (failure === timeout && !controller.signal.aborted) controller.abort(timeout)
      this.log.error({ ...fields, code: failure.code }, 'Hook handler failed')
      if (HOOKS[name].failMode === 'closed') throw failure
      return input
    } finally {
      clearTimeout(warningTimer)
      clearTimeout(deadlineTimer)
      if (!warned && performance.now() - start > WARN_AFTER_MS) warn()
    }
  }
}

function applyPatch<Name extends HookName>(name: Name, input: HookInput<Name>, result: unknown): HookInput<Name> {
  if (typeof result !== 'object' || result === null || Array.isArray(result)) {
    throw new WfError('hook.invalid_result', 'Hook patches must be objects')
  }
  const values: Record<string, unknown> = {}
  const writes: readonly string[] = HOOKS[name].writes
  for (const field of writes) {
    const property = Object.getOwnPropertyDescriptor(result, field)
    if (!property) continue
    if (!('value' in property)) throw new WfError('hook.invalid_result', 'Hook patches require data properties')
    const value: unknown = property.value
    if (field === 'issues') {
      if (!Array.isArray(value)) throw new WfError('hook.invalid_result', 'Hook issues must be an array')
      const issues: readonly unknown[] = 'issues' in input && Array.isArray(input.issues) ? input.issues : []
      values.issues = [...issues, ...structuredClone(value)]
    } else {
      values[field] = structuredClone(value)
    }
  }
  return { ...input, ...values }
}

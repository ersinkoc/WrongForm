import { AsyncLocalStorage } from 'node:async_hooks'
import { WfError } from '../errors.js'

export type Actor =
  | { readonly kind: 'user' | 'respondent' | 'apiKey' | 'plugin'; readonly id: string }
  | { readonly kind: 'system'; readonly id?: string }

export interface PermissionSet {
  readonly tenant: ReadonlySet<string>
  readonly workspaces: ReadonlyMap<string, ReadonlySet<string>>
}

export interface RequestContext {
  readonly tenantId: string | null
  readonly requestId: string
  readonly actor: Actor | null
  readonly locale: string
  readonly permissions: PermissionSet
  readonly now: Date
  readonly clientIp?: string | null
}

export class RequestContextStore {
  readonly #storage = new AsyncLocalStorage<{ readonly context: RequestContext; readonly root: RequestContext }>()

  current(): RequestContext | undefined {
    return this.#storage.getStore()?.context
  }

  root(): RequestContext | undefined {
    return this.#storage.getStore()?.root
  }

  require(): RequestContext {
    const context = this.current()
    if (!context) throw new WfError('request.no_context', 'No request context is active')
    return context
  }

  run<T>(context: RequestContext, callback: () => T): T {
    const current = this.root()
    const root = current?.requestId === context.requestId && current.now === context.now ? current : context
    return this.#storage.run({ context, root }, callback)
  }
}

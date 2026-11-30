import { WfError } from '../errors.js'

export interface Contribution {
  readonly name: string
}

export type RegisteredContribution<T extends Contribution> = Readonly<T & {
  readonly fullName: string
  readonly pluginId: string
}>

export type EnabledPluginIds = (tenantId: string) => ReadonlySet<string> | Promise<ReadonlySet<string>>

export class Registry<T extends Contribution> {
  readonly #entries = new Map<string, RegisteredContribution<T>>()
  #frozen = false

  constructor(private readonly enabledPluginIds: EnabledPluginIds) {}

  register(pluginId: string, contribution: T): void {
    if (this.#frozen) throw new WfError('plugin.registry_frozen', 'The registry is frozen')
    this.#register(pluginId, contribution)
  }

  /** The host uses this only for setup inside a development reload. */
  registerForReload(pluginId: string, contribution: T): void {
    this.#register(pluginId, contribution)
  }

  #register(pluginId: string, contribution: T): void {
    if (!/^[a-z][a-z0-9-]{1,39}$/.test(pluginId) || !/^[^/\s]+$/.test(contribution.name)) {
      throw new WfError('plugin.invalid_contribution', 'Invalid contribution name')
    }
    const fullName = `${pluginId}/${contribution.name}`
    if (this.#entries.has(fullName)) {
      throw new WfError('plugin.duplicate_contribution', `Contribution already registered: ${fullName}`)
    }
    this.#entries.set(fullName, Object.freeze({ ...contribution, pluginId, fullName }))
  }

  get(fullName: string): RegisteredContribution<T> | undefined {
    return this.#entries.get(fullName)
  }

  list(filter?: { readonly pluginIds?: readonly string[] }): readonly RegisteredContribution<T>[] {
    return filter?.pluginIds ? this.#filter(new Set(filter.pluginIds)) : [...this.#entries.values()]
  }

  byPlugin(pluginId: string): readonly RegisteredContribution<T>[] {
    return this.#filter(new Set([pluginId]))
  }

  async forTenant(tenantId: string): Promise<readonly RegisteredContribution<T>[]> {
    return this.#filter(await this.enabledPluginIds(tenantId))
  }

  freeze(): void {
    this.#frozen = true
  }

  unregisterPlugin(pluginId: string): void {
    for (const [fullName, entry] of this.#entries) {
      if (entry.pluginId === pluginId) this.#entries.delete(fullName)
    }
  }

  #filter(pluginIds: ReadonlySet<string>): RegisteredContribution<T>[] {
    return [...this.#entries.values()].filter(entry => pluginIds.has(entry.pluginId))
  }
}

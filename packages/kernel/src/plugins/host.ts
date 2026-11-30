import { createKernel } from '@oxog/plugin'
import { WfError } from '../errors.js'
import type { RegistryCatalog } from '../registry/catalog.js'
import type { ServiceRegistry } from '../services/registry.js'
import type { PluginConfigSchema } from './config.js'
import { createServerContext } from './context.js'
import type { ServerContextOptions, ServerContextSession } from './context.js'
import type { PluginManifest } from './manifest.js'

export interface PluginRegistration {
  readonly manifest: PluginManifest
  readonly approvedPermissions?: ReadonlySet<string>
  readonly setup?: (context: ServerContextSession['context']) => void | Promise<void>
  readonly loadServer?: () => Promise<{
    readonly setup: NonNullable<PluginRegistration['setup']>
    readonly configSchema?: PluginConfigSchema
  }>
}

export type PluginState = 'registered' | 'prepared' | 'ready' | 'failed' | 'stopped'

export interface PluginStatus {
  readonly state: PluginState
  readonly error?: unknown
}

export interface PluginStartupFailure {
  readonly id: string
  readonly error: unknown
}

export interface PluginStartupPlan {
  readonly installations: readonly PluginRegistration[]
  readonly failures: readonly PluginStartupFailure[]
}

interface PluginRecord extends PluginRegistration {
  readonly dependencies: readonly string[]
  state: PluginState
  error?: unknown
  session?: ServerContextSession
}

function pluginRecord(installation: PluginRegistration): PluginRecord {
  return { ...installation, state: 'registered', dependencies: Object.keys(installation.manifest.dependsOn) }
}

export class PluginHost {
  readonly #records = new Map<string, PluginRecord>()
  readonly #rejections = new Map<string, PluginStartupFailure>()
  #setupOrder: PluginRecord[] = []
  #phase: 'idle' | 'starting' | 'running' | 'reloading' | 'stopping' | 'stopped' = 'idle'

  constructor(
    private readonly registries: RegistryCatalog,
    private readonly services: ServiceRegistry,
    private readonly development = false,
    private readonly contextOptions: Omit<ServerContextOptions, 'reloading' | 'approvedPermissions'> = {},
  ) {}

  status(pluginId: string): PluginStatus | undefined {
    const plugin = this.#records.get(pluginId)
    if (!plugin) {
      const rejection = this.#rejections.get(pluginId)
      return rejection && { state: 'failed', error: rejection.error }
    }
    return plugin.state === 'failed' ? { state: plugin.state, error: plugin.error } : { state: plugin.state }
  }

  async start(installations: readonly PluginRegistration[], failures: readonly PluginStartupFailure[] = []): Promise<void> {
    if (this.#phase !== 'idle') throw new WfError('plugin.host_state', 'Plugin host can only start once')
    this.#phase = 'starting'
    try {
      for (const failure of failures) this.#rejections.set(failure.id, failure)
      for (const installation of installations) {
        const { id } = installation.manifest
        if (this.#records.has(id) || this.#rejections.has(id)) {
          throw new WfError('plugin.duplicate_installation', `Duplicate plugin installation: ${id}`)
        }
        this.#records.set(id, pluginRecord(installation))
      }
      await this.#setupPlugins(this.#records)
      for (const registry of Object.values(this.registries)) registry.freeze()
      await this.#startPlugins(this.#setupOrder)
      this.#phase = 'running'
    } catch (error) {
      const cleanupErrors = await this.#shutdownPlugins()
      this.#phase = 'stopped'
      if (cleanupErrors.length) {
        throw new AggregateError([error, ...cleanupErrors], 'Plugin startup and cleanup failed', { cause: error })
      }
      throw error
    }
  }

  async stop(): Promise<void> {
    if (this.#phase === 'idle' || this.#phase === 'stopped') return
    if (this.#phase !== 'running') throw new WfError('plugin.host_state', 'Plugin host is changing state')
    this.#phase = 'stopping'
    const errors = await this.#shutdownPlugins()
    this.#phase = 'stopped'
    if (errors.length) throw new AggregateError(errors, 'Plugin shutdown failed')
  }

  async reload(pluginId: string, prepare: () => Promise<PluginStartupPlan>): Promise<void> {
    if (!this.development) throw new WfError('plugin.reload_disabled', 'Plugin reload requires development mode')
    if (this.#phase !== 'running') throw new WfError('plugin.host_state', 'The plugin host is not ready for reload')
    this.#phase = 'reloading'
    let activated = false
    try {
      const plan = await prepare()
      if (!plan.installations.some(plugin => plugin.manifest.id === pluginId)) {
        const failure = plan.failures.find(plugin => plugin.id === pluginId)
        if (failure) throw failure.error
        throw new WfError('plugin.not_found', `Plugin ${pluginId} is not configured`)
      }

      const affected = this.#affectedPlugins(pluginId, plan.installations)
      const replacements = new Map(plan.installations
        .filter(plugin => affected.has(plugin.manifest.id))
        .map(installation => [installation.manifest.id, pluginRecord(installation)]))
      let startIndex = 0
      await this.#setupPlugins(replacements, async () => {
        const errors = await this.#shutdownPlugins(affected)
        if (errors.length) throw new AggregateError(errors, 'Plugin reload cleanup failed')
        startIndex = this.#setupOrder.length
        for (const id of affected) {
          this.#records.delete(id)
          this.#rejections.delete(id)
        }
        for (const [id, replacement] of replacements) this.#records.set(id, replacement)
        for (const failure of plan.failures) {
          if (affected.has(failure.id)) this.#rejections.set(failure.id, failure)
        }
        activated = true
      })
      await this.#startPlugins(this.#setupOrder.slice(startIndex))
    } catch (error) {
      if (activated) {
        const cleanupErrors = await this.#shutdownPlugins()
        this.#phase = 'stopped'
        if (cleanupErrors.length) {
          throw new AggregateError([error, ...cleanupErrors], 'Plugin reload and shutdown failed', { cause: error })
        }
      }
      throw error
    } finally {
      if (this.#phase === 'reloading') this.#phase = 'running'
    }
  }

  #affectedPlugins(pluginId: string, installations: readonly PluginRegistration[]): ReadonlySet<string> {
    const consumers = new Map<string, Set<string>>()
    for (const { manifest } of [...this.#records.values(), ...installations]) {
      for (const dependency of Object.keys(manifest.dependsOn)) {
        const registered = consumers.get(dependency) ?? new Set<string>()
        registered.add(manifest.id)
        consumers.set(dependency, registered)
      }
    }
    const affected = new Set([pluginId])
    for (const id of affected) {
      for (const consumer of consumers.get(id) ?? []) affected.add(consumer)
    }
    return affected
  }

  async #setupPlugins(records: ReadonlyMap<string, PluginRecord>, beforeReload?: () => Promise<void>): Promise<void> {
    let coreFailure: WfError | undefined
    let activation: Promise<void> | undefined
    const kernel = createKernel({
      errorStrategy: 'isolate',
      onError: (_error, pluginId) => {
        const plugin = records.get(pluginId)
        if (plugin?.manifest.trust === 'core') coreFailure = this.#coreFailure(plugin)
      },
    })
    for (const plugin of records.values()) {
      kernel.use({
        name: plugin.manifest.id,
        version: plugin.manifest.version,
        dependencies: plugin.dependencies.filter(id => records.has(id)),
        install() {},
        onInit: async () => {
          if (coreFailure) return
          if (beforeReload) {
            // The graph has been resolved before the first initializer runs.
            activation ??= beforeReload()
            await activation
          }
          try {
            const missing = plugin.dependencies.find(id => {
              const provider = this.#records.get(id)
              return provider?.state !== 'prepared' && provider?.state !== 'ready'
            })
            if (missing) throw this.#dependencyFailure(plugin, missing)
            const server = await plugin.loadServer?.()
            this.contextOptions.configurations?.register(plugin.manifest, server?.configSchema)
            const session = createServerContext(plugin.manifest, this.registries, this.services, {
              reloading: beforeReload !== undefined,
              ...this.contextOptions,
              ...(plugin.approvedPermissions ? { approvedPermissions: plugin.approvedPermissions } : {}),
            })
            plugin.session = session
            await (server?.setup ?? plugin.setup)?.(session.context)
            session.seal()
            plugin.state = 'prepared'
            this.#setupOrder.push(plugin)
          } catch (error) {
            await this.#fail(plugin, error)
            throw error
          }
        },
      })
    }
    await kernel.init()
    await activation
    if (coreFailure) throw coreFailure
  }

  async #startPlugins(plugins: readonly PluginRecord[]): Promise<void> {
    for (const plugin of plugins) {
      if (!plugin.session) continue
      try {
        for (const handler of plugin.session.startHandlers) await handler()
        plugin.state = 'ready'
      } catch (error) {
        const failures = new Map<PluginRecord, unknown>([[plugin, error]])
        const failedIds = new Set([plugin.manifest.id])
        for (const dependent of plugins) {
          if (dependent.state !== 'prepared' || dependent === plugin) continue
          const failedDependency = dependent.dependencies.find(id => failedIds.has(id))
          if (!failedDependency) continue
          failures.set(dependent, this.#dependencyFailure(dependent, failedDependency))
          failedIds.add(dependent.manifest.id)
        }
        const core = [...failures.keys()].find(failed => failed.manifest.trust === 'core')
        if (core) {
          for (const [failed, cause] of failures) {
            failed.state = 'failed'
            failed.error = cause
          }
          throw this.#coreFailure(core)
        }
        for (const [failed, cause] of [...failures].reverse()) {
          await this.#fail(failed, cause)
        }
      }
    }
  }

  #dependencyFailure(plugin: PluginRecord, dependency: string): WfError {
    return new WfError('plugin.dependency_unavailable', `Plugin ${plugin.manifest.id} requires ${dependency}`)
  }

  #coreFailure(plugin: PluginRecord): WfError {
    return new WfError('plugin.core_failed', `Core plugin ${plugin.manifest.id} failed`, undefined, plugin.error)
  }

  async #fail(plugin: PluginRecord, error: unknown): Promise<void> {
    const cleanupErrors = await this.#close(plugin)
    plugin.state = 'failed'
    plugin.error = cleanupErrors.length
      ? new AggregateError([error, ...cleanupErrors], `Plugin ${plugin.manifest.id} setup or startup failed`)
      : error
  }

  async #shutdownPlugins(selected?: ReadonlySet<string>): Promise<unknown[]> {
    const errors: unknown[] = []
    for (const plugin of [...this.#setupOrder].reverse()) {
      if (!plugin.session || (selected && !selected.has(plugin.manifest.id))) continue
      errors.push(...await this.#close(plugin))
      if (plugin.state !== 'failed') plugin.state = 'stopped'
    }
    this.#setupOrder = this.#setupOrder.filter(plugin => plugin.session !== undefined)
    return errors
  }

  async #close(plugin: PluginRecord): Promise<unknown[]> {
    const session = plugin.session
    if (!session) return []
    session.seal()
    const errors: unknown[] = []
    for (const handler of [...session.stopHandlers].reverse()) {
      try {
        await handler()
      } catch (error) {
        errors.push(error)
      }
    }
    session.revoke()
    this.contextOptions.hooks?.unregisterPlugin(plugin.manifest.id)
    this.services.unregisterPlugin(plugin.manifest.id)
    for (const registry of Object.values(this.registries)) registry.unregisterPlugin(plugin.manifest.id)
    delete plugin.session
    return errors
  }
}

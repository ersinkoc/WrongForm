import { createKernel } from '@oxog/plugin'
import { WfError } from '../errors.js'
import type { RegistryCatalog } from '../registry/catalog.js'
import type { ServiceRegistry } from '../services/registry.js'
import { createServerContext } from './context.js'
import type { ServerContextSession } from './context.js'
import type { PluginManifest } from './manifest.js'

export interface PluginRegistration {
  readonly manifest: PluginManifest
  readonly setup?: (context: ServerContextSession['context']) => void | Promise<void>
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

interface PluginRecord extends PluginRegistration {
  readonly dependencies: readonly string[]
  state: PluginState
  error?: unknown
  session?: ServerContextSession
}

export class PluginHost {
  readonly #records = new Map<string, PluginRecord>()
  readonly #rejections = new Map<string, PluginStartupFailure>()
  readonly #setupOrder: PluginRecord[] = []
  #phase: 'idle' | 'starting' | 'running' | 'stopping' | 'stopped' = 'idle'

  constructor(
    private readonly registries: RegistryCatalog,
    private readonly services: ServiceRegistry,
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
        const { id, dependsOn } = installation.manifest
        if (this.#records.has(id) || this.#rejections.has(id)) {
          throw new WfError('plugin.duplicate_installation', `Duplicate plugin installation: ${id}`)
        }
        this.#records.set(id, { ...installation, state: 'registered', dependencies: Object.keys(dependsOn) })
      }
      await this.#setupPlugins()
      for (const registry of Object.values(this.registries)) registry.freeze()
      await this.#startPlugins()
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

  async #setupPlugins(): Promise<void> {
    let coreFailure: WfError | undefined
    const kernel = createKernel({
      errorStrategy: 'isolate',
      onError: (_error, pluginId) => {
        const plugin = this.#records.get(pluginId)
        if (plugin?.manifest.trust === 'core') coreFailure = this.#coreFailure(plugin)
      },
    })
    for (const plugin of this.#records.values()) {
      kernel.use({
        name: plugin.manifest.id,
        version: plugin.manifest.version,
        dependencies: plugin.dependencies.filter(id => this.#records.has(id)),
        install() {},
        onInit: async () => {
          if (coreFailure) return
          try {
            const missing = plugin.dependencies.find(id => this.#records.get(id)?.state !== 'prepared')
            if (missing) throw this.#dependencyFailure(plugin, missing)
            const session = createServerContext(plugin.manifest, this.registries, this.services)
            plugin.session = session
            await plugin.setup?.(session.context)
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
    if (coreFailure) throw coreFailure
  }

  async #startPlugins(): Promise<void> {
    for (const plugin of this.#setupOrder) {
      if (!plugin.session) continue
      try {
        for (const handler of plugin.session.startHandlers) await handler()
        plugin.state = 'ready'
      } catch (error) {
        const failures = new Map<PluginRecord, unknown>([[plugin, error]])
        const failedIds = new Set([plugin.manifest.id])
        for (const dependent of this.#setupOrder) {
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

  async #shutdownPlugins(): Promise<unknown[]> {
    const errors: unknown[] = []
    for (const plugin of [...this.#setupOrder].reverse()) {
      if (!plugin.session) continue
      errors.push(...await this.#close(plugin))
      if (plugin.state !== 'failed') plugin.state = 'stopped'
    }
    this.#setupOrder.length = 0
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
    this.services.unregisterPlugin(plugin.manifest.id)
    for (const registry of Object.values(this.registries)) registry.unregisterPlugin(plugin.manifest.id)
    delete plugin.session
    return errors
  }
}

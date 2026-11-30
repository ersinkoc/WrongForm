import metadata from '../package.json' with { type: 'json' }
import { RequestContextStore } from './context/request-context.js'
import { PluginHost } from './plugins/host.js'
import { discoverPlugins, preparePluginStartup } from './plugins/loader.js'
import type { PluginDiscoveryOptions } from './plugins/loader.js'
import { createRegistryCatalog } from './registry/catalog.js'
import type { RegistryCatalog } from './registry/catalog.js'
import type { EnabledPluginIds } from './registry/registry.js'
import { ServiceRegistry } from './services/registry.js'

export * from './ids.js'
export * from './errors.js'
export * from './registry/registry.js'
export * from './registry/catalog.js'
export * from './context/request-context.js'
export * from './services/registry.js'
export * from './plugins/manifest.js'
export * from './plugins/permissions.js'
export * from './plugins/context.js'
export * from './plugins/host.js'
export * from './plugins/loader.js'

export interface WrongformKernelOptions extends PluginDiscoveryOptions {
  readonly enabledPluginIds: EnabledPluginIds
}

export interface WrongformKernel {
  readonly plugins: PluginHost
  readonly registries: RegistryCatalog
  readonly requests: RequestContextStore
  readonly services: ServiceRegistry
  stop(): Promise<void>
}

export async function createWrongformKernel(options: WrongformKernelOptions): Promise<WrongformKernel> {
  const discoveries = await discoverPlugins(options)
  const { installations, failures } = preparePluginStartup(discoveries, metadata.version)
  const registries = createRegistryCatalog(options.enabledPluginIds)
  const requests = new RequestContextStore()
  const services = new ServiceRegistry()
  const plugins = new PluginHost(registries, services)
  await plugins.start(installations, failures)
  return { plugins, registries, requests, services, stop: () => plugins.stop() }
}

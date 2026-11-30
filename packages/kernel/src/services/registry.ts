import { WfError } from '../errors.js'

interface Service {
  readonly pluginId: string
  readonly implementation: unknown
}

export class ServiceRegistry {
  readonly #services = new Map<string, Service>()

  provide(pluginId: string, name: string, implementation: unknown): void {
    if (this.#services.has(name)) {
      throw new WfError('plugin.duplicate_service', `Service already registered: ${name}`)
    }
    this.#services.set(name, { pluginId, implementation })
  }

  use(name: string): unknown {
    const service = this.#services.get(name)
    if (!service) throw new WfError('plugin.service_not_found', `Service not found: ${name}`)
    return service.implementation
  }

  unregisterPlugin(pluginId: string): void {
    for (const [name, service] of this.#services) {
      if (service.pluginId === pluginId) this.#services.delete(name)
    }
  }
}

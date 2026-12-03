import type { PluginWebhookSender } from '@wrongform/plugin-sdk'
import { WfError } from '../errors.js'

interface Service {
  readonly pluginId: string
  readonly implementation: unknown
}

export class ServiceRegistry {
  readonly #services = new Map<string, Service>()
  #webhookSender: PluginWebhookSender | undefined

  registerWebhookSender(sender: PluginWebhookSender): void {
    if (this.#webhookSender) throw new WfError('plugin.duplicate_service', 'Webhook sender is already registered')
    this.#webhookSender = sender
  }

  get webhookSender(): PluginWebhookSender | undefined {
    return this.#webhookSender
  }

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
    if (pluginId === 'webhooks') this.#webhookSender = undefined
    for (const [name, service] of this.#services) {
      if (service.pluginId === pluginId) this.#services.delete(name)
    }
  }
}

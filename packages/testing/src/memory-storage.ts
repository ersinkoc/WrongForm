import { parsePluginKvEntry, validatePluginKvKey } from '@wrongform/kernel'
import type { PluginConfigurationStorage, PluginKvStorage } from '@wrongform/kernel'
import type { EventData } from '@wrongform/plugin-sdk'

export function memoryConfigurations(): PluginConfigurationStorage {
  const configs = new Map<string, unknown>()
  return {
    async read(pluginId, tenantId) { return configs.get(JSON.stringify([pluginId, tenantId])) ?? {} },
    async write(pluginId, tenantId, config) { configs.set(JSON.stringify([pluginId, tenantId]), structuredClone(config)) },
  }
}

export function memoryKv(now: () => Date): PluginKvStorage {
  const values = new Map<string, { value: EventData; expiresAt: number }>()
  function storageKey(pluginId: string, tenantId: string, key: string): string {
    validatePluginKvKey(key)
    return JSON.stringify([pluginId, tenantId, key])
  }
  return {
    async get(pluginId, tenantId, key) {
      const id = storageKey(pluginId, tenantId, key)
      const entry = values.get(id)
      if (entry === undefined) return null
      if (entry.expiresAt <= now().getTime()) {
        values.delete(id)
        return null
      }
      return structuredClone(entry.value)
    },
    async set(pluginId, tenantId, key, input, ttlSeconds) {
      const id = storageKey(pluginId, tenantId, key)
      const entry = parsePluginKvEntry(input, ttlSeconds)
      const expiresAt = entry.ttlSeconds === undefined ? Infinity : now().getTime() + entry.ttlSeconds * 1000
      values.set(id, { value: structuredClone(entry.value), expiresAt })
    },
    async delete(pluginId, tenantId, key) { values.delete(storageKey(pluginId, tenantId, key)) },
  }
}

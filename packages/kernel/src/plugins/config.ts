import { createCache } from '@oxog/cachekeeper'
import { v } from '@oxog/vld'
import type { EventData } from '@wrongform/plugin-sdk'
import type { DatabasePools } from '../db/pools.js'
import { WfError } from '../errors.js'
import type { PluginManifest } from './manifest.js'

const objectInput = v.record<string, EventData>(v.string(), v.json<EventData>())
type ConfigInput = v.infer<typeof objectInput>
export type PluginConfigSchema = v.Schema<unknown, unknown, unknown>

export const runtimeConfigSchema = v.custom<PluginConfigSchema>(input =>
  typeof input === 'object' && input !== null && 'safeParse' in input && typeof input.safeParse === 'function',
)

interface RegisteredConfiguration {
  readonly schema: PluginConfigSchema
  readonly scope: 'platform' | 'tenant' | 'both'
  readonly platformInput: ConfigInput
  readonly platformValue: unknown
}

export interface PluginConfigurationStorage {
  read(pluginId: string, tenantId: string): Promise<unknown>
  write(pluginId: string, tenantId: string, config: ConfigInput): Promise<void>
}

function postgresStorage(db: DatabasePools): PluginConfigurationStorage {
  return {
    read(pluginId, tenantId) {
      return db.withTenant(tenantId, async tx => {
        const [row] = await tx.query('SELECT config FROM core.tenant_plugins WHERE tenant_id = $1 AND plugin_id = $2', [tenantId, pluginId])
        return row ? row.config : {}
      })
    },
    write(pluginId, tenantId, config) {
      return db.withTenant(tenantId, async tx => {
        await tx.query(`
          INSERT INTO core.tenant_plugins (tenant_id, plugin_id, config)
          VALUES ($1, $2, $3::jsonb)
          ON CONFLICT (tenant_id, plugin_id) DO UPDATE
          SET config = EXCLUDED.config, updated_at = now()
        `, [tenantId, pluginId, config])
      })
    },
  }
}

function readInput(input: unknown): ConfigInput {
  const result = objectInput.safeParse(input)
  if (!result.success) throw new WfError('validation.plugin_config', 'Plugin configuration must be a JSON object')
  return structuredClone(result.data)
}

function validate(schema: PluginConfigSchema, input: ConfigInput): unknown {
  const result = schema.safeParse(structuredClone(input))
  if (!result.success) throw new WfError('validation.plugin_config', 'Plugin configuration does not match its schema')
  return result.data
}

export class PluginConfigurations {
  readonly #registered = new Map<string, RegisteredConfiguration>()
  readonly #cache = createCache<{ value: unknown }>({ strategy: 'lru', maxSize: 2048, ttl: 30_000, checkInterval: 0 })
  readonly #pending = new Map<string, Promise<unknown>>()
  readonly #storage: PluginConfigurationStorage | undefined

  constructor(
    private readonly platformInputs: Readonly<Record<string, unknown>> = {},
    storage?: DatabasePools | PluginConfigurationStorage,
  ) {
    this.#storage = storage && ('withTenant' in storage ? postgresStorage(storage) : storage)
  }

  register(manifest: PluginManifest, schema?: PluginConfigSchema): void {
    const { id, configScope: scope, config } = manifest
    if (scope === undefined && schema === undefined) return
    if (scope === undefined || config === undefined || schema === undefined) {
      throw new WfError('plugin.invalid_config_schema', 'Plugin configuration requires its manifest scope and runtime schema')
    }
    const platformInput = scope === 'tenant' || !Object.hasOwn(this.platformInputs, id) ? {} : readInput(this.platformInputs[id])
    const platformValue = scope === 'tenant' ? undefined : validate(schema, platformInput)
    this.unregisterPlugin(id)
    this.#registered.set(id, { schema, scope, platformInput, platformValue })
  }

  platform(pluginId: string): unknown {
    const definition = this.#registered.get(pluginId)
    if (!definition || definition.scope === 'tenant') {
      throw new WfError('plugin.permission_denied', 'Plugin platform configuration is unavailable')
    }
    return structuredClone(definition.platformValue)
  }

  async forTenant(pluginId: string, tenantId: string): Promise<unknown> {
    const definition = this.#tenantDefinition(pluginId)
    const key = `${pluginId}:${tenantId}`
    const cached = this.#cache.get(key)
    if (cached !== undefined) return structuredClone(cached.value)
    const pending = this.#pending.get(key)
    if (pending) return structuredClone(await pending)

    const read = this.#tenantStorage().read(pluginId, tenantId).then(input => {
      const value = this.#validateTenant(definition, readInput(input))
      if (this.#pending.get(key) === read) this.#cache.set(key, { value }, { tags: [pluginId] })
      return value
    })
    this.#pending.set(key, read)
    try {
      return structuredClone(await read)
    } finally {
      if (this.#pending.get(key) === read) this.#pending.delete(key)
    }
  }

  validateTenantInput(pluginId: string, input: unknown): ConfigInput {
    const raw = readInput(input)
    this.#validateTenant(this.#tenantDefinition(pluginId), raw)
    return raw
  }

  async putTenant(pluginId: string, tenantId: string, input: unknown): Promise<void> {
    const raw = this.validateTenantInput(pluginId, input)
    await this.#tenantStorage().write(pluginId, tenantId, raw)
    this.invalidateTenant(pluginId, tenantId)
  }

  invalidateTenant(pluginId: string, tenantId: string): void {
    const key = `${pluginId}:${tenantId}`
    this.#pending.delete(key)
    this.#cache.delete(key)
  }

  unregisterPlugin(pluginId: string): void {
    this.#registered.delete(pluginId)
    this.#cache.invalidateByTag(pluginId)
    for (const key of this.#pending.keys()) if (key.startsWith(`${pluginId}:`)) this.#pending.delete(key)
  }

  #validateTenant(definition: RegisteredConfiguration, input: ConfigInput): unknown {
    return validate(definition.schema, { ...definition.platformInput, ...input })
  }

  #tenantDefinition(pluginId: string): RegisteredConfiguration {
    const definition = this.#registered.get(pluginId)
    if (!definition || definition.scope === 'platform') {
      throw new WfError('plugin.permission_denied', 'Plugin tenant configuration is unavailable')
    }
    return definition
  }

  #tenantStorage(): PluginConfigurationStorage {
    if (!this.#storage) throw new WfError('plugin.configuration_unavailable', 'Tenant configuration requires a database connection')
    return this.#storage
  }
}

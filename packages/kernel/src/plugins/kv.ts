import { v } from '@oxog/vld'
import type { EventData } from '@wrongform/plugin-sdk'
import type { DatabasePools } from '../db/pools.js'
import { WfError } from '../errors.js'
import { pluginDatabaseNames } from './database-names.js'

const keySchema = v.string().min(1).max(256).refine(key => !key.includes('\0'), 'Expected a valid KV key.')
const valueSchema = v.json<EventData>()
const ttlSchema = v.number().int().min(1).max(2_147_483_647).optional()

function storage(pluginId: string, key: string): string {
  const { schema } = pluginDatabaseNames(pluginId)
  validatePluginKvKey(key)
  return `"${schema}".kv`
}

export function validatePluginKvKey(key: string): void {
  if (!keySchema.safeParse(key).success) throw new WfError('validation.plugin_kv', 'Invalid KV key')
}

export function parsePluginKvEntry(value: unknown, ttlSeconds?: number): { value: EventData; ttlSeconds: number | undefined } {
  const input = valueSchema.safeParse(value)
  const ttl = ttlSchema.safeParse(ttlSeconds)
  if (!input.success || !ttl.success) throw new WfError('validation.plugin_kv', 'KV requires a JSON value and valid TTL')
  return { value: input.data, ttlSeconds: ttl.data }
}

export type PluginKvStorage = Pick<PluginKv, 'get' | 'set' | 'setIfAbsent' | 'delete'>

export class PluginKv {
  constructor(private readonly db: DatabasePools) {}

  async get(pluginId: string, tenantId: string, key: string): Promise<EventData | null> {
    const table = storage(pluginId, key)
    return this.db.withTenant(tenantId, async tx => {
      const [row] = await tx.query(`
        SELECT value FROM ${table}
        WHERE tenant_id = $1 AND key = $2 AND (expires_at IS NULL OR expires_at > now())
      `, [tenantId, key])
      return row ? valueSchema.parse(row.value) : null
    })
  }

  async set(pluginId: string, tenantId: string, key: string, value: unknown, ttlSeconds?: number): Promise<void> {
    await this.write(pluginId, tenantId, key, value, ttlSeconds, false)
  }

  setIfAbsent(pluginId: string, tenantId: string, key: string, value: unknown, ttlSeconds?: number): Promise<boolean> {
    return this.write(pluginId, tenantId, key, value, ttlSeconds, true)
  }

  private async write(pluginId: string, tenantId: string, key: string, value: unknown, ttlSeconds: number | undefined, onlyAbsent: boolean): Promise<boolean> {
    const table = storage(pluginId, key)
    const entry = parsePluginKvEntry(value, ttlSeconds)
    return this.db.withTenant(tenantId, async tx => {
      const [written] = await tx.query(`
        INSERT INTO ${table} AS previous (tenant_id, key, value, expires_at)
        VALUES ($1, $2, $3::text::jsonb, now() + $4::integer * interval '1 second')
        ON CONFLICT (tenant_id, key) DO UPDATE
        SET value = EXCLUDED.value, expires_at = EXCLUDED.expires_at
        ${onlyAbsent ? 'WHERE previous.expires_at <= now()' : ''}
        RETURNING key
      `, [tenantId, key, JSON.stringify(entry.value), entry.ttlSeconds ?? null])
      return written !== undefined
    })
  }

  async delete(pluginId: string, tenantId: string, key: string): Promise<void> {
    const table = storage(pluginId, key)
    await this.db.withTenant(tenantId, async tx => {
      await tx.query(`DELETE FROM ${table} WHERE tenant_id = $1 AND key = $2`, [tenantId, key])
    })
  }
}

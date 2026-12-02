import { expect, test, vi } from 'vitest'
import { RequestContextStore } from '../context/request-context.js'
import type { DatabasePools, SqlExecutor } from '../db/pools.js'
import { createRegistryCatalog } from '../registry/catalog.js'
import { ServiceRegistry } from '../services/registry.js'
import { createServerContext } from './context.js'
import { PluginKv } from './kv.js'
import { parsePluginManifest } from './manifest.js'

const pluginId = 'storage-plugin'
const tenantId = 'tnt_00000000000000000000000001'

function fixture(granted = true) {
  const query = vi.fn<SqlExecutor['query']>().mockResolvedValue([])
  const database: DatabasePools = {
    withTenant(tenant, run) {
      expect(tenant).toBe(tenantId)
      return run({ query })
    },
    async withPlatform() { throw new Error('Expected KV tenant scope') },
    async close() {},
  }
  const kv = new PluginKv(database)
  const requests = new RequestContextStore()
  const manifest = parsePluginManifest({
    id: pluginId, version: '1.0.0', engine: '*', trust: 'platform', author: 'WrongForm', license: 'MIT',
    displayName: { en: pluginId }, description: { en: 'Fixture' }, entries: {}, integrity: {},
    permissions: ['storage:own'],
  })
  const session = createServerContext(manifest, createRegistryCatalog(() => new Set()), new ServiceRegistry(), {
    requests, kv, approvedPermissions: new Set(granted ? ['storage:own'] : []),
  })
  return { session, kv, query, requests }
}

test('requires approved tenant scope and routes the SDK to the owning KV table', async () => {
  const { session, query, requests } = fixture()
  const facade = session.context.kv ?? expect.unreachable('Expected a KV facade')
  const request = {
    tenantId, now: new Date(), requestId: 'fixture', actor: { kind: 'system' } as const, locale: 'en',
    permissions: { tenant: new Set<string>(), workspaces: new Map<string, ReadonlySet<string>>() },
  }
  await expect(facade.get('test')).rejects.toMatchObject({ code: 'request.no_context' })
  await expect(requests.run({ ...request, tenantId: null }, () => facade.get('test')))
    .rejects.toMatchObject({ code: 'plugin.permission_denied' })
  await requests.run(request, async () => {
    expect(await facade.get('test')).toBeNull()
    query.mockResolvedValueOnce([{ value: true }])
    expect(await facade.get<boolean>('test')).toBe(true)
    await facade.set('test', 'stored', 60)
    expect(query.mock.lastCall?.[1]).toEqual([tenantId, 'test', '"stored"', 60])
    await facade.set('test', { stored: 2 })
    expect(query.mock.lastCall?.[1]).toEqual([tenantId, 'test', '{"stored":2}', null])
    query.mockResolvedValueOnce([{ key: 'test' }])
    expect(await facade.setIfAbsent('test', true, 600)).toBe(true)
    expect(query.mock.lastCall?.[0]).toContain('WHERE previous.expires_at <= now()')
    expect(query.mock.lastCall?.[1]).toEqual([tenantId, 'test', 'true', 600])
    expect(await facade.setIfAbsent('test', null)).toBe(false)
    await facade.delete('test')
  })
  expect(query.mock.calls.every(([sql]) => sql.includes('"plugin_storage_plugin".kv') && sql.includes('tenant_id'))).toBe(true)
  session.revoke()
  await expect(facade.get('test')).rejects.toMatchObject({ code: 'plugin.permission_denied' })
  expect(() => fixture(false).session.context.kv).toThrow(expect.objectContaining({ code: 'plugin.permission_denied' }))
})

test('rejects invalid addresses, JSON and TTL before running SQL', async () => {
  const { kv, query } = fixture()
  const invalid = expect.objectContaining({ code: 'validation.plugin_kv' })
  await expect(kv.get(pluginId, tenantId, '')).rejects.toThrow(invalid)
  await expect(kv.set(pluginId, tenantId, 'test', new Date())).rejects.toThrow(invalid)
  await expect(kv.set(pluginId, tenantId, 'test', true, -1)).rejects.toThrow(invalid)
  await expect(kv.setIfAbsent(pluginId, tenantId, 'test', true, 0)).rejects.toThrow(invalid)
  await expect(kv.delete('none;invalid', tenantId, 'test')).rejects.toMatchObject({ code: 'db.migration_owner_invalid' })
  expect(query).not.toHaveBeenCalled()
})

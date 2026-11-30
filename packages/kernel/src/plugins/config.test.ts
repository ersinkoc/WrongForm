import { v } from '@oxog/vld'
import { afterEach, expect, test, vi } from 'vitest'
import { RequestContextStore } from '../context/request-context.js'
import type { RequestContext } from '../context/request-context.js'
import type { DatabasePools, SqlExecutor } from '../db/pools.js'
import { createRegistryCatalog } from '../registry/catalog.js'
import { ServiceRegistry } from '../services/registry.js'
import { PluginConfigurations } from './config.js'
import { createServerContext } from './context.js'
import { parsePluginManifest } from './manifest.js'

const owner = 'demo-plugin'
const tenantId = 'tnt_00000000000000000000000001'
const schema = v.strictObject({
  timeout: v.number().int().positive().default(30),
  mode: v.enum(['safe', 'strict']).default('safe'),
  options: v.strictObject({ retries: v.number().int() }).default({ retries: 2 }),
})
const invalid = expect.objectContaining({ code: 'validation.plugin_config' })

function manifest(scope?: 'platform' | 'tenant' | 'both') {
  return parsePluginManifest({
    id: owner, version: '1.0.0', engine: '*', trust: 'platform', author: 'WrongForm', license: 'MIT',
    displayName: { en: 'Demo' }, description: { en: 'Fixture' }, entries: {}, integrity: {},
    ...(scope ? { configScope: scope, config: { type: 'object' } } : {}),
  })
}

function fixture() {
  let saved: unknown = { timeout: 45 }
  const query = vi.fn<SqlExecutor['query']>().mockImplementation(async (sql, parameters) => {
    if (sql.includes('INSERT')) saved = parameters?.[2]
    return [{ config: saved }]
  })
  const db: DatabasePools = {
    withTenant(_id, run) { return run({ query }) },
    async withPlatform() { throw new Error('Expected a tenant transaction') },
    async close() {},
  }
  const configurations = new PluginConfigurations({ [owner]: { mode: 'strict' } }, db)
  const requests = new RequestContextStore()
  const request: RequestContext = {
    tenantId, requestId: 'req_fixture', now: new Date(), actor: { kind: 'system' }, locale: 'en',
    permissions: { tenant: new Set(), workspaces: new Map() },
  }
  return { configurations, requests, request, query }
}

afterEach(() => { vi.useRealTimers() })

test('validates platform and tenant configuration with separate views, inherited fields and defaults', async () => {
  const { configurations, query } = fixture()
  configurations.register(manifest('both'), schema)
  expect(configurations.platform(owner)).toEqual({ timeout: 30, mode: 'strict', options: { retries: 2 } })
  expect(await configurations.forTenant(owner, tenantId)).toEqual({ timeout: 45, mode: 'strict', options: { retries: 2 } })
  const first = await configurations.forTenant(owner, tenantId) as { options: { retries: number } }
  first.options.retries = 5
  expect(await configurations.forTenant(owner, tenantId)).toMatchObject({ options: { retries: 2 } })
  expect(query).toHaveBeenCalledExactlyOnceWith(expect.stringContaining('WHERE tenant_id = $1 AND plugin_id = $2'), [tenantId, owner])
  await expect(configurations.putTenant(owner, tenantId, { timeout: -3 })).rejects.toThrow(invalid)
  await expect(configurations.putTenant(owner, tenantId, { timeout: new Date() })).rejects.toThrow(invalid)
  expect(query).toHaveBeenCalledOnce()
  await configurations.putTenant(owner, tenantId, { timeout: 17 })
  expect(query.mock.lastCall?.[1]).toEqual([tenantId, owner, { timeout: 17 }])
  expect(await configurations.forTenant(owner, tenantId)).toMatchObject({ timeout: 17, mode: 'strict' })
  configurations.unregisterPlugin(owner)
  expect(() => configurations.platform(owner)).toThrow(expect.objectContaining({ code: 'plugin.permission_denied' }))
})

test('does not repopulate cache from a pre-commit read and expires values after 30 seconds', async () => {
  vi.useFakeTimers()
  const { configurations, query } = fixture()
  configurations.register(manifest('tenant'), schema)
  let respond: (rows: Awaited<ReturnType<SqlExecutor['query']>>) => void = () => {}
  query.mockImplementationOnce(() => new Promise(resolve => { respond = resolve }))
  const earlier = configurations.forTenant(owner, tenantId)
  await configurations.putTenant(owner, tenantId, { timeout: 16 })
  expect(await configurations.forTenant(owner, tenantId)).toMatchObject({ timeout: 16, mode: 'safe' })
  respond([{ config: { timeout: 45 } }])
  await expect(earlier).resolves.toMatchObject({ timeout: 45 })
  expect(await configurations.forTenant(owner, tenantId)).toMatchObject({ timeout: 16 })
  query.mockResolvedValueOnce([{ config: { timeout: 60 } }])
  vi.advanceTimersByTime(30_001)
  expect(await configurations.forTenant(owner, tenantId)).toMatchObject({ timeout: 60 })
})

test('requires a scoped runtime schema and locks the SDK facade to the active tenant and plugin lifetime', async () => {
  const { configurations, requests, request } = fixture()
  const installed = manifest('both')
  expect(() => configurations.register(installed)).toThrow(expect.objectContaining({ code: 'plugin.invalid_config_schema' }))
  expect(() => new PluginConfigurations({ [owner]: { mode: 'bad' } }).register(installed, schema)).toThrow(invalid)
  configurations.register(installed, schema)
  const session = createServerContext(installed, createRegistryCatalog(() => new Set()), new ServiceRegistry(), {
    requests, configurations,
  })
  const { platform, forTenant } = session.context.config ?? expect.unreachable('Expected plugin config facade')
  expect(platform()).toMatchObject({ timeout: 30 })
  await expect(forTenant(tenantId)).rejects.toMatchObject({ code: 'request.no_context' })
  await requests.run(request, async () => {
    await expect(forTenant('another-tenant')).rejects.toMatchObject({ code: 'plugin.permission_denied' })
    await expect(forTenant(tenantId)).resolves.toMatchObject({ timeout: 45 })
  })
  session.revoke()
  expect(() => platform()).toThrow(expect.objectContaining({ code: 'plugin.permission_denied' }))
})

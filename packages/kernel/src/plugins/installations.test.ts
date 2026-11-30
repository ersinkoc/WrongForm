import { expect, test, vi } from 'vitest'
import type { SqlExecutor } from '../db/pools.js'
import { PluginInstallations, restrictPluginStartup } from './installations.js'
import type { PluginStartupPlan } from './host.js'
import type { PluginDiscovery, PluginDiscoveryOptions } from './loader.js'
import { parsePluginManifest } from './manifest.js'

test('quarantines permission-pending installations and their transitive core dependents before setup', () => {
  const plan: PluginStartupPlan = {
    installations: [['base-plugin', {}], ['core-child', { 'base-plugin': '*' }], ['core-leaf', { 'core-child': '*' }], ['independent', {}]]
      .map(([id, dependsOn]) => ({ manifest: parsePluginManifest({
        id, dependsOn, version: '1.0.0', engine: '*', author: 'Fixture', license: 'MIT', trust: 'core',
        displayName: { en: 'Fixture' }, description: { en: 'Fixture' }, entries: {}, integrity: {},
      }) })),
    failures: [],
  }
  const restricted = restrictPluginStartup(plan, new Set(['base-plugin']))
  expect(restricted.installations.map(plugin => plugin.manifest.id)).toEqual(['independent'])
  expect(restricted.failures).toEqual([
    { id: 'base-plugin', error: expect.objectContaining({ code: 'plugin.permissions_pending' }) },
    { id: 'core-child', error: expect.objectContaining({ code: 'plugin.dependency_disabled' }) },
    { id: 'core-leaf', error: expect.objectContaining({ code: 'plugin.dependency_disabled' }) },
  ])
})

test('a platform approval opens only its verified candidate until startup records the new baseline', async () => {
  const first = { id: 'fixture-plugin', package: '@fixture/plugin', version: '1.0.0', trust: 'platform' } as const
  function release(installation: PluginDiscoveryOptions['plugins'][number]): Extract<PluginDiscovery, { state: 'verified' }> {
    const manifest = parsePluginManifest({ id: installation.id, version: installation.version, trust: installation.trust,
      engine: '*', author: 'Fixture', license: 'MIT', displayName: { en: 'Fixture' }, description: { en: 'Fixture' },
      permissions: ['storage:own'], entries: {}, integrity: {} })
    return { state: 'verified', id: manifest.id, directory: '/fixture', packageDirectory: '/fixture', manifest, permissions: new Set(manifest.permissions) }
  }
  const discovery = release(first)
  const planFor = (plugin: typeof discovery) => ({ installations: [{ manifest: plugin.manifest }], failures: [] })
  const query = vi.fn<SqlExecutor['query']>(async () => [])
  const store = new PluginInstallations({ withPlatform(operation, run) {
    expect(operation).toBe('plugins')
    return run({ query })
  } })
  const initial = await store.synchronize([first], [discovery], planFor(discovery))
  const approved = initial.byId.get(first.id)?.digest ?? expect.unreachable('Missing candidate')
  expect(initial.plan.installations).toHaveLength(1)
  const row = { id: first.id, packageName: first.package, trust: first.trust, candidate: approved, approval: approved, approvedPermissions: [] }
  const replacement = { ...first, version: '1.1.0' }
  const next = release(replacement)
  query.mockResolvedValueOnce([]).mockResolvedValueOnce([row])
  expect((await store.synchronize([replacement], [next], planFor(next))).plan.installations).toEqual([])
  query.mockResolvedValueOnce([]).mockResolvedValueOnce([row])
  const current = await store.synchronize([first], [discovery], planFor(discovery))
  expect(current.plan.installations).toHaveLength(1)
  query.mockResolvedValueOnce([row])
  expect((await store.checkReload([first], [discovery], planFor(discovery))).installations).toEqual([])
  await store.recordStartup(current.plan, current.byId, () => ({ state: 'ready' }))
  expect(query.mock.lastCall?.[1]).toEqual([first.id, approved, 'installed', null, ['storage:own']])
  query.mockResolvedValueOnce([{ ...row, approvedPermissions: ['storage:own'], approval: null }])
  expect((await store.checkReload([replacement], [next], planFor(next))).installations).toHaveLength(1)
})

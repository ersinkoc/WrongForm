import { runCoreMigrations, runMigrations } from '../db/migrate.js'
import type { DatabasePool } from '../db/pools.js'
import { WfError } from '../errors.js'
import type { PluginStartupPlan } from './host.js'
import type { PluginInstallations } from './installations.js'
import type { PluginDiscovery, PluginDiscoveryOptions } from './loader.js'

export async function migratePreparedInstallation(
  pool: DatabasePool,
  configured: PluginDiscoveryOptions['plugins'],
  discoveries: readonly PluginDiscovery[],
  startup: PluginStartupPlan,
  inventory?: PluginInstallations,
) {
  const core = inventory ? await runCoreMigrations(pool) : undefined
  const recorded = await inventory?.synchronize(configured, discoveries, startup)
  const plan = recorded?.plan ?? startup
  const eligible = new Set(plan.installations.map(plugin => plugin.manifest.id))
  const plugins = discoveries.flatMap(plugin => plugin.state === 'verified' && eligible.has(plugin.id)
    ? [{ packageDirectory: plugin.packageDirectory, manifest: plugin.manifest }]
    : [])
  const pluginCandidates = new Map<string, string>()
  if (recorded) {
    for (const id of eligible) {
      const candidate = recorded.byId.get(id)
      if (!candidate) throw new WfError('conflict.plugin_migration_plan', 'The plugin installation plan is incomplete')
      pluginCandidates.set(id, candidate.digest)
    }
  }
  const result = await runMigrations(pool, { plugins, ...(recorded && { pluginCandidates }) })
  return { plan, recorded, migrations: core ? { ...result, core } : result }
}

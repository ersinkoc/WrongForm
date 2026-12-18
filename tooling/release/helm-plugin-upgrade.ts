import { linkSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { v } from '@oxog/vld'

const name = v.string().min(1)
const pluginId = v.string().regex(/^[a-z][a-z0-9-]{1,39}$/u)
const identity = { package: name, version: name, trust: v.enum(['core', 'platform']) }
const installedPlugins = v.array(v.strictObject({ id: pluginId, ...identity }))
  .refine(plugins => new Set(plugins.map(plugin => plugin.id)).size === plugins.length)
const pluginLock = v.strictObject({
  version: v.literal(1),
  plugins: v.record(pluginId, v.strictObject({ ...identity, permissions: v.array(name) })),
})
const installationConfig = v.record(v.string(), v.unknown())

function samePermissions(previous: readonly string[], candidate: readonly string[]) {
  const permissions = new Set(previous)
  return permissions.size === new Set(candidate).size && candidate.every(permission => permissions.has(permission))
}

export function prepareHelmPluginConfig(input: unknown, previous: unknown, candidate: unknown) {
  const config = installationConfig.safeParse(input)
  const baseline = pluginLock.safeParse(previous)
  const target = pluginLock.safeParse(candidate)
  if (!config.success) throw new Error('Invalid installation JSON')
  if (!baseline.success || !target.success) throw new Error('Invalid plugin lock JSON')
  if (!Object.hasOwn(config.data, 'plugins')) return config.data
  const installed = installedPlugins.safeParse(config.data.plugins)
  if (!installed.success) throw new Error('Invalid installed plugin list')
  const previousEntries = new Map(Object.entries(baseline.data.plugins))
  const candidateEntries = new Map(Object.entries(target.data.plugins))
  const plugins = installed.data.map(plugin => {
    const old = previousEntries.get(plugin.id)
    if (!old || old.package !== plugin.package || old.trust !== plugin.trust || old.version !== plugin.version) {
      throw new Error(`The baseline lock is incompatible with installed plugin ${plugin.id}`)
    }
    const next = candidateEntries.get(plugin.id)
    if (!next || next.package !== plugin.package || next.trust !== plugin.trust ||
        (plugin.trust !== 'core' && next.version !== plugin.version) ||
        !samePermissions(old.permissions, next.permissions)) {
      throw new Error(`The candidate lock is incompatible with installed plugin ${plugin.id}`)
    }
    return { ...plugin, version: next.version }
  })
  return { ...config.data, plugins }
}

export function stageHelmPluginConfig(input: string, previous: string, candidate: string, output: string) {
  const load = (path: string): unknown => {
    // JSON parser diagnostics can include configuration data.
    try { return JSON.parse(readFileSync(path, 'utf8')) } catch { throw new Error('Could not read upgrade configuration or lock JSON') }
  }
  const config = prepareHelmPluginConfig(load(input), load(previous), load(candidate))
  const staging = mkdtempSync(join(dirname(output), '.wrongform-upgrade-'))
  const stagedFile = join(staging, 'config.json')
  try {
    writeFileSync(stagedFile, JSON.stringify(config, null, 2) + '\n', { encoding: 'utf8', mode: 0o600, flag: 'wx' })
    linkSync(stagedFile, output)
  } finally { rmSync(staging, { recursive: true, force: true }) }
}

if (import.meta.main) {
  const [config, previous, candidate, output, ...extra] = process.argv.slice(2)
  if (!config || !previous || !candidate || !output || extra.length) {
    process.stderr.write('Usage: node tooling/release/helm-plugin-upgrade.ts CONFIG PREVIOUS_LOCK CANDIDATE_LOCK OUTPUT\n')
    process.exitCode = 2
  } else {
    try { stageHelmPluginConfig(config, previous, candidate, output) } catch (error) {
      process.stderr.write(`Could not prepare candidate configuration: ${error instanceof Error ? error.message : 'unknown error'}\n`)
      process.exitCode = 1
    }
  }
}

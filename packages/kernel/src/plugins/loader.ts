import { createHash } from 'node:crypto'
import { readFile, realpath } from 'node:fs/promises'
import { findPackageJSON } from 'node:module'
import { dirname, isAbsolute, relative, resolve, sep } from 'node:path'
import { pathToFileURL } from 'node:url'
import { v } from '@oxog/vld'
import { pluginIdSchema } from '@wrongform/schema'
import { WfError } from '../errors.js'
import { parsePluginManifest, pluginEntryNames, versionSchema } from './manifest.js'
import type { PluginManifest } from './manifest.js'
import { pluginPermissionSchema } from './permissions.js'

const packageName = v.string().max(214).regex(/^(?:@[a-z0-9][a-z0-9._-]*\/)?[a-z0-9][a-z0-9._-]*$/)
const identity = {
  package: packageName,
  version: versionSchema,
  trust: v.enum(['core', 'platform']),
}
export const pluginInstallationSchema = v.strictObject({ id: pluginIdSchema, ...identity })
type PluginInstallation = v.infer<typeof pluginInstallationSchema>
const installationsSchema = v.array(pluginInstallationSchema)
const lockEntrySchema = v.strictObject({ ...identity, permissions: v.array<string>(pluginPermissionSchema) })
type LockEntry = v.infer<typeof lockEntrySchema>
const lockSchema = v.strictObject({
  version: v.literal(1),
  plugins: v.record<string, LockEntry>(pluginIdSchema, lockEntrySchema),
})
const packageSchema = v.object({ name: packageName, version: versionSchema })

export interface PluginDiscoveryOptions {
  readonly directory: string
  readonly plugins: readonly PluginInstallation[]
  readonly corePackages?: ReadonlyMap<string, string>
}

export type PluginDiscovery =
  | {
      readonly state: 'verified'
      readonly id: string
      readonly directory: string
      readonly manifest: PluginManifest
      readonly permissions: ReadonlySet<string>
    }
  | { readonly state: 'failed'; readonly id: string; readonly error: unknown }

async function readJson(file: string): Promise<unknown> {
  return JSON.parse(await readFile(file, 'utf8'))
}

async function readPluginLock(directory: string): Promise<v.infer<typeof lockSchema>> {
  try {
    return lockSchema.parse(await readJson(resolve(directory, 'wrongform.plugins.lock.json')))
  } catch (error) {
    throw new WfError('plugin.invalid_lock', 'Could not read the plugin lock file', undefined, error)
  }
}

async function packageArtifact(root: string, filename: string): Promise<string> {
  const candidate = await realpath(resolve(root, filename))
  const local = relative(root, candidate)
  if (local === '..' || local.startsWith(`..${sep}`) || isAbsolute(local)) {
    throw new WfError('plugin.artifact_outside_package', 'The plugin artifact must be inside the package')
  }
  return candidate
}

async function verifyPlugin(
  options: PluginDiscoveryOptions,
  plugin: PluginInstallation,
  locked: LockEntry | undefined,
): Promise<PluginDiscovery> {
  const { id, trust, version, package: moduleName } = plugin
  if (!locked || locked.package !== moduleName || locked.version !== version || locked.trust !== trust) {
    throw new WfError('plugin.lock_mismatch', `Plugin ${id} differs from the lock file`)
  }
  if (trust === 'core' && options.corePackages?.get(id) !== moduleName) {
    throw new WfError('plugin.unverified_core', `Plugin ${id} is absent from the first-party package list`)
  }

  let packageFile: string | undefined
  try {
    const base = pathToFileURL(resolve(options.directory, 'wrongform.config.ts'))
    packageFile = findPackageJSON(moduleName, base)
  } catch (error) {
    throw new WfError('plugin.package_missing', `Plugin package ${moduleName} is missing`, undefined, error)
  }
  if (!packageFile) throw new WfError('plugin.package_missing', `Plugin package ${moduleName} is missing`)
  const metadata = packageSchema.parse(await readJson(packageFile))
  if (metadata.name !== moduleName || metadata.version !== version) {
    throw new WfError('plugin.package_mismatch', `Installed package differs from the lock for ${id}`)
  }

  const root = await realpath(dirname(packageFile))
  const manifest = parsePluginManifest(await readJson(await packageArtifact(root, 'dist/plugin.json')))
  if (manifest.id !== id || manifest.version !== version || manifest.trust !== trust) {
    throw new WfError('plugin.manifest_mismatch', `Distribution manifest differs from the lock for ${id}`)
  }
  const permissions = new Set(locked.permissions)
  const requestedPermissions: readonly string[] = manifest.permissions
  if (requestedPermissions.some(permission => !permissions.has(permission))) {
    throw new WfError('plugin.permissions_unapproved', `Plugin ${id} requests permissions outside its installation approval`)
  }
  for (const name of pluginEntryNames) {
    const entry = manifest.entries[name]
    if (entry === undefined) continue
    const bytes = await readFile(await packageArtifact(root, `dist/${entry}`))
    const integrity = `sha256-${createHash('sha256').update(bytes).digest('base64')}`
    if (integrity !== manifest.integrity[name]) {
      throw new WfError('plugin.integrity_mismatch', `Invalid integrity for the ${name} bundle of ${id}`)
    }
  }
  return { state: 'verified', id, manifest, directory: resolve(root, 'dist'), permissions }
}

export async function discoverPlugins(options: PluginDiscoveryOptions): Promise<readonly PluginDiscovery[]> {
  const configuration = installationsSchema.parse(options.plugins)
  if (!configuration.length) return []
  if (new Set(configuration.map(plugin => plugin.id)).size !== configuration.length) {
    throw new WfError('plugin.duplicate_installation', 'The configuration repeats a plugin ID')
  }
  const { plugins } = await readPluginLock(options.directory)
  const outcomes: PluginDiscovery[] = []
  for (const plugin of configuration) {
    try {
      outcomes.push(await verifyPlugin(options, plugin, plugins[plugin.id]))
    } catch (error) {
      if (plugin.trust === 'core') throw error
      outcomes.push({ state: 'failed', id: plugin.id, error })
    }
  }
  return outcomes
}

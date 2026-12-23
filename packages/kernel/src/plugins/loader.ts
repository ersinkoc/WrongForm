import { createHash } from 'node:crypto'
import { readFile, realpath } from 'node:fs/promises'
import { findPackageJSON } from 'node:module'
import { dirname, isAbsolute, relative, resolve, sep } from 'node:path'
import { pathToFileURL } from 'node:url'
import { v } from '@oxog/vld'
import { pluginIdSchema } from '@wrongform/schema'
import { WfError } from '../errors.js'
import { runtimeConfigSchema } from './config.js'
import type { PluginRegistration, PluginStartupFailure, PluginStartupPlan } from './host.js'
import { parsePluginManifest, pluginEntryNames, versionSchema } from './manifest.js'
import type { ClientPluginEntry, PluginManifest } from './manifest.js'
import { pluginPermissionSchema } from './permissions.js'
import { satisfiesVersionRange } from './versions.js'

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

interface VerifiedPlugin {
  readonly state: 'verified'
  readonly id: string
  readonly directory: string
  readonly packageDirectory: string
  readonly manifest: PluginManifest
  readonly permissions: ReadonlySet<string>
}

export type PluginDiscovery = VerifiedPlugin | ({ readonly state: 'failed' } & PluginStartupFailure)

export interface ClientPluginBundle {
  readonly pluginId: string
  readonly version: string
  readonly entry: ClientPluginEntry
  readonly integrity: string
  readonly trust?: PluginManifest['trust']
}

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

export async function readLockedPluginInstallations(directory: string): Promise<readonly PluginInstallation[]> {
  const { plugins } = await readPluginLock(directory)
  return Object.entries(plugins).map(([id, { package: packageName, version, trust }]) => ({ id, package: packageName, version, trust }))
}

async function packageArtifact(root: string, filename: string): Promise<string> {
  const candidate = await realpath(resolve(root, filename))
  const local = relative(root, candidate)
  if (local === '..' || local.startsWith(`..${sep}`) || isAbsolute(local)) {
    throw new WfError('plugin.artifact_outside_package', 'The plugin artifact must be inside the package')
  }
  return candidate
}

async function verifiedBundle(plugin: VerifiedPlugin, name: (typeof pluginEntryNames)[number], entry: string) {
  const filename = await packageArtifact(plugin.directory, entry)
  const bytes = await readFile(filename)
  const integrity = `sha256-${createHash('sha256').update(bytes).digest('base64')}`
  if (integrity !== plugin.manifest.integrity[name]) {
    throw new WfError('plugin.integrity_mismatch', `Invalid integrity for the ${name} bundle of ${plugin.id}`)
  }
  return { filename, bytes }
}

export function clientBundleMetadata(plugin: VerifiedPlugin, entry: ClientPluginEntry): ClientPluginBundle | undefined {
  const integrity = plugin.manifest.integrity[entry]
  if (integrity === undefined) return
  return { pluginId: plugin.id, version: plugin.manifest.version, entry, integrity, trust: plugin.manifest.trust }
}

export async function readVerifiedClientBundle(plugin: VerifiedPlugin, entry: ClientPluginEntry) {
  const metadata = clientBundleMetadata(plugin, entry)
  const file = plugin.manifest.entries[entry]
  if (!metadata || file === undefined) return
  const { bytes } = await verifiedBundle(plugin, entry, file)
  return { ...metadata, bytes }
}

async function verifyPlugin(
  options: PluginDiscoveryOptions,
  plugin: PluginInstallation,
  locked: LockEntry | undefined,
): Promise<VerifiedPlugin> {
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
  const directory = await packageArtifact(root, 'dist')
  const manifest = parsePluginManifest(await readJson(await packageArtifact(directory, 'plugin.json')))
  if (manifest.id !== id || manifest.version !== version || manifest.trust !== trust) {
    throw new WfError('plugin.manifest_mismatch', `Distribution manifest differs from the lock for ${id}`)
  }
  const permissions = new Set(locked.permissions)
  const requestedPermissions: readonly string[] = manifest.permissions
  if (requestedPermissions.some(permission => !permissions.has(permission))) {
    throw new WfError('plugin.permissions_unapproved', `Plugin ${id} requests permissions outside its installation approval`)
  }
  const verified: VerifiedPlugin = { state: 'verified', id, manifest, directory, packageDirectory: root, permissions }
  for (const name of pluginEntryNames) {
    const entry = manifest.entries[name]
    if (entry !== undefined) await verifiedBundle(verified, name, entry)
  }
  return verified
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

function serverRegistration(plugin: VerifiedPlugin, revision: string | undefined): PluginRegistration {
  const entry = plugin.manifest.entries.server
  const identity = { manifest: plugin.manifest, approvedPermissions: plugin.permissions }
  if (entry === undefined) return identity
  return {
    ...identity,
    async loadServer() {
      const { filename } = await verifiedBundle(plugin, 'server', entry)
      const url = pathToFileURL(filename)
      if (revision !== undefined) url.searchParams.set('wrongform-reload', revision)
      let module: unknown
      try {
        module = await import(/* @vite-ignore */ url.href)
      } catch (error) {
        throw new WfError('plugin.server_import_failed', `Could not import the server entry for ${plugin.id}`, undefined, error)
      }
      if (typeof module !== 'object' || module === null || !('default' in module) || typeof module.default !== 'function') {
        throw new WfError('plugin.invalid_server_entry', `Plugin ${plugin.id} must export a default setup function`)
      }
      const initialize = module.default
      const schema = 'configSchema' in module && module.configSchema !== undefined
        ? runtimeConfigSchema.safeParse(module.configSchema)
        : undefined
      if (schema && !schema.success) {
        throw new WfError('plugin.invalid_config_schema', 'Plugin configSchema must be a vld schema')
      }
      return {
        async setup(context) { await initialize(context) },
        ...(schema ? { configSchema: schema.data } : {}),
      }
    },
  }
}

export function preparePluginStartup(
  discoveries: readonly PluginDiscovery[],
  engineVersion: string,
  revision?: string,
): PluginStartupPlan {
  const installations: PluginRegistration[] = []
  const failures: PluginStartupFailure[] = []
  for (const plugin of discoveries) {
    if (plugin.state === 'failed') failures.push(plugin)
    else if (!satisfiesVersionRange(engineVersion, plugin.manifest.engine)) {
      const error = new WfError('plugin.engine_incompatible', `Plugin ${plugin.id} is incompatible with kernel ${engineVersion}`)
      if (plugin.manifest.trust === 'core') throw error
      failures.push({ id: plugin.id, error })
    } else installations.push(serverRegistration(plugin, revision))
  }
  const plan = resolvePluginDependencies(installations)
  return { installations: plan.installations, failures: [...failures, ...plan.failures] }
}

export function resolvePluginDependencies(installations: readonly PluginRegistration[]): PluginStartupPlan {
  const eligible = new Map<string, PluginRegistration>()
  const failures: PluginStartupFailure[] = []
  for (const plugin of installations) {
    const { id } = plugin.manifest
    if (eligible.has(id)) throw new WfError('plugin.duplicate_installation', `Duplicate plugin installation: ${id}`)
    eligible.set(id, plugin)
  }
  function reject({ manifest: { id, trust } }: PluginRegistration, error: WfError): void {
    if (trust === 'core') throw error
    failures.push({ id, error })
    eligible.delete(id)
  }

  let previousCount: number
  do {
    previousCount = eligible.size
    for (const plugin of eligible.values()) {
      const { id: pluginId, dependsOn }: { id: string; dependsOn: Readonly<Record<string, string>> } = plugin.manifest
      for (const [id, range] of Object.entries(dependsOn)) {
        const dependency = eligible.get(id)
        if (!dependency) {
          reject(plugin, new WfError('plugin.dependency_unavailable', `Plugin ${pluginId} requires ${id}`))
          break
        }
        if (!satisfiesVersionRange(dependency.manifest.version, range)) {
          reject(plugin, new WfError('plugin.dependency_incompatible', `Plugin ${pluginId} requires ${id} at ${range}`))
          break
        }
      }
    }
  } while (previousCount !== eligible.size)

  return { installations: [...eligible.values()], failures }
}

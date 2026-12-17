import { randomUUID } from 'node:crypto'
import {
  createRegistryCatalog, HookPipeline, PluginConfigurations, PluginEvents, PluginHost, PluginJobs, PluginKv,
  RequestContextStore, resolvePluginDependencies, runMigrations, SecretStore, ServiceRegistry, WfError,
} from '@wrongform/kernel'
import type { DatabasePool, DatabasePools, EnabledPluginIds, PluginJobQueue, PluginRegistration, SecretKeyRing, WrongformKernel } from '@wrongform/kernel'
import type { PluginManifest } from '@wrongform/plugin-sdk'
import { loadFixtureEntry, prepareFixtureManifest, requireFixtureSetup } from './fixtures.js'
import type { FixtureOptions } from './fixtures.js'
import { memoryConfigurations, memoryKv } from './memory-storage.js'

export interface TestPluginFixture {
  readonly manifest: PluginManifest
  readonly options?: FixtureOptions
}

export interface TestKernelPostgres {
  readonly database: DatabasePools
  readonly installationPool: DatabasePool
  readonly jobQueue?: PluginJobQueue
  readonly secretKeys?: SecretKeyRing
}

export type TestKernelOptions = {
  readonly plugins: readonly (PluginManifest | TestPluginFixture)[]
  readonly now?: () => Date
  readonly enabledPluginIds?: EnabledPluginIds
} & (
  | { readonly db?: 'memory'; readonly postgres?: never }
  | { readonly db: 'postgres'; readonly postgres: TestKernelPostgres }
)

export interface TestKernel extends Omit<WrongformKernel, 'reloadPlugin' | 'listClientBundles' | 'readClientBundle'> {
  runForTenant<T>(tenantId: string, callback: () => T): T
}

function preparePlugin(plugin: PluginManifest | TestPluginFixture) {
  const { manifest: source, options = {} } = 'manifest' in plugin ? plugin : { manifest: plugin }
  const { manifest, sourceEntries, configSchema } = prepareFixtureManifest(source, options.engineVersion)
  const packageDirectory = options.directory ?? process.cwd()
  const registration: PluginRegistration = {
    manifest,
    approvedPermissions: options.approvedPermissions ?? new Set(manifest.permissions),
    async loadServer() {
      const setup = sourceEntries.server === undefined ? undefined : requireFixtureSetup(
        options.entries?.server ?? await loadFixtureEntry(packageDirectory, sourceEntries.server),
      )
      return { async setup(context) { await setup?.(context) }, ...(configSchema === undefined ? {} : { configSchema }) }
    },
  }
  return { registration, packageDirectory, manifest, platformConfig: options.platformConfig }
}

export async function createTestKernel(options: TestKernelOptions): Promise<TestKernel> {
  const { now = () => new Date() } = options
  const postgres = options.db === 'postgres' ? options.postgres : undefined
  if (options.db === 'postgres' && (!postgres?.database || !postgres.installationPool)) {
    throw new WfError('testing.database_required', 'PostgreSQL testing requires explicit database and installation pools')
  }
  const fixtures = options.plugins.map(preparePlugin)
  const { installations, failures } = resolvePluginDependencies(fixtures.map(fixture => fixture.registration))
  const pluginIds = new Set(installations.map(installation => installation.manifest.id))
  const enabled = options.enabledPluginIds ?? (() => new Set(pluginIds))
  if (postgres) {
    await runMigrations(postgres.installationPool, { plugins: fixtures.filter(fixture => pluginIds.has(fixture.manifest.id)) })
  }
  const database = postgres?.database
  const registries = createRegistryCatalog(enabled)
  const requests = new RequestContextStore()
  const services = new ServiceRegistry()
  const hooks = new HookPipeline(enabled, { warn() {}, error() {} })
  const events = new PluginEvents(requests, database)
  const jobs = new PluginJobs(registries.jobs, requests, enabled, postgres?.jobQueue, database, now)
  const secrets = postgres?.secretKeys ? new SecretStore(postgres.database, postgres.secretKeys) : undefined
  const platformConfig = Object.fromEntries(fixtures.filter(entry => entry.platformConfig !== undefined)
    .map(entry => [entry.manifest.id, entry.platformConfig]))
  const configurations = new PluginConfigurations(platformConfig, database ?? memoryConfigurations())
  const kv = database ? new PluginKv(database) : memoryKv(now)
  const plugins = new PluginHost(registries, services, false, {
    hooks, events, jobs, requests, configurations, kv, ...(secrets === undefined ? {} : { secrets }),
  })
  await plugins.start(installations, failures)
  let shutdown: Promise<void> | undefined
  return {
    plugins, registries, requests, services, hooks, events, jobs, configurations, ...(secrets === undefined ? {} : { secrets }),
    enabledTenantPlugins: enabled,
    builderLintPlugins() { return [] },
    builderPanelPlugins() { return [] },
    async platformNotificationsAvailable() { return false },
    runForTenant(tenantId, callback) {
      return requests.run({
        tenantId, requestId: randomUUID(), actor: { kind: 'system' }, locale: 'en', now: new Date(now()),
        permissions: { tenant: new Set(), workspaces: new Map() },
      }, callback)
    },
    stop() {
      shutdown ??= jobs.stopWorker().finally(() => plugins.stop())
      return shutdown
    },
  }
}

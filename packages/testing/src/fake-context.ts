import { realpath } from 'node:fs/promises'
import { isAbsolute, relative, resolve, sep } from 'node:path'
import { pathToFileURL } from 'node:url'
import {
  createPermissionCheck, createRegistryCatalog, createServerContext, guardPluginContext,
  HookPipeline, PluginConfigurations, PluginEvents, PluginJobs, RequestContextStore, ServiceRegistry, WfError,
} from '@wrongform/kernel'
import type { PluginManifest as DistributionManifest } from '@wrongform/kernel'
import type { PluginEntry, PluginHttpContext, PluginManifest } from '@wrongform/plugin-sdk'
import { prepareFixtureManifest } from './fixtures.js'
import type { FixtureOptions } from './fixtures.js'

export interface RecordedContribution {
  readonly environment: PluginEntry
  readonly registry: string
  readonly method: string
  readonly arguments: readonly unknown[]
}

const clientMethods = {
  runtime: {
    fields: ['register', 'registerRenderer'], validators: ['register'], functions: ['register'],
    locales: ['registerMessages', 'registerAddressFormat', 'registerPhoneMeta'], paymentProviders: ['register'],
  },
  builder: {
    fields: ['register', 'registerInspector'], palette: ['add'], builderPanels: ['register'], builderLints: ['register'],
    pdfElements: ['register', 'registerInspector'], authProviders: ['register'], workflowSteps: ['register'],
    adminPages: ['register'], inboxActions: ['register'], dashboardWidgets: ['register'],
    locales: ['registerMessages', 'registerAddressFormat', 'registerPhoneMeta'],
  },
  print: {
    fields: ['register', 'registerPrinter'], pdfElements: ['register', 'registerRenderer'],
  },
} as const

async function runEntry(setup: unknown, target: object): Promise<void> {
  if (typeof setup !== 'function') throw new WfError('plugin.invalid_entry', 'Plugin entry must export a setup function')
  await setup(target)
}

async function loadEntry(directory: string, path: string): Promise<unknown> {
  const root = await realpath(directory)
  const file = await realpath(resolve(root, path))
  const local = relative(root, file)
  if (local === '..' || local.startsWith(`..${sep}`) || isAbsolute(local)) {
    throw new WfError('plugin.artifact_outside_package', 'Plugin entry must stay in its source package')
  }
  const module: unknown = await import(/* @vite-ignore */ pathToFileURL(file).href)
  return typeof module === 'object' && module !== null && 'default' in module ? module.default : undefined
}

function recordClient(
  environment: keyof typeof clientMethods,
  manifest: DistributionManifest,
  output: RecordedContribution[],
): { readonly context: object; close(): void } {
  let active = true
  function requireRecording() {
    if (!active) throw new WfError('plugin.registration_closed', 'Plugin test registration has ended')
  }
  const available: Readonly<Record<string, readonly string[]>> = clientMethods[environment]
  const registry = Object.fromEntries(Object.entries(available)
    .filter(([name]) => manifest.contributes.includes(name === 'palette' ? 'fields' : name))
    .map(([name, methods]) => [name, guardPluginContext(manifest.id, Object.fromEntries(methods.map(method => [
      method, (...args: readonly unknown[]) => {
        requireRecording()
        output.push({ environment, registry: name, method, arguments: args })
      },
    ])), requireRecording)]))
  return { context: guardPluginContext(manifest.id, registry, requireRecording), close() { active = false } }
}

export async function recordPlugin(plugin: PluginManifest, options: FixtureOptions = {}): Promise<readonly RecordedContribution[]> {
  const { manifest, sourceEntries, configSchema } = prepareFixtureManifest(plugin, options.engineVersion)
  const { id } = manifest
  const records: RecordedContribution[] = []
  const approved = options.approvedPermissions ?? new Set<string>(manifest.permissions)
  const allows = createPermissionCheck(manifest, approved)
  const enabled = () => new Set<string>([id])
  const registries = createRegistryCatalog(enabled)
  const requests = new RequestContextStore()
  const events = new PluginEvents(requests)
  const jobs = new PluginJobs(registries.jobs, requests, enabled)
  const hooks = new HookPipeline(enabled, { warn() {}, error() {} })
  const configurations = new PluginConfigurations(options.platformConfig === undefined ? {} : { [id]: options.platformConfig })
  configurations.register(manifest, configSchema)
  const session = createServerContext(manifest, registries, new ServiceRegistry(), {
    configurations, requests, events, jobs, hooks, approvedPermissions: approved,
  })
  let recording = true
  function requireRecording() {
    if (!recording) throw new WfError('plugin.registration_closed', 'Plugin test registration has ended')
  }
  const http: PluginHttpContext = {
    route(method, path, handler, opts) {
      requireRecording()
      records.push({ environment: 'server', registry: 'httpRoutes', method: 'route', arguments: [method, path, handler, opts] })
    },
  }
  const server = guardPluginContext(id, {
    ...session.context,
    ...(manifest.contributes.includes('httpRoutes') && allows('http:routes') ? { http: Object.freeze(http) } : {}),
  }, requireRecording)
  try {
    const serverPath = sourceEntries.server
    if (serverPath) await runEntry(options.entries?.server ?? await loadEntry(options.directory ?? process.cwd(), serverPath), server)
    session.seal()
    for (const [registry, definitions] of Object.entries(registries)) {
      for (const definition of definitions.byPlugin(id)) {
        records.push({ environment: 'server', registry, method: 'register', arguments: [definition] })
      }
    }
  } finally {
    recording = false
    session.revoke()
  }
  for (const environment of ['runtime', 'builder', 'print'] as const) {
    const path = sourceEntries[environment]
    if (!path) continue
    const setup = options.entries?.[environment] ?? await loadEntry(options.directory ?? process.cwd(), path)
    const client = recordClient(environment, manifest, records)
    try { await runEntry(setup, client.context) } finally { client.close() }
  }
  return records
}

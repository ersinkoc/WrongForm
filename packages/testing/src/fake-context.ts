import {
  createRegistryCatalog, createServerContext, guardPluginContext,
  HookPipeline, PluginConfigurations, PluginEvents, PluginJobs, RequestContextStore, ServiceRegistry, WfError,
} from '@wrongform/kernel'
import type { PluginManifest as DistributionManifest } from '@wrongform/kernel'
import type { PluginEntry, PluginHttpContext, PluginManifest } from '@wrongform/plugin-sdk'
import { loadFixtureEntry, prepareFixtureManifest, requireFixtureSetup } from './fixtures.js'
import type { FixtureOptions } from './fixtures.js'

export interface RecordedContribution {
  readonly environment: PluginEntry
  readonly registry: string
  readonly method: string
  readonly arguments: readonly unknown[]
}

const clientMethods = {
  runtime: {
    fields: ['register', 'registerRenderer', 'registerDisplayRenderer'], validators: ['register'], functions: ['register'],
    locales: ['registerMessages', 'registerAddressFormat', 'registerPhoneMeta'], paymentProviders: ['register'],
  },
  builder: {
    fields: ['register', 'registerInspector'], palette: ['add'], builderPanels: ['register'], builderLints: ['register'],
    pdfLayouts: ['registerEditor'], pdfOverlays: ['registerCanvas', 'registerPlacementInspector', 'registerAcroFormEditor', 'registerTemplateSerializer'], pdfElements: ['register', 'registerInspector'], authProviders: ['register'], workflowSteps: ['register'],
    adminPages: ['register'], inboxActions: ['register'], dashboardWidgets: ['register'],
    locales: ['registerMessages', 'registerAddressFormat', 'registerPhoneMeta'],
  },
  print: {
    fields: ['register', 'registerPrinter'], pdfElements: ['register', 'registerRenderer'],
  },
} as const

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
  const enabled = () => new Set<string>([id])
  const registries = createRegistryCatalog(enabled)
  const requests = new RequestContextStore()
  const events = new PluginEvents(requests)
  const jobs = new PluginJobs(registries.jobs, requests, enabled)
  const hooks = new HookPipeline(enabled, { warn() {}, error() {} })
  const configurations = new PluginConfigurations(options.platformConfig === undefined ? {} : { [id]: options.platformConfig })
  configurations.register(manifest, configSchema)
  async function totpUnavailable(): Promise<never> {
    throw new WfError('testing.fixture_invoked', 'Conformance checks can register TOTP providers without exercising live authentication')
  }
  const session = createServerContext(manifest, registries, new ServiceRegistry(), {
    configurations, requests, events, jobs, hooks, approvedPermissions: approved,
    totp: { setup: totpUnavailable, confirm: totpUnavailable, verify: totpUnavailable, remove: totpUnavailable },
  })
  let recording = true
  function requireRecording() {
    if (!recording) throw new WfError('plugin.registration_closed', 'Plugin test registration has ended')
  }
  const serverHttp = Object.hasOwn(session.context, 'http') ? session.context.http : undefined
  const http: PluginHttpContext | undefined = serverHttp && {
    route(method, path, handler, opts) {
      requireRecording()
      serverHttp.route(method, path, handler, opts)
      records.push({ environment: 'server', registry: 'httpRoutes', method: 'route', arguments: [method, path, handler, opts] })
    },
  }
  const server = guardPluginContext(id, {
    ...session.context,
    ...(http ? { http: Object.freeze(http) } : {}),
  }, requireRecording)
  try {
    const serverPath = sourceEntries.server
    if (serverPath) {
      const setup = requireFixtureSetup(options.entries?.server ?? await loadFixtureEntry(options.directory ?? process.cwd(), serverPath))
      await setup(server)
    }
    session.seal()
    for (const [registry, definitions] of Object.entries(registries)) {
      if (registry === 'httpRoutes') continue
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
    const setup = requireFixtureSetup(options.entries?.[environment] ?? await loadFixtureEntry(options.directory ?? process.cwd(), path))
    const client = recordClient(environment, manifest, records)
    try { await setup(client.context) } finally { client.close() }
  }
  return records
}

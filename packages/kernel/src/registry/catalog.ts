import { Registry } from './registry.js'
import type { Contribution, EnabledPluginIds } from './registry.js'
import type { JobDefinition } from '../jobs/definition.js'

export const registryNames = [
  'fields', 'validators', 'functions', 'dataSources', 'remoteValidators', 'blocks',
  'templates', 'storage', 'antivirus', 'pdfRenderers', 'pdfElements', 'exports',
  'notifyChannels', 'aiProviders', 'aiTools', 'authProviders', 'kmsProviders',
  'workflowSteps', 'workflowTriggers', 'paymentProviders', 'signingProviders',
  'locales', 'adminPages', 'inboxActions', 'dashboardWidgets', 'builderPanels',
  'builderLints', 'httpRoutes', 'jobs',
] as const

export type RegistryName = (typeof registryNames)[number]
export type RegistryCatalog = Readonly<Record<Exclude<RegistryName, 'jobs'>, Registry<Contribution>>> & {
  readonly jobs: Registry<JobDefinition>
}

export function createRegistryCatalog(enabledPluginIds: EnabledPluginIds): RegistryCatalog {
  const entries = registryNames.map(name => [
    name, name === 'jobs' ? new Registry<JobDefinition>(enabledPluginIds) : new Registry<Contribution>(enabledPluginIds),
  ] as const)
  // The same key list defines RegistryName and the jobs registry is specialized above.
  return Object.freeze(Object.fromEntries(entries)) as RegistryCatalog
}

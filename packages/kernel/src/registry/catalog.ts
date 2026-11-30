import { Registry } from './registry.js'
import type { Contribution, EnabledPluginIds } from './registry.js'

export const registryNames = [
  'fields', 'validators', 'functions', 'dataSources', 'remoteValidators', 'blocks',
  'templates', 'storage', 'antivirus', 'pdfRenderers', 'pdfElements', 'exports',
  'notifyChannels', 'aiProviders', 'aiTools', 'authProviders', 'kmsProviders',
  'workflowSteps', 'workflowTriggers', 'paymentProviders', 'signingProviders',
  'locales', 'adminPages', 'inboxActions', 'dashboardWidgets', 'builderPanels',
  'builderLints', 'httpRoutes', 'jobs',
] as const

export type RegistryName = (typeof registryNames)[number]
export type RegistryCatalog = Readonly<Record<RegistryName, Registry<Contribution>>>

export function createRegistryCatalog(enabledPluginIds: EnabledPluginIds): RegistryCatalog {
  const entries = registryNames.map(name => [name, new Registry<Contribution>(enabledPluginIds)] as const)
  // Each key and its registry are created from the same list that defines RegistryName.
  return Object.freeze(Object.fromEntries(entries)) as RegistryCatalog
}

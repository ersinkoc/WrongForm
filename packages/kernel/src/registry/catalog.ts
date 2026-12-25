import type { AiProviderDef, AiToolDef, AuthProviderDef, DashboardWidgetDef, ExportFormatDef, KmsProviderDef, MapProviderDef, NotifyChannelDef, PaymentProviderDef, PdfElementDef, PdfLayoutDef, PdfOverlayDef, PdfRendererDef, ScannerDef, SigningProviderDef, StorageAdapterDef } from '@wrongform/plugin-sdk'
import { Registry } from './registry.js'
import type { Contribution, EnabledPluginIds } from './registry.js'
import type { JobDefinition } from '../jobs/definition.js'
import type { InboxAction } from '../plugins/inbox-actions.js'
import type { PluginHttpRoute } from '../plugins/http-routes.js'

export const registryNames = [
  'fields', 'validators', 'functions', 'dataSources', 'remoteValidators', 'blocks',
  'templates', 'storage', 'antivirus', 'pdfRenderers', 'pdfLayouts', 'pdfOverlays', 'pdfElements', 'exports',
  'notifyChannels', 'aiProviders', 'aiTools', 'authProviders', 'kmsProviders',
  'workflowSteps', 'workflowTriggers', 'paymentProviders', 'signingProviders', 'mapProviders',
  'locales', 'adminPages', 'inboxActions', 'dashboardWidgets', 'builderPanels',
  'builderLints', 'httpRoutes', 'jobs',
] as const

export type RegistryName = (typeof registryNames)[number]
export type RegistryCatalog = Readonly<Record<Exclude<RegistryName, 'jobs' | 'httpRoutes' | 'authProviders' | 'kmsProviders' | 'notifyChannels' | 'aiProviders' | 'aiTools' | 'storage' | 'antivirus' | 'inboxActions' | 'exports' | 'pdfRenderers' | 'pdfLayouts' | 'pdfOverlays' | 'pdfElements' | 'paymentProviders' | 'signingProviders' | 'mapProviders' | 'dashboardWidgets'>, Registry<Contribution>>> & {
  readonly exports: Registry<ExportFormatDef>
  readonly inboxActions: Registry<InboxAction>
  readonly jobs: Registry<JobDefinition>
  readonly httpRoutes: Registry<PluginHttpRoute>
  readonly authProviders: Registry<AuthProviderDef>
  readonly kmsProviders: Registry<KmsProviderDef>
  readonly notifyChannels: Registry<NotifyChannelDef>
  readonly aiProviders: Registry<AiProviderDef>
  readonly aiTools: Registry<AiToolDef>
  readonly storage: Registry<StorageAdapterDef>
  readonly antivirus: Registry<ScannerDef>
  readonly pdfRenderers: Registry<PdfRendererDef>
  readonly pdfLayouts: Registry<PdfLayoutDef>
  readonly pdfOverlays: Registry<PdfOverlayDef>
  readonly paymentProviders: Registry<PaymentProviderDef>
  readonly signingProviders: Registry<SigningProviderDef>
  readonly mapProviders: Registry<MapProviderDef>
  readonly dashboardWidgets: Registry<DashboardWidgetDef>
  readonly pdfElements: Registry<PdfElementDef>
}

export function createRegistryCatalog(enabledPluginIds: EnabledPluginIds): RegistryCatalog {
  const entries = registryNames.map(name => [name, new Registry<Contribution>(enabledPluginIds)] as const)
  // Empty registries share one constructor. The catalog specializes the types at their call sites.
  return Object.freeze(Object.fromEntries(entries)) as RegistryCatalog
}

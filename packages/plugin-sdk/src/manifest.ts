import type { HookName } from './hooks.js'
import type { Text, VldSchema } from './types.js'

export type PluginTrust = 'core' | 'platform'
export type PluginEntry = 'server' | 'runtime' | 'builder' | 'print'
export type PluginConfigScope = 'platform' | 'tenant' | 'both'
export type PluginContribution =
  | 'fields' | 'validators' | 'functions' | 'dataSources' | 'remoteValidators' | 'blocks'
  | 'templates' | 'storage' | 'antivirus' | 'pdfRenderers' | 'pdfLayouts' | 'pdfOverlays' | 'pdfElements' | 'exports'
  | 'notifyChannels' | 'aiProviders' | 'aiTools' | 'authProviders' | 'kmsProviders'
  | 'workflowSteps' | 'workflowTriggers' | 'paymentProviders' | 'signingProviders' | 'mapProviders'
  | 'locales' | 'adminPages' | 'inboxActions' | 'dashboardWidgets' | 'builderPanels'
  | 'builderLints' | 'httpRoutes' | 'jobs'
export type PluginPermission =
  | `hooks:${HookName}` | `events:subscribe:${string}` | `network:${string}`
  | 'storage:own' | 'forms:read' | 'submissions:read' | 'submissions:write'
  | 'files:read' | 'files:write' | 'documents:generate' | 'notify:send' | 'ai:invoke'
  | 'http:routes' | 'jobs' | 'secrets' | 'tenants:iterate' | 'audit:capture' | 'webhooks:deliver'
  | 'identity:passwords' | 'identity:totp' | 'identity:magic-links' | 'identity:passkeys' | 'identity:oidc' | 'identity:saml' | 'identity:scim'

export interface PluginSecretDefinition {
  readonly name: string
  readonly scope: 'tenant' | 'platform'
  readonly label: Text
}

export interface PluginManifest<Config = unknown> {
  readonly id: string
  readonly version: string
  readonly engine: string
  readonly displayName: Text
  readonly description: Text
  readonly author: string
  readonly license: string
  readonly homepage?: string
  readonly trust: PluginTrust
  readonly dependsOn?: Readonly<Record<string, string>>
  readonly functionsNamespace?: string
  readonly contributes?: readonly PluginContribution[]
  readonly permissions?: readonly PluginPermission[]
  readonly config?: VldSchema<Config>
  readonly configScope?: PluginConfigScope
  readonly secrets?: readonly PluginSecretDefinition[]
  readonly entries: Readonly<Partial<Record<PluginEntry, string>>>
}

export function definePlugin<const Manifest extends PluginManifest>(manifest: Manifest): Manifest {
  return manifest
}

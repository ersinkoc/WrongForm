import type { AiFacade, AiProviderDef } from './ai.js'
import type { PluginConfigContext } from './config.js'
import type { FormContributionRegistries } from './define.js'
import type { PluginEventContext } from './events.js'
import type { DocumentsFacade, FilesFacade, FormsFacade, InboxActionDef, NotifyFacade, SubmissionsFacade } from './facades.js'
import type { HookHandler, HookName, HookOptions } from './hooks.js'
import type { AuthProviderDef, PluginDbContext, PluginHttpContext, PluginLogger, PluginNetContext } from './host-services.js'
import type { PluginJobContext } from './jobs.js'
import type { PluginKvContext } from './kv.js'
import type { PluginContribution } from './manifest.js'
import type { PluginSecretContext } from './secrets.js'
import type { ContributionRegistry, LocaleRegistry, PluginSetup } from './types.js'

type ServerRegistration = Exclude<PluginContribution,
  keyof FormContributionRegistries | 'adminPages' | 'aiProviders' | 'authProviders' | 'builderPanels' | 'builderLints' |
  'httpRoutes' | 'inboxActions' | 'jobs' | 'locales'>

export interface ServerContext<Config = unknown> extends Readonly<Record<ServerRegistration, ContributionRegistry>>, FormContributionRegistries {
  readonly plugin: { readonly id: string; readonly version: string }
  readonly log: PluginLogger
  readonly config: PluginConfigContext<Config>
  readonly secrets: PluginSecretContext
  readonly kv: PluginKvContext
  readonly events: PluginEventContext
  readonly jobs: PluginJobContext
  readonly http: PluginHttpContext
  readonly net: PluginNetContext
  readonly db: PluginDbContext
  readonly forms: FormsFacade
  readonly submissions: SubmissionsFacade
  readonly files: FilesFacade
  readonly documents: DocumentsFacade
  readonly notify: NotifyFacade
  readonly ai: AiFacade
  readonly aiProviders: { register<ProviderConfig>(definition: AiProviderDef<ProviderConfig>): void }
  readonly inboxActions: { register<Params>(definition: InboxActionDef<Params>): void }
  readonly authProviders: { register<ProviderConfig>(definition: AuthProviderDef<ProviderConfig>): void }
  withTenant<Value>(tenantId: string, run: () => Value | Promise<Value>): Promise<Value>
  readonly hooks: {
    on<Name extends HookName>(name: Name, handler: HookHandler<Name>, options?: HookOptions): void
  }
  readonly locales: LocaleRegistry
  readonly adminPages: { register<Definition extends { readonly id: string }>(definition: Definition): void }
  readonly services: {
    provide<Value>(name: string, implementation: Value): void
    use<Value = unknown>(name: string): Value
  }
  readonly lifecycle: {
    onStart(run: () => void | Promise<void>): void
    onStop(run: () => void | Promise<void>): void
  }
}

export function defineServer<Config = unknown, Setup extends PluginSetup<ServerContext<Config>> = PluginSetup<ServerContext<Config>>>(
  setup: Setup,
): Setup {
  return setup
}

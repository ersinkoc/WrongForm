import type { ClientComponent, ContributionRegistry, LocaleRegistry, PluginSetup } from './types.js'

export interface RuntimeContext {
  readonly fields: ContributionRegistry & { registerRenderer<Props>(name: string, component: ClientComponent<Props>): void }
  readonly validators: ContributionRegistry
  readonly functions: ContributionRegistry
  readonly locales: LocaleRegistry
  readonly paymentProviders: ContributionRegistry
}

export function defineRuntime<Setup extends PluginSetup<RuntimeContext>>(setup: Setup): Setup {
  return setup
}

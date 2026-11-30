import type { FormContributionRegistries } from './define.js'
import type { ClientComponent, ContributionRegistry, LocaleRegistry, PluginSetup } from './types.js'

export interface BuilderContext {
  readonly fields: FormContributionRegistries['fields'] & { registerInspector<Props>(name: string, component: ClientComponent<Props>): void }
  readonly palette: { add(entry: { readonly type: string; readonly group: string; readonly keywords?: readonly string[] }): void }
  readonly builderPanels: ContributionRegistry
  readonly builderLints: ContributionRegistry
  readonly pdfElements: ContributionRegistry
  readonly authProviders: ContributionRegistry
  readonly workflowSteps: ContributionRegistry
  readonly adminPages: ContributionRegistry
  readonly inboxActions: ContributionRegistry
  readonly dashboardWidgets: ContributionRegistry
  readonly locales: LocaleRegistry
}

export function defineBuilder<Setup extends PluginSetup<BuilderContext>>(setup: Setup): Setup {
  return setup
}

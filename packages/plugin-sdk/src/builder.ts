import type { FormContributionRegistries } from './define.js'
import type { BuilderLintDef, BuilderPanelDef, NamedComponentRegistry } from './extensions.js'
import type { PdfElementMetadata } from './providers.js'
import type { ClientComponent, LocaleRegistry, PluginSetup } from './types.js'

export interface BuilderContext {
  readonly fields: FormContributionRegistries['fields'] & { registerInspector<Props>(name: string, component: ClientComponent<Props>): void }
  readonly palette: { add(entry: { readonly type: string; readonly group: string; readonly keywords?: readonly string[] }): void }
  readonly builderPanels: { register<Props>(definition: BuilderPanelDef<Props>): void }
  readonly builderLints: { register(definition: BuilderLintDef): void }
  readonly pdfElements: {
    register<Props>(definition: PdfElementMetadata<Props>): void
    registerInspector<Props>(name: string, component: ClientComponent<Props>): void
  }
  readonly authProviders: NamedComponentRegistry
  readonly workflowSteps: NamedComponentRegistry
  readonly adminPages: { register<Props>(definition: { readonly id: string; readonly component: ClientComponent<Props> }): void }
  readonly inboxActions: NamedComponentRegistry
  readonly dashboardWidgets: {
    register<Config, Result>(definition: {
      readonly name: string
      readonly component: ClientComponent<{ readonly config: Config; readonly data: Result }>
      readonly inspector?: ClientComponent<{ readonly config: Config; readonly onChange: (config: Config) => void }>
    }): void
  }
  readonly locales: LocaleRegistry
}

export function defineBuilder<Setup extends PluginSetup<BuilderContext>>(setup: Setup): Setup {
  return setup
}

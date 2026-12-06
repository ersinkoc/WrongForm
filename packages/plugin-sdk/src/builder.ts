import type { FormContributionRegistries } from './define.js'
import type { BuilderLintDef, BuilderPanelDef, NamedComponentRegistry } from './extensions.js'
import type { FormSchema, Text } from '@wrongform/schema'
import type { PdfElementMetadata } from './providers.js'
import type { ClientComponent, LocaleRegistry, PluginSetup } from './types.js'

export interface PdfLayoutEditorForm {
  readonly title: string
  readonly schema: FormSchema
  readonly locale: string
}

export interface PdfElementInspectorProps<Props = Record<string, unknown>> {
  readonly value: Props
  readonly locale: string
  readonly onChange: (value: Props) => void
}

export interface PdfLayoutElementEditor {
  readonly name: `${string}/${string}`
  readonly label: Text
  readonly defaultProps: Record<string, unknown>
  readonly inspector?: ClientComponent<PdfElementInspectorProps>
  readonly normalizeProps?: (value: Record<string, unknown>) => Record<string, unknown> | undefined
}

export interface PdfLayoutEditorProps extends PdfLayoutEditorForm {
  readonly definition: Record<string, unknown>
  readonly contentLocale?: string
  readonly elements?: readonly PdfLayoutElementEditor[]
  readonly listImages?: (signal: AbortSignal) => Promise<readonly { readonly id: string; readonly label: string }[]>
  readonly onChange: (definition: Record<string, unknown>) => void
}

export interface PdfLayoutEditorDef {
  readonly name: string
  readonly create: (form: PdfLayoutEditorForm) => Record<string, unknown>
  readonly component: ClientComponent<PdfLayoutEditorProps>
}

export interface BuilderContext {
  readonly fields: FormContributionRegistries['fields'] & { registerInspector<Props>(name: string, component: ClientComponent<Props>): void }
  readonly palette: { add(entry: { readonly type: string; readonly group: string; readonly keywords?: readonly string[] }): void }
  readonly builderPanels: { register<Props>(definition: BuilderPanelDef<Props>): void }
  readonly builderLints: { register(definition: BuilderLintDef): void }
  readonly pdfLayouts: { registerEditor(definition: PdfLayoutEditorDef): void }
  readonly pdfElements: {
    register<Props>(definition: PdfElementMetadata<Props>): void
    registerInspector<Props>(name: string, component: ClientComponent<PdfElementInspectorProps<Props>>): void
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

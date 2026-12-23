import type { FormContributionRegistries } from './define.js'
import type { AdminPageProps, DashboardWidgetInspectorProps, DashboardWidgetProps, BuilderLintDef, BuilderPanelDef, BuilderPanelProps, NamedComponentRegistry } from './extensions.js'
import type { FieldNode, FormSchema, Text } from '@wrongform/schema'
import type { PdfElementMetadata, PdfOverlayFontFamily, PdfOverlayInfo } from './providers.js'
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

export interface PdfOverlayRect {
  readonly xPt: number
  readonly yPt: number
  readonly widthPt: number
  readonly heightPt: number
}

export type PdfOverlayBinding =
  | { readonly kind: 'field'; readonly key: string; readonly format?: string }
  | { readonly kind: 'expr'; readonly expr: string }
  | { readonly kind: 'check'; readonly key: string; readonly equals: string | boolean; readonly mark: 'x' | 'check' | 'fill' }
  | { readonly kind: 'image'; readonly key: string }
  | { readonly kind: 'qr'; readonly content: string }

export type PdfOverlayCharacterBoxes =
  | { readonly kind: 'count'; readonly count: number }
  | { readonly kind: 'pitch'; readonly pitchPt: number }

export interface PdfOverlayPlacementStyle {
  readonly align: 'left' | 'center' | 'right'
  readonly fit: 'shrink' | 'wrap' | 'clip'
  readonly fontSizePt?: number
  readonly boxes?: PdfOverlayCharacterBoxes
}

export function overlayCharacterPitch(rect: Pick<PdfOverlayRect, 'widthPt'>, boxes?: PdfOverlayCharacterBoxes): number | undefined {
  if (!boxes) return
  if (boxes.kind === 'pitch') return Number.isFinite(boxes.pitchPt) && boxes.pitchPt > 0 ? boxes.pitchPt : undefined
  return Number.isSafeInteger(boxes.count) && boxes.count > 0 ? rect.widthPt / boxes.count : undefined
}

export type PdfOverlayAcroBinding = Extract<PdfOverlayBinding, { kind: 'field' | 'expr' | 'check' }>

export interface PdfOverlayAcroFormEditorProps {
  readonly fields: PdfOverlayInfo['fields']
  readonly schema?: FormSchema
  readonly locale: string
  readonly bindings: ReadonlyMap<string, PdfOverlayAcroBinding>
  readonly onChange: (field: string, binding: PdfOverlayAcroBinding | undefined) => void
}

export interface PdfOverlayPlacementInspectorProps {
  readonly schema?: FormSchema
  readonly locale: string
  readonly rect: PdfOverlayRect
  readonly binding?: PdfOverlayBinding
  readonly style?: PdfOverlayPlacementStyle
  readonly onChange: (binding: PdfOverlayBinding | undefined) => void
  readonly onStyleChange: (style: PdfOverlayPlacementStyle) => void
}

export function printableFieldNodes(schema: FormSchema): readonly FieldNode[] {
  function from(ids: FormSchema['pages'][number]['children']): readonly FieldNode[] {
    return ids.flatMap(id => {
      const field = schema.nodes[id]
      if (!field || field.print?.hidden === true) return []
      if (field.kind === 'section') return from(field.children)
      if (field.kind === 'field' && !field.sensitive) return [field]
      return []
    })
  }
  return schema.pages.flatMap(page => from(page.children))
}

export interface PdfOverlayPlacementFrame {
  readonly id: string
  readonly rect: PdfOverlayRect
  readonly binding?: PdfOverlayBinding
  readonly style?: PdfOverlayPlacementStyle
}

export interface PdfOverlayDraft {
  readonly baseFileId: string
  readonly pages: PdfOverlayInfo['pages']
  readonly placements: readonly (PdfOverlayPlacementFrame & { readonly page: number })[]
  readonly mappings: ReadonlyMap<string, PdfOverlayAcroBinding>
  readonly font: { readonly family: PdfOverlayFontFamily; readonly sizePt: number; readonly color: string }
}

export type PdfOverlayTemplateSerializer = (draft: PdfOverlayDraft) => Record<string, unknown> | undefined

export type PdfOverlayTemplateDeserializer = (definition: unknown) => PdfOverlayDraft | undefined

export interface PdfOverlayCanvasProps {
  readonly page: PdfOverlayInfo['pages'][number]
  readonly preview: Blob
  readonly label: string
  readonly locale: string
  readonly placements: readonly PdfOverlayPlacementFrame[]
  readonly selected: string | null
  readonly canAdd: boolean
  readonly onSelect: (id: string | null) => void
  readonly onAdd: (rect: PdfOverlayRect) => void
  readonly onChange: (id: string, rect: PdfOverlayRect) => void
  readonly onRemove: (id: string) => void
}

export interface WorkflowInspectorOption {
  readonly value: string
  readonly label: string
}

export interface WorkflowInspectorProps {
  readonly config: Readonly<Record<string, unknown>>
  readonly locale: string
  readonly steps: readonly WorkflowInspectorOption[]
  readonly fields: readonly WorkflowInspectorOption[]
  readonly summaryFields?: readonly WorkflowInspectorOption[]
  readonly webhooks?: readonly WorkflowInspectorOption[]
  readonly slackAvailable?: boolean
  readonly statuses?: readonly WorkflowInspectorOption[]
  readonly roles?: readonly WorkflowInspectorOption[]
  readonly members?: readonly WorkflowInspectorOption[]
  readonly findMembers?: (query: string, selected: string, signal: AbortSignal) => Promise<readonly WorkflowInspectorOption[]>
  onChange(config: Readonly<Record<string, unknown>>): void
}

export interface BuilderContext {
  readonly fields: FormContributionRegistries['fields'] & { registerInspector<Props>(name: string, component: ClientComponent<Props>): void }
  readonly palette: { add(entry: { readonly type: string; readonly group: string; readonly keywords?: readonly string[] }): void }
  readonly builderPanels: { register<Props = BuilderPanelProps>(definition: BuilderPanelDef<Props>): void }
  readonly builderLints: { register(definition: BuilderLintDef): void }
  readonly pdfLayouts: { registerEditor(definition: PdfLayoutEditorDef): void }
  readonly pdfOverlays: {
    registerCanvas(component: ClientComponent<PdfOverlayCanvasProps>): void
    registerPlacementInspector(component: ClientComponent<PdfOverlayPlacementInspectorProps>): void
    registerAcroFormEditor(component: ClientComponent<PdfOverlayAcroFormEditorProps>): void
    registerTemplateSerializer(serializer: PdfOverlayTemplateSerializer, deserializer?: PdfOverlayTemplateDeserializer): void
  }
  readonly pdfElements: {
    register<Props>(definition: PdfElementMetadata<Props>): void
    registerInspector<Props>(name: string, component: ClientComponent<PdfElementInspectorProps<Props>>): void
  }
  readonly authProviders: NamedComponentRegistry
  readonly workflowSteps: { register(definition: { readonly name: string; readonly component: ClientComponent<WorkflowInspectorProps> }): void }
  readonly adminPages: { register<Props = AdminPageProps>(definition: { readonly id: string; readonly component: ClientComponent<Props> }): void }
  readonly inboxActions: NamedComponentRegistry
  readonly dashboardWidgets: {
    register<Config, Result>(definition: {
      readonly name: string
      readonly component: ClientComponent<DashboardWidgetProps<Config, Result>>
      readonly inspector?: ClientComponent<DashboardWidgetInspectorProps<Config>>
    }): void
  }
  readonly locales: LocaleRegistry
}

export function defineBuilder<Setup extends PluginSetup<BuilderContext>>(setup: Setup): Setup {
  return setup
}

import type { ContributionIssue } from '@wrongform/engine'
import type { DashboardWorkflow, FormAnalyticsFunnel, FormChoiceDistribution, FormSchema, NodeId, NodeType, PageId, Text } from '@wrongform/schema'
import type { AiFeature } from './ai.js'
import type { ClientComponent, VldSchema } from './types.js'

export interface FormTemplateDef {
  readonly name: string
  readonly category: string
  readonly locale: string
  readonly schema: FormSchema
}

export interface AiToolContext {
  readonly tenantId: string
  readonly feature: AiFeature
  readonly signal: AbortSignal
  readonly form?: { readonly id: string; readonly schema: FormSchema }
  readonly selection?: readonly string[]
}

export interface AiToolDef<Input = unknown, Output = unknown> {
  readonly name: string
  readonly description: string
  readonly features: readonly AiFeature[]
  readonly inputSchema: VldSchema<Input>
  run(input: NoInfer<Input>, context: AiToolContext): Promise<Output>
}

export interface AdminPageProps {
  readonly locale: string
}

export interface AdminPageDef {
  readonly id: string
  readonly path: string
  readonly title: Text
  readonly permission: string
  readonly nav?: { readonly label: Text; readonly icon?: string; readonly order?: number }
}

export interface WidgetQueryContext {
  readonly tenantId: string
  readonly locale: string
  readonly signal: AbortSignal
  formMetrics(formId: string): Promise<Pick<FormAnalyticsFunnel, 'title' | 'from' | 'to' | 'totals' | 'days'>>
  formChoiceDistribution(formId: string, version: number, fieldId: string): Promise<FormChoiceDistribution & {
    readonly title: string
    readonly fieldLabel: string
  }>
  workflowMetrics(formId: string, workflowId: string, version: number, days: 7 | 30 | 90): Promise<Omit<DashboardWorkflow, 'kind'>>
}

export interface DashboardWidgetReport<Data = unknown> {
  readonly kind: 'extension'
  readonly title: string
  readonly summary: string
  readonly data: Data
}

export interface DashboardWidgetProps<Config = unknown, Data = unknown> {
  readonly config: Config
  readonly data: Data
  readonly locale: string
}

export interface DashboardWidgetInspectorProps<Config = unknown> {
  readonly config: Config
  readonly locale: string
  readonly disabled: boolean
  onChange(config: Config): void
}

export interface DashboardWidgetDef<Config = unknown, Result = unknown> {
  readonly name: string
  readonly label: Text
  readonly icon: string
  readonly configSchema: VldSchema<Config>
  readonly defaultSize: { readonly w: number; readonly h: number }
  query(config: NoInfer<Config>, context: WidgetQueryContext): Promise<Result>
}

export interface BuilderPanelProps {
  readonly schema: Readonly<FormSchema>
  readonly pageId?: PageId
  readonly selection: readonly NodeId[]
  readonly locale: string
}

export interface BuilderPanelDef<Props = unknown> {
  readonly name: string
  readonly label: Text
  readonly area: 'left' | 'right'
  readonly component: ClientComponent<Props>
}

export interface BuilderLintContext {
  isPii(type: NodeType, version: number): boolean
}

export interface BuilderLintDef {
  readonly name: string
  run(schema: FormSchema, context?: BuilderLintContext): readonly ContributionIssue[]
}

export interface NamedComponentRegistry {
  register<Props>(definition: { readonly name: string; readonly component: ClientComponent<Props> }): void
}

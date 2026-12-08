import type { DataKey, Expr, FormValues, Issue, SlaSpec, Text } from '@wrongform/schema'
import type { EventData, EventEnvelope } from './events.js'
import type { SubmissionSummary } from './facades.js'
import type { ServerContext } from './server.js'
import type { VldSchema } from './types.js'

export { dataKeySchema as workflowDataKeySchema, formValuesSchema as workflowFormValuesSchema, textSchema as workflowTextSchema,
  durationMilliseconds, workflowActionSummaryKeysSchema, workflowAssigneeSchema, workflowDurationSchema, workflowSlaSchema, workflowStepIdSchema } from '@wrongform/schema'
export type { SlaSpec } from '@wrongform/schema'

export type StepId = string
export type RunOutcome = 'approved' | 'rejected' | 'completed' | 'cancelled'

export interface WorkflowTransition {
  readonly on: string
  readonly when?: Expr
  readonly to: StepId | '$end'
  readonly endOutcome?: RunOutcome
}

export interface WorkflowStep {
  readonly id: StepId
  readonly type: `${string}/${string}`
  readonly name: Text
  readonly public?: boolean
  readonly config: Readonly<Record<string, unknown>>
  readonly transitions: readonly WorkflowTransition[]
  readonly position?: { readonly x: number; readonly y: number }
}

export interface WorkflowDefinition {
  readonly version: 1
  readonly trigger:
    | { readonly kind: 'submission.created' }
    | { readonly kind: 'submission.status_changed'; readonly to?: readonly string[] }
    | { readonly kind: 'manual' }
    | { readonly kind: `${string}/${string}`; readonly config: unknown }
  readonly condition?: Expr
  readonly start: StepId
  readonly steps: Readonly<Record<StepId, WorkflowStep>>
  readonly variables?: readonly { readonly name: string; readonly value: Expr }[]
  readonly settings: {
    readonly allowCancel: boolean
    readonly tracking: { readonly enabled: boolean; readonly showSteps: 'none' | 'public' | 'all' }
    readonly endStatus?: Readonly<Partial<Record<RunOutcome, string>>>
  }
}

export type AssigneeSpec =
  | { readonly kind: 'user'; readonly userId: string }
  | { readonly kind: 'role'; readonly roleKey: string; readonly mode: 'shared' | 'each' }
  | { readonly kind: 'expr'; readonly expr: Expr }
  | { readonly kind: 'dataset'; readonly datasetKey: string; readonly keyExpr: Expr; readonly column: string }
  | { readonly kind: 'email'; readonly email: string }
  | { readonly kind: 'submitter' }

export interface TaskSpec {
  readonly kind: 'approval' | 'review' | 'task'
  readonly assignee: AssigneeSpec
  readonly dueAt?: string
  readonly sla?: SlaSpec
  readonly checklist?: readonly Text[]
  readonly title: Text
  readonly instructions?: Text
  readonly form?: { readonly editableKeys?: readonly DataKey[]; readonly requireComment?: 'never' | 'onReject' | 'always' }
  readonly allowedDecisions: readonly string[]
  readonly allowDelegate: boolean
  readonly allowBulk?: boolean
  readonly summaryKeys?: readonly DataKey[]
}

export interface TaskRecord {
  readonly id: string
  readonly runId: string
  readonly stepId: StepId
  readonly status: 'open' | 'completed' | 'cancelled' | 'expired' | 'escalated'
  readonly decision: string | null
  readonly comment: string | null
  readonly completedBy: string | null
  readonly completedAt: string | null
}

export type StepResult =
  | { readonly complete: { readonly outcome: string; readonly data?: Readonly<Record<string, unknown>> } }
  | { readonly wait: {
    readonly tasks?: readonly TaskSpec[]
    readonly timers?: readonly { readonly name: string; readonly at: string }[]
    readonly events?: readonly string[]
  } }
  | { readonly fork: { readonly branches: readonly StepId[] } }
  | { readonly join: { readonly mode: 'all' | 'any'; readonly branches: readonly StepId[] } }

export type WorkflowRecipient =
  | { readonly kind: 'user'; readonly userId: string }
  | { readonly kind: 'email'; readonly email: string }

export interface WorkflowActions {
  notify(input: {
    readonly channel: string
    readonly recipients: readonly AssigneeSpec[]
    readonly template: string
    readonly includePdf?: boolean
  }): Promise<boolean>
  generateDocument(input: { readonly templateId?: string; readonly attachToSubmission: true }): Promise<boolean>
  postWebhook(input: { readonly url: string; readonly body: EventData; readonly secretRef?: string }): Promise<boolean>
  classify(): Promise<string | null>
}

export interface WorkflowOutcomeContext {
  readonly classificationLabels: readonly string[]
}

export interface StepContext<Config> {
  readonly tenantId: string
  readonly config: Config
  readonly step: WorkflowStep
  readonly run: {
    readonly id: string
    readonly workflowId: string
    readonly workflowVersion: number
    readonly vars: Readonly<Record<string, EventData>>
  }
  readonly submission: SubmissionSummary & { readonly values: Readonly<FormValues> }
  readonly now: string
  readonly signal: AbortSignal
  evaluate(source: Expr): unknown
  afterDuration(duration: string): string
  resolveAssignees(assignee: AssigneeSpec): Promise<readonly WorkflowRecipient[]>
  readonly actions: WorkflowActions
  readonly services: Pick<ServerContext, 'submissions' | 'notify' | 'documents' | 'ai' | 'net' | 'secrets'>
}

export interface WorkflowStepDef<Config = unknown> {
  readonly name: string
  readonly label: Text
  readonly icon: string
  readonly category: 'human' | 'automatic' | 'control'
  readonly configSchema: VldSchema<Config>
  readonly defaultConfig: NoInfer<Config>
  readonly outcomes: readonly string[] | ((config: NoInfer<Config>, context?: WorkflowOutcomeContext) => readonly string[])
  readonly canWait?: boolean
  branches?(config: NoInfer<Config>): { readonly parallel: readonly StepId[] } | { readonly join: readonly StepId[] }
  enter(context: StepContext<NoInfer<Config>>): Promise<StepResult>
  onTaskCompleted?(context: StepContext<NoInfer<Config>>, task: TaskRecord, all: readonly TaskRecord[]): Promise<StepResult | void>
  onTimer?(context: StepContext<NoInfer<Config>>, timer: { readonly name: string }): Promise<StepResult | void>
  onEvent?(context: StepContext<NoInfer<Config>>, event: EventEnvelope): Promise<StepResult | void>
  validate?(config: NoInfer<Config>, definition: WorkflowDefinition): readonly Issue[]
}

export interface WorkflowTriggerDef<Config = unknown> {
  readonly name: string
  readonly label: Text
  readonly configSchema: VldSchema<Config>
  readonly events: readonly string[]
  match(event: EventEnvelope, config: NoInfer<Config>): boolean
}

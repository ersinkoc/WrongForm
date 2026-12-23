import type { AggregateQuery, FormSchema, FormSchemaDiff, FormValues, WorkflowTaskDecision, WorkflowTaskFilters } from '@wrongform/schema'
import type { ExportFormat, PatchSubmissionMetadata, SubmissionListItem, SubmissionMetadata, SubmissionNoteReceipt, SubmissionSummary, SubmissionsPage } from '@wrongform/schema/inbox'
import type { Query } from '@wrongform/schema/query'

export interface McpFormListInput {
  readonly limit?: number
  readonly cursor?: string
}

export interface McpFormListItem {
  readonly id: string
  readonly title: string
  readonly slug: string
  readonly status: 'draft' | 'published' | 'closed' | 'archived'
  readonly workspaceId: string
  readonly currentVersion: number | null
}

export interface McpFormList {
  readonly items: readonly McpFormListItem[]
  readonly nextCursor: string | null
}

export type McpFormListResult = McpFormList | { readonly error: 'invalidCursor' | 'accessDenied' }

export interface McpFormSnapshotInput {
  readonly formId: string
  readonly version?: number
}

export interface McpFormSnapshot {
  readonly formId: string
  readonly title: string
  readonly source: { readonly kind: 'draft'; readonly revision: number } | { readonly kind: 'published'; readonly version: number }
  readonly description: string
  readonly schema: FormSchema
  readonly redacted: boolean
}

/** Request-local access to the operations authorized by the installation. */
export interface McpRequestServices {
  readonly readPayload: () => Promise<{ readonly ok: true; readonly value: unknown } | { readonly ok: false }>
  readonly listForms?: (input: McpFormListInput) => Promise<McpFormListResult>
  readonly getForm?: (input: McpFormSnapshotInput) => Promise<McpFormSnapshot | null>
  readonly listFormWorkspaces?: (input: McpFormListInput) => Promise<McpToolOutcome<McpFormWorkspaceList>>
  readonly createForm?: (input: McpFormCreationInput) => Promise<McpToolOutcome<McpFormCreated>>
  readonly publishForm?: (input: McpFormPublicationInput) => Promise<McpToolOutcome<McpFormPublished>>
  readonly proposeFormChanges?: (input: McpFormProposalInput) => Promise<McpToolOutcome<McpFormProposal>>
  readonly applyFormChanges?: (input: McpApplyFormChangesInput) => Promise<McpToolOutcome<McpFormChangesApplied>>
  readonly querySubmissions?: (input: McpSubmissionQueryInput) => Promise<McpToolOutcome<McpSubmissionPage>>
  readonly updateSubmission?: (input: McpSubmissionUpdateInput) => Promise<McpToolOutcome<McpSubmissionUpdateResult>>
  readonly getSubmission?: (id: string) => Promise<McpToolOutcome<McpSubmissionRecord>>
  readonly listMyTasks?: (input: WorkflowTaskFilters) => Promise<McpToolOutcome<McpWorkflowTaskList>>
  readonly completeTask?: (input: McpWorkflowTaskDecision) => Promise<McpToolOutcome<McpWorkflowTaskCompleted>>
  readonly generateDocument?: (input: McpDocumentGenerationInput) => Promise<McpToolOutcome<McpDocumentQueued>>
  readonly exportSubmissions?: (input: McpSubmissionExportInput) => Promise<McpToolOutcome<McpSubmissionExportQueued>>
  readonly aggregateSubmissions?: (input: McpSubmissionAggregateInput) => Promise<McpToolOutcome<McpSubmissionAggregate>>
}

export type McpTransport = (headers: Headers, services: McpRequestServices) => Promise<Response>

export interface McpFormCreationInput {
  readonly title: string
  readonly workspaceId: string
  readonly idempotencyKey: string
  readonly source: { readonly kind: 'schema'; readonly schema: unknown } | {
    readonly kind: 'description'
    readonly prompt: string
    readonly locale?: string
    readonly mode?: 'single' | 'wizard'
  }
}

export interface McpFormPublicationInput {
  readonly formId: string
  readonly expectedDraftRev: number
  readonly idempotencyKey: string
  readonly notes?: string
}

export type McpToolOutcome<Result> = Result | { readonly error: string }

export interface McpFormWorkspaceList {
  readonly items: readonly { readonly id: string; readonly name: string }[]
  readonly nextCursor: string | null
}

export interface McpFormCreated {
  readonly id: string
  readonly title: string
  readonly workspaceId: string
  readonly draftRev: number
}

export interface McpFormPublished {
  readonly id: string
  readonly formId: string
  readonly version: number
  readonly draftRev: number
  readonly publishedAt: string
}

export interface McpFormChanges {
  readonly formId: string
  readonly operations: readonly unknown[]
  readonly label?: string
}

export interface McpFormProposalInput extends McpFormChanges {
  readonly expectedDraftRev: number
}

export interface McpApplyFormChangesInput extends McpFormChanges {
  readonly confirmation: string
  readonly idempotencyKey: string
}

export interface McpFormProposal {
  readonly confirmation: string
  readonly expiresAt: string
  readonly expectedDraftRev: number
  readonly changes: FormSchemaDiff
  readonly redacted: boolean
}

export interface McpFormChangesApplied {
  readonly formId: string
  readonly draftRev: number
  readonly applied: number
}

export interface McpSubmissionQueryInput extends McpFormListInput {
  readonly formId: string
  readonly query?: Query
}

export interface McpSubmissionPage {
  readonly items: readonly Omit<SubmissionListItem, 'meta' | 'respondentEmail'>[]
  readonly fields: SubmissionsPage['fields']
  readonly nextCursor: string | null
}

export type McpSubmissionRecord = Omit<SubmissionSummary, 'meta' | 'respondentEmail'> & {
  readonly values: FormValues
  readonly revisionTag: string
}

export type McpSubmissionUpdateInput = {
  readonly action: 'metadata'
  readonly submissionId: string
  readonly revisionTag: string
  readonly patch: PatchSubmissionMetadata
} | {
  readonly action: 'note'
  readonly submissionId: string
  readonly text: string
  readonly idempotencyKey: string
}

export type McpSubmissionUpdateResult = (SubmissionMetadata & { readonly revisionTag: string }) | SubmissionNoteReceipt

export interface McpSubmissionAggregateInput {
  readonly formId: string
  readonly query: AggregateQuery
}

export interface McpSubmissionAggregate {
  readonly rows: readonly Readonly<Record<string, string | number | boolean | null>>[]
  readonly suppressed: boolean
}

export interface McpDocumentGenerationInput {
  readonly submissionId: string
  readonly templateId?: string
  readonly idempotencyKey: string
}

export interface McpDocumentQueued {
  readonly id: string
  readonly status: 'queued'
}

export interface McpSubmissionExportInput {
  readonly formId: string
  readonly format: ExportFormat
  readonly idempotencyKey: string
}

export interface McpSubmissionExportQueued {
  readonly id: string
  readonly status: 'queued'
}

export type McpWorkflowTaskDecision = Omit<WorkflowTaskDecision, 'values'> & { readonly taskId: string }

export interface McpWorkflowTaskCompleted {
  readonly taskId: string
  readonly status: 'completed'
}

export interface McpWorkflowTaskList {
  readonly items: readonly {
    readonly id: string
    readonly runId: string
    readonly submissionId: string
    readonly formId: string
    readonly name: string
    readonly formTitle?: string
    readonly title: Readonly<Record<string, string>>
    readonly responseNumber?: number
    readonly allowedDecisions: readonly WorkflowTaskDecision['decision'][]
    readonly requireComment: 'never' | 'onReject' | 'always'
    readonly createdAt: string
    readonly dueAt?: string | null
    readonly completion?: { readonly decision: WorkflowTaskDecision['decision']; readonly at: string }
  }[]
}

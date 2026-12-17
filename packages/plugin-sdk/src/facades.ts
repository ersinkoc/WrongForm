import type { FormSchema, FormValues, Text } from '@wrongform/schema'
import type { EventData } from './events.js'
import type { ServerContext } from './server.js'
import type { VldSchema } from './types.js'

export interface PageOptions {
  readonly cursor?: string
  readonly limit?: number
}

export interface ResultPage<Item> {
  readonly items: readonly Item[]
  readonly nextCursor: string | null
}

export interface FormSummary {
  readonly id: string
  readonly workspaceId: string
  readonly slug: string
  readonly title: string
  readonly status: 'draft' | 'published' | 'closed' | 'archived'
  readonly currentVersionId: string | null
}

export interface PublishedFormVersion {
  readonly id: string
  readonly formId: string
  readonly version: number
  readonly schema: FormSchema
  readonly schemaHash: string
  readonly publishedAt: string
}

export interface FormsFacade {
  get(formId: string): Promise<FormSummary>
  list(options?: PageOptions & { readonly workspaceId?: string }): Promise<ResultPage<FormSummary>>
  getVersion(formId: string, versionId: string): Promise<PublishedFormVersion>
}

export type SubmissionQueryField =
  | 'number' | 'status' | 'createdAt' | 'updatedAt' | 'assignee' | 'tags' | 'respondentEmail' | 'version'
  | `values.${string}`
  | `meta.${'locale' | 'country' | 'device' | 'source'}`

export type SubmissionCondition =
  | { readonly and: readonly SubmissionCondition[] }
  | { readonly or: readonly SubmissionCondition[] }
  | { readonly not: SubmissionCondition }
  | {
    readonly field: SubmissionQueryField
    readonly op: 'eq' | 'neq' | 'lt' | 'lte' | 'gt' | 'gte' | 'in' | 'contains' | 'startsWith' | 'isEmpty' | 'isNotEmpty' | 'between'
    readonly value?: unknown
  }

export interface SubmissionQuery {
  readonly filter?: SubmissionCondition
  readonly sort?: readonly { readonly field: SubmissionQueryField; readonly dir: 'asc' | 'desc' }[]
  readonly columns?: readonly SubmissionQueryField[]
}

export interface SubmissionSummary {
  readonly id: string
  readonly formId: string
  readonly formVersionId: string
  readonly number: number
  readonly status: string
  readonly tags: readonly string[]
  readonly assigneeId: string | null
  readonly createdAt: string
  readonly updatedAt: string
}

export interface SubmissionDetail extends SubmissionSummary {
  readonly values: Readonly<FormValues>
  readonly meta: Readonly<Record<string, EventData>>
}

export interface SubmissionListItem extends SubmissionSummary {
  readonly columns: Readonly<Partial<Record<SubmissionQueryField, EventData>>>
}

export interface SubmissionPatch {
  readonly values?: Readonly<FormValues>
  readonly status?: string
  readonly assigneeId?: string | null
  readonly tags?: readonly string[]
}

export interface SubmissionsFacade {
  get(submissionId: string): Promise<SubmissionDetail>
  list(formId: string, options?: PageOptions & { readonly query?: SubmissionQuery }): Promise<ResultPage<SubmissionListItem>>
  update(submissionId: string, changes: SubmissionPatch): Promise<SubmissionDetail>
  addNote(submissionId: string, text: string): Promise<void>
}

export interface InboxActionDef<Params = unknown> {
  readonly name: string
  readonly label: Text
  readonly icon: string
  readonly permission: string
  readonly scope: 'single' | 'bulk' | 'both'
  readonly paramsSchema?: VldSchema<Params>
  run(input: { readonly submissionIds: readonly string[]; readonly params: NoInfer<Params> }, context: ServerContext): Promise<{ readonly message?: Text }>
}

export interface FileInfo {
  readonly id: string
  readonly name: string
  readonly mime: string
  readonly size: number
  readonly status: 'uploading' | 'quarantined' | 'clean' | 'rejected' | 'deleted'
}

export interface FileOwner {
  readonly type: 'respondent_session' | 'submission' | 'theme' | 'template' | 'document' | 'export' | 'gdpr' | 'ai'
  readonly id: string
}

export interface FilesFacade {
  get(fileId: string): Promise<FileInfo>
  open(fileId: string): Promise<ReadableStream<Uint8Array>>
  downloadUrl(fileId: string): Promise<{ readonly url: string; readonly expiresAt: string }>
  put(input: Omit<FileInfo, 'id' | 'status'> & { readonly owner: FileOwner; readonly body: ReadableStream<Uint8Array> }): Promise<FileInfo>
}

export interface DocumentsFacade {
  generate(submissionId: string, options?: { readonly templateId?: string }): Promise<{ readonly jobId: string }>
}

export interface NotifyMessage<Recipient = unknown> {
  readonly template: string
  readonly locale: string
  readonly data: Readonly<Record<string, unknown>>
  readonly to: Recipient
  readonly attachments?: readonly {
    readonly fileId: string
    readonly pdf?: { readonly filename: string; readonly bytes: Uint8Array }
  }[]
  readonly preparedPdf?: { readonly filename: string; readonly bytes: Uint8Array }
  readonly content?: { readonly subject: string; readonly text: string; readonly html: string }
}

export interface NotifyResult {
  readonly providerId?: string
}

export interface NotifyFacade {
  send(message: Omit<NotifyMessage, 'locale'> & { readonly locale?: string; readonly channel?: string }): Promise<NotifyResult>
}

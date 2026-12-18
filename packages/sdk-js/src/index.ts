import { adminPageCatalog } from './schemas.js'
export type { AdminPage } from './schemas.js'
import { workflowAnalyticsListSchema, workflowAnalyticsSchema } from '@wrongform/schema'
import { dashboardSchema, dashboardScopeOptionsSchema, dashboardsPageSchema, dashboardWidgetResultSchema, dashboardWidgetTypesSchema } from '@wrongform/schema'
import { dashboardReportRecipientsSchema, dashboardReportScheduleStateSchema } from '@wrongform/schema'
import type { Dashboard, DashboardDefinition, DashboardScopeKind, DashboardScopeOptions, DashboardsPage, DashboardWidgetResult } from '@wrongform/schema'
import type { DashboardReportRecipientKind, DashboardReportSchedule, DashboardReportScheduleState } from '@wrongform/schema'
import type { WorkflowAnalytics, WorkflowAnalyticsList } from '@wrongform/schema'
export type { WorkflowAnalytics, WorkflowAnalyticsList } from '@wrongform/schema'
import type { RespondentAnalyticsEvent } from '@wrongform/schema'
import {
  responseWorkflowsSchema, workflowDraftSchema, workflowListSchema, workflowRunAcceptedSchema, workflowRunTimelineSchema,
  workflowSimulationInputSchema, workflowSimulationResultSchema, workflowStepCatalogueSchema, workflowTaskDecisionSchema,
  workflowTaskListSchema, workflowVersionDetailSchema, workflowVersionListSchema,
} from '@wrongform/workflow-engine'
import type {
  ResponseWorkflows, WorkflowDefinition, WorkflowDraft, WorkflowList, WorkflowRunTimeline, WorkflowSimulationInput,
  WorkflowSimulationResult, WorkflowStepCatalogue, WorkflowBatchApproval, WorkflowTaskDecision, WorkflowTaskFilters, WorkflowTaskList, WorkflowVersionDetail, WorkflowVersionList,
} from '@wrongform/workflow-engine'
import { workflowActionContextSchema, workflowTrackingResponseSchema } from '@wrongform/schema'
import { passkeyAuthenticationOptionsSchema, passkeyListSchema, passkeyMfaAvailabilitySchema, passkeyRegistrationOptionsSchema, passkeySummarySchema } from '@wrongform/schema'
import type { PasskeyAuthenticationOptions, PasskeyList, PasskeyRegistrationOptions, PasskeySummary } from '@wrongform/schema'
import type { WorkflowActionContext, WorkflowActionInput, WorkflowTrackingResponse } from '@wrongform/schema'
export type { WorkflowActionContext, WorkflowActionInput, WorkflowNotificationPreferences, WorkflowNotificationPreferencesPatch, WorkflowNotifications, WorkflowTrackingResponse } from '@wrongform/schema'
export type { ResponseWorkflows, WorkflowRunTimeline, WorkflowSimulationInput, WorkflowSimulationResult,
  WorkflowStep, WorkflowStepCatalogue, WorkflowTaskDecision, WorkflowTaskFilters, WorkflowTaskList } from '@wrongform/workflow-engine'
import { v } from '@oxog/vld'
import type { InboxPaymentStatus, PaymentRefundReceipt, SubmissionAssignee, SubmissionsPage, WorkflowInboxFilter } from '@wrongform/schema/inbox'
import { completedRespondentValidation, respondentBootstrap, respondentOptions, respondentPaymentIntent, respondentProofChallenge, respondentSubmissionReceipt, respondentVerification, startedRespondent } from './respondent-schemas.js'
import type { RespondentDraft, RespondentProofChallenge, RespondentSubmissionInput, VerificationChannel } from './respondent-schemas.js'
import { aiFormReview, aiRuleProposal, aiTemplateProposal, aiTranslationProposal, aiUsageReportSchema, askAggregateResponseSchema, builderChatThreadPageSchema, builderChatThreadSchema, builderChatTranscriptSchema, checkStructural,
  digitizeJobAccepted, digitizeJobStatus, formAnalyticsFieldsSchema, formAnalyticsFunnelSchema, formAnalyticsResponsesSchema, formVersionDiffSchema, migrateSchema, notificationNoticeSchema, platformAiUsageReportSchema, responseNoticeSchema } from '@wrongform/schema'
import { workflowNotificationPreferencesSchema, workflowNotificationsSchema, submissionAnalysisPreviewRequestSchema, submissionAnalysisPreviewSchema, submissionDocumentInsightQuerySchema, submissionDocumentInsightSchema, submissionTextInsightsSchema } from '@wrongform/schema'
import type { WorkflowNotificationPreferences, WorkflowNotificationPreferencesPatch, WorkflowNotifications, SubmissionAnalysisPreview, SubmissionAnalysisPreviewRequest, SubmissionDocumentInsight, SubmissionTextInsights } from '@wrongform/schema'
import { privacyErasureScopeSchema, privacyExportLinkSchema, privacyRequestPageSchema, privacyRequestSchema } from '@wrongform/schema'
import type { FormAnalyticsFields, FormAnalyticsFunnel, FormAnalyticsResponses, AiFormReviewRequest, AiRuleRequest, AiTemplateRequest, AiTranslationGlossary, AiTranslationRequest, AiUsageGroup, BlockFragment, CreatePrivacyRequest, FormSchema, NodeId, PrivacyErasureScope, PrivacyRequest, PrivacyRequestPage } from '@wrongform/schema'
import type { Query } from '@wrongform/schema/query'
import type { CreateExportSchedule, CreateSavedView, CreateSubmissionNote, DocumentTemplateDetail, InboxActionDescriptor, InboxActionInput, PatchExportSchedule,
  PatchSavedView, PatchSubmission, PatchSubmissionMetadata, ResponseExportRequest, SubmissionBulkUpdate, SubmissionDetail, SubmissionEditContext, SubmissionMetadata,
  SubmissionNoteReceipt, RespondentEditContext, CreateSubmissionCorrection, SubmissionCorrectionReceipt } from '@wrongform/schema/inbox'
import type { ScimRoleMapping } from './schemas.js'
import { legalHoldDetail, legalHoldPage, legalHoldSummary } from './legal-holds.js'
import type { CreateLegalHold, LegalHold, LegalHoldDetail, LegalHoldPage, LegalHoldStatus } from './legal-holds.js'
export { legalHoldSubjectId } from './legal-holds.js'
export type { CreateLegalHold, LegalHold, LegalHoldDetail, LegalHoldPage, LegalHoldStatus, LegalHoldSubject } from './legal-holds.js'
import { draftPreviewFunctionsSchema, submissionEditFunctionsSchema, tenantPasswordPolicy, tenantResponseKeyCheck, tenantRetentionPolicy, tenantSessionIdlePolicy, tenantSessionPolicy } from './schemas.js'
import type { DraftPreviewFunctions, SubmissionEditFunctions, TenantPasswordPolicy, TenantResponseKeyCheck, TenantRetentionPolicy, TenantSessionIdlePolicy, TenantSessionPolicy } from './schemas.js'
export type { TenantPasswordPolicy, TenantResponseKeyCheck, TenantRetentionPolicy, TenantSessionIdlePolicy, TenantSessionPolicy } from './schemas.js'
import { tenantMfaPolicy, tenantMfaRoleOptions } from './tenant-mfa.js'
import type { TenantMfaInput, TenantMfaPolicy } from './tenant-mfa.js'
import { accountPasswordSchema, accountSessionsSchema, memberSessionsSchema, issuedScimCredentialSchema, scimCredentialsSchema, scimGroupOptionSchema, scimGroupOptionsSchema, scimRoleMappingSchema, scimRoleOptionsSchema, auditSchema, auditVerificationSchema, loginSchema, platformPlansSchema, platformPlanSchema, platformTenantsSchema, platformTenantSchema, pluginSchema, pluginsSchema, problemIssuesSchema, problemSchema, profileSchema, recoverySchema, tenantApiKeyPolicySchema, tenantNetworkPolicySchema, tenantSsoPolicySchema, tenantSchema, totpSchema, usageSchema, verifiedSchema } from './schemas.js'
import { authProvidersSchema, invitationSchema, issuedKeySchema, managementPages, managementSchemas, oidcProviderOptions, oidcProviderSettings, oidcProviderSettingsPage,
  organizationSignInProviders, organizationSignInRedirect, ownerInvitationStatusSchema, setupStatusSchema, samlProviderMetadata, samlProviderSettings, samlProviderSettingsPage, samlSignInProviders, totpStatusSchema } from './schemas.js'
import { tenantSmtpSchema } from './schemas.js'
import { platformAuditChecksSchema, platformDeliveriesSchema, platformHealthSchema, platformPluginApprovalSchema, platformPluginsSchema, platformQueuesSchema } from './schemas.js'
import { blockMetadata, blockSnapshot, builderCatalog, formMetadata, formRestoreResultSchema, formsSchema, formTemplateSchema, formTemplatesSchema, formVersionDetailSchema, formVersionsSchema, formWorkspaceOptionsSchema, readableFormWorkspacesSchema } from './schemas.js'
import { formMediaPageSchema, formMediaUploadSchema, privateFileLinkSchema } from './schemas.js'
import { bulkFormLinksSchema, formLinkIssuedSchema, formLinkPageSchema, formLinkSchema } from './schemas.js'
import { aiConnectionSchema, modelPricesSchema, tenantAiSettingsSchema } from './schemas.js'
import type { FormLink, FormRestoreInput, ModelPriceInput, TenantAiSelectionInput, TenantAiSettings } from './schemas.js'
import type { AuditEntry, FormStatus, JsonValue, PlatformPlan, PlatformTenant, WrongformFieldIssue } from './schemas.js'
import { formThemeOptions, scopedThemeCss, themePage, themeRecord } from './themes.js'
import type { ThemeInput, ThemeUpdate } from './themes.js'
import { domainDetail, domainPage, domainRecord } from './domains.js'
import { tenantScriptDetail, tenantScriptPreviewResult, tenantScriptSummary, tenantScriptVersion, tenantScriptVersionsPage, tenantScriptsPage } from './tenant-scripts.js'
import type { TenantScriptInput, TenantScriptPreview, TenantScriptPreviewResult } from './tenant-scripts.js'
import { datasetPage, datasetRecord, datasetRowsPage } from './datasets.js'
import type { DatasetCreate, DatasetImportFormat, DatasetImportMode, DatasetUpdate } from './datasets.js'
import type { DomainVerificationMethod } from './domains.js'
import { issuedWebhook, webhookDelivery, webhookDeliveryDetail, webhookDeliveryPage, webhookPage, webhookSettings } from './webhook-settings.js'
import type { WebhookInput, WebhookUpdate } from './webhook-settings.js'

interface BlockWrite {
  readonly name: string
  readonly description?: string
  readonly fragment: BlockFragment
}

export type { RespondentBootstrap, RespondentDraft, RespondentPaymentIntent, RespondentProofChallenge, RespondentSubmissionInput, RespondentSubmissionReceipt, RespondentVerification, VerificationChannel } from './respondent-schemas.js'
import type { OidcProviderInput, SamlProviderInput } from './schemas.js'
export type { AccountProfile, AuditEntry, JsonValue, LoginResult, OidcProviderInput, OidcProviderSettings, OidcRoleMapping, SamlProviderInput, SamlProviderSettings, PlatformPlan, PlatformTenant, TenantDetails, TenantPlugin, TotpEnrollment } from './schemas.js'
export type { TenantSmtpSettings } from './schemas.js'
export { webhookEventTypes } from '@wrongform/schema'
export type { WebhookEventType } from '@wrongform/schema'
export type { DocumentRevocationInput, DocumentSigningPolicy, InboxPaymentStatus, PaymentRefundReceipt, RespondentReceiptDocument, ResponseDocument, SubmissionPayment, WorkflowInboxFilter } from '@wrongform/schema/inbox'
export type { Dashboard, DashboardDefinition, DashboardsPage } from '@wrongform/schema'
export type { DashboardScopeKind, DashboardScopeOptions } from '@wrongform/schema'
export type { DashboardReportRecipientKind, DashboardReportSchedule, DashboardReportScheduleState } from '@wrongform/schema'
export type { DashboardAsk, DashboardDistribution, DashboardExtension, DashboardPluginWidget, DashboardFunnel, DashboardMetric, DashboardSavedView, DashboardSeries, DashboardWidgetResult, DashboardWorkflow } from '@wrongform/schema'
export type { WebhookAttempt, WebhookDelivery, WebhookDeliveryDetail, WebhookInput, WebhookSettings, WebhookUpdate } from './webhook-settings.js'
export type { TenantApiKey, TenantMember, TenantRole, Workspace, WorkspaceGrant, WrongformFieldIssue } from './schemas.js'
export type { ReadableFormWorkspace } from './schemas.js'
export { modelPriceInputSchema, tenantAiSelectionInputSchema, tenantAiSelectionSchema } from './schemas.js'
export type { PlatformDelivery, PlatformPlugin, PlatformQueue } from './schemas.js'
export { aiFeatures, aiTranslationGlossarySchema } from '@wrongform/schema'
export type { AiFeature, AiUsageGroup, AiUsageReport, PlatformAiUsageReport } from '@wrongform/schema'
export type { AiFormReview, AiFormReviewRequest, AiFormReviewSuggestion } from '@wrongform/schema'
export { digitizeJobId, digitizeJobProgress } from '@wrongform/schema'
export { digitizeDocxMaxBytes, digitizeImageMaxPages, documentPdfSourceMaxBytes, documentSigningPolicySchema, privateImageMaxBytes } from '@wrongform/schema/inbox'
export type { DigitizeJobProgress, DigitizeJobStatus } from '@wrongform/schema'
export type { AiTemplateProposal, AiTemplateRequest } from '@wrongform/schema'
export type { AiTranslationGlossary, AiTranslationProposal, AiTranslationRequest } from '@wrongform/schema'
export type { AiConnection, ModelPrice, ModelPriceInput, ModelPrices, TenantAiSelection, TenantAiSelectionInput, TenantAiSettings } from './schemas.js'
export { formRestoreResultSchema, formVersionDetailSchema, formVersionIdentity, formVersionSnapshot, formVersionSummary, formVersionsSchema, restoreFormSchema } from './schemas.js'
export type { BuilderCatalogField, BuilderCatalogValidator, BulkFormLink, FormLink, FormListRecord, FormMetadata, FormRestoreInput, FormRestoreResult, FormStatus, FormTemplateSummary, FormVersionDetail, FormVersionSummary, FormWorkspaceOption } from './schemas.js'
export { bulkLinkRecipientsSchema } from './schemas.js'
export type { FormAnalyticsFields, FormAnalyticsFunnel, FormAnalyticsResponses, FormSchema, FormSchemaDiff, FormVersionDiff, RespondentAnalyticsEvent } from '@wrongform/schema'
export { localeDirection } from '@wrongform/schema'
export { verifyWebhook } from './webhooks.js'
export { themeTokensSchema } from '@wrongform/schema'
export type { ThemeTokens } from '@wrongform/schema'
export type { FormThemeOptions, ThemeInput, ThemeRecord, ThemeSummary, ThemeUpdate } from './themes.js'
export type { DomainRecord, DomainDetail, DomainVerificationMethod } from './domains.js'
export type { AccountSession, ScimCredential, ScimGroupOption, ScimRoleMapping, ScimRoleOption, TenantApiKeyPolicy, TenantMemberSession, TenantNetworkPolicy, TenantSsoPolicy } from './schemas.js'
export { tenantMfaMethods } from './tenant-mfa.js'
export type { TenantMfaInput, TenantMfaMethod, TenantMfaPolicy, TenantMfaRequirement, TenantMfaRoleOption } from './tenant-mfa.js'
export { tenantScriptKinds } from './tenant-scripts.js'
export type { TenantScriptDetail, TenantScriptInput, TenantScriptKind, TenantScriptPreview, TenantScriptPreviewResult, TenantScriptSummary, TenantScriptVersion, TenantScriptVersionSummary } from './tenant-scripts.js'
export type { DatasetColumn, DatasetCreate, DatasetImportFormat, DatasetImportMode, DatasetRecord, DatasetRow, DatasetRowsPage, DatasetUpdate } from './datasets.js'

export type { CreatePrivacyRequest, PrivacyErasureScope, PrivacyRequest, PrivacyRequestPage } from '@wrongform/schema'
export type { Query, QueryField, Cond } from '@wrongform/schema/query'
export { defaultSubmissionColumns } from '@wrongform/schema/inbox'
export type { AskAggregateInput, AskAggregateResponse, SubmissionAnalysisPreview, SubmissionAnalysisPreviewRequest, SubmissionDocumentInsight, SubmissionTextInsights } from '@wrongform/schema'
export type {
  CreateSavedView, PatchSavedView, SavedView, SavedViewVisibility, QueryKind, SubmissionAttachment, SubmissionDetail, SubmissionEvent, SubmissionListItem, SubmissionQueryField, SubmissionSummary, SubmissionsPage,
  SubmissionAssignee, SubmissionBulkAction, SubmissionBulkResult, SubmissionBulkUpdate,
  InboxActionDescriptor, InboxActionInput, InboxActionMode, InboxActionResult,
  NotificationDeliveryStatus, SubmissionNotifications, ExportFormat, ResponseExport, ResponseExportRequest, ResponseExportsPage,
  CreateExportSchedule, PatchExportSchedule, ExportSchedule, ExportSchedulesPage, PatchSubmission, PatchSubmissionMetadata, SubmissionMetadata, CreateSubmissionNote, SubmissionNoteReceipt, SubmissionEditContext, RespondentEditContext,
  CreateSubmissionCorrection, SubmissionCorrectionReceipt, DocumentBatchInput, DocumentBatchStatus,
} from '@wrongform/schema/inbox'

export async function parseSubmissionFilter(input: unknown) {
  const { conditionSchema } = await import('@wrongform/schema/query')
  return conditionSchema.safeParse(input).data
}

export type { RealtimeNoticeSubscription } from '@wrongform/schema'

function readNotice(frame: unknown): unknown {
  if (typeof frame !== 'string' || frame.length > 256) return
  try { return JSON.parse(frame) } catch { return }
}

export function parseResponseNotice(frame: unknown) {
  return responseNoticeSchema.safeParse(readNotice(frame)).data
}

export function parseNotificationNotice(frame: unknown): boolean {
  return notificationNoticeSchema.safeParse(readNotice(frame)).success
}

export function readFormJson(source: string): FormSchema | undefined {
  let raw: unknown
  try { raw = JSON.parse(source) } catch { return }
  const parsed = migrateSchema(raw)
  if (parsed.success && checkStructural(parsed.data).length === 0) return parsed.data
}

export class WrongformApiError extends Error {
  constructor(readonly status: number, readonly code: string, readonly requestId?: string,
    readonly issues: readonly WrongformFieldIssue[] = [], readonly retryAfterSeconds?: number) {
    super(code)
    this.name = 'WrongformApiError'
  }
}

export interface WrongformClientOptions {
  readonly baseUrl?: string
  readonly apiKey?: string
  readonly fetch?: typeof globalThis.fetch
  readonly csrfToken?: () => string | undefined
  readonly tenantId?: string
}

export interface Revision<T> { readonly value: T; readonly etag: string }
export type TenantSmtpPatch =
  | { readonly mode: 'platform' }
  | { readonly mode: 'tenant'; readonly relay: string; readonly from: string; readonly username?: string; readonly password?: string }
export interface TenantSettingsPatch {
  readonly name?: string
  readonly settings?: { readonly locale?: string; readonly timezone?: string; readonly pdfa?: boolean; readonly branding?: { readonly primary?: string | null; readonly primaryContrast?: string | null } }
}
export interface FormLinkSettings {
  readonly prefill?: Readonly<Record<string, JsonValue>>
  readonly lockedKeys?: readonly string[]
  readonly opensAt?: string | null
  readonly closesAt?: string | null
  readonly maxSubmissions?: number | null
}
type FormLinkRecipient = NonNullable<FormLink['recipient']>
export type CreateFormLink = FormLinkSettings & (
  | { readonly kind: 'single_use' | 'expiring' }
  | { readonly kind: 'personal'; readonly recipient: FormLinkRecipient }
)
export interface UpdateFormLink extends FormLinkSettings { readonly status?: 'active' | 'paused' }
export type CreateBulkFormLinks = Pick<FormLinkSettings, 'opensAt' | 'closesAt' | 'maxSubmissions'> & {
  readonly sendEmail?: boolean
} & ({ readonly csv: string } | { readonly recipients: readonly FormLinkRecipient[] })


export interface TenantPluginPatch { readonly enabled?: boolean; readonly config?: Readonly<Record<string, JsonValue>> }
export interface FormFilter { readonly q?: string; readonly status?: FormStatus; readonly workspaceId?: string; readonly limit?: number }
export type SubmissionsListOptions = Query & {
  readonly limit?: number
  readonly workflow?: WorkflowInboxFilter
  readonly includePaymentStatus?: boolean
  readonly paymentStatus?: InboxPaymentStatus
}
export interface AuditFilter {
  readonly action?: string
  readonly actor?: { readonly type?: AuditEntry['actor']['type']; readonly id?: string }
  readonly subject?: { readonly type?: string; readonly id?: string }
  readonly from?: string
  readonly to?: string
}
type PlatformPlanInput = Pick<PlatformPlan, 'id' | 'name' | 'limits'>
interface PlatformPlanPatch { readonly name?: string; readonly limits?: Partial<PlatformPlan['limits']> }
type PlatformTenantInput = Pick<PlatformTenant, 'slug' | 'name' | 'planId'> & (
  | { readonly ownerUserId: string; readonly ownerEmail?: never }
  | { readonly ownerEmail: string; readonly ownerUserId?: never }
)
interface PlatformTenantPatch { readonly name?: string; readonly planId?: string; readonly status?: Exclude<PlatformTenant['status'], 'deleted'> }
interface FormAnalyticsFilter {
  readonly from?: string
  readonly to?: string
  readonly version?: number
}

function formAnalyticsPath(id: string, report: 'funnel' | 'fields' | 'responses' | 'workflows', filter: FormAnalyticsFilter & { readonly field?: string }) {
  const params = new URLSearchParams()
  if (filter.from !== undefined) params.set('from', filter.from)
  if (filter.to !== undefined) params.set('to', filter.to)
  if (filter.version !== undefined) params.set('version', String(filter.version))
  if (filter.field !== undefined) params.set('field', filter.field)
  return `${resource('/forms', id)}/analytics/${report}${params.size ? '?' + params : ''}`
}

interface SendOptions {
  readonly headers?: Record<string, string>
  readonly acceptStatus?: number
  readonly keepalive?: boolean
  readonly body?: Blob
}
interface RoleInput { readonly name: string; readonly permissions: readonly string[] }
interface WorkspaceInput { readonly name: string; readonly parentId: string }
interface GrantInput { readonly principalType: 'user' | 'role'; readonly principalId: string; readonly permissions: readonly string[] }
interface ApiKeyInput { readonly name: string; readonly scopes: readonly string[]; readonly expiresAt?: string }

export function csrfFromCookie(cookies: string): string | undefined {
  const entries = cookies.split(';').map(cookie => cookie.trim())
  const prefixed = '__Host-wf_csrf='
  const name = entries.some(cookie => cookie.startsWith(prefixed)) ? prefixed : 'wf_csrf='
  const values = entries.filter(cookie => cookie.startsWith(name))
  const value = values[0]?.slice(name.length)
  return values.length === 1 && value && /^[A-Za-z0-9_-]{43}$/u.test(value) ? value : undefined
}

const resource = (collection: string, id: string) => `${collection}/${encodeURIComponent(id)}`

function withCursor(path: string, cursor?: string | null) {
  return cursor ? `${path}${path.includes('?') ? '&' : '?'}${new URLSearchParams({ cursor })}` : path
}

export async function* paginate<Item>(load: (cursor: string | null, signal?: AbortSignal) => Promise<{
  readonly items: readonly Item[]
  readonly nextCursor: string | null
}>, signal?: AbortSignal): AsyncGenerator<Item, void, undefined> {
  const seen = new Set<string>()
  let cursor: string | null = null
  do {
    signal?.throwIfAborted()
    const page = await load(cursor, signal)
    for (const item of page.items) {
      signal?.throwIfAborted()
      yield item
    }
    cursor = page.nextCursor
    if (cursor === null) return
    if (seen.has(cursor)) throw new WrongformApiError(200, 'http.invalid_response')
    seen.add(cursor)
  } while (true)
}

export function createWrongformRequest(options: WrongformClientOptions = {}) {
  const base = options.baseUrl === undefined ? undefined : new URL(options.baseUrl)
  if (base && (!['http:', 'https:'].includes(base.protocol) || base.username || base.password)) {
    throw new TypeError('WrongForm baseUrl must be an HTTP(S) URL without credentials')
  }
  const { apiKey } = options
  return async function send(path: string, method: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE', input?: object, signal?: AbortSignal,
    { headers: extra, acceptStatus, keepalive, body }: SendOptions = {}): Promise<Response> {
    const headers = new Headers({ Accept: 'application/json' })
    const respondent = path.startsWith('/api/public/v1/')
    const platform = path.startsWith('/api/platform/v1/')
    if (apiKey && !respondent && !platform) headers.set('Authorization', 'Bearer ' + apiKey)
    const csrf = method !== 'GET' && !respondent && !apiKey ? options.csrfToken?.() : undefined
    if (csrf) headers.set('X-WF-CSRF', csrf)
    if (input) headers.set('Content-Type', 'application/json')
    if (options.tenantId && /^\/(?:tenant|members|roles|workspaces|api-keys|plugins|audit|forms|submissions|tasks|workflows|workflow-runs|documents|document-batches|exports|files|registry|ai|themes|webhooks|domains|datasets|gdpr-requests|dashboards)(?:[/?]|$)/u.test(path)) headers.set('X-WF-Tenant', options.tenantId)
    for (const [name, value] of Object.entries(extra ?? {})) headers.set(name, value)
    const request = options.fetch ?? globalThis.fetch
    const target = respondent || platform ? path : `/api/v1${path}`
    const response = await request(base ? new URL(target, base).href : target, {
      method, headers, credentials: respondent || apiKey ? 'omit' : 'same-origin', cache: 'no-store', redirect: 'error',
      ...(signal && { signal }), ...(keepalive && { keepalive: true }), ...(body ? { body } : input && { body: JSON.stringify(input) }),
    })
    if (response.ok || response.status === acceptStatus) return response
    const failure: unknown = await response.json().catch(() => null)
    const problem = problemSchema.safeParse(failure)
    const issues = problemIssuesSchema.safeParse(failure).data?.issues
    const retryAfter = response.status === 429 ? response.headers.get('Retry-After') : null
    const seconds = retryAfter !== null && /^\d+$/u.test(retryAfter) ? Number(retryAfter) : undefined
    throw new WrongformApiError(response.status, problem.success ? problem.data.code : 'http.failed',
      problem.success ? problem.data.requestId : undefined, issues,
      seconds !== undefined && Number.isSafeInteger(seconds) ? seconds : undefined)
  }
}

async function openPrivateFile(grant: Promise<Response>, request: typeof globalThis.fetch, signal?: AbortSignal): Promise<Blob> {
  const reply = await grant
  const link = privateFileLinkSchema.safeParse(await reply.json().catch(() => null))
  if (!link.success) throw new WrongformApiError(reply.status, 'http.invalid_response')
  const response = await request(link.data.url, { credentials: 'omit', cache: 'no-store', redirect: 'error', ...(signal && { signal }) })
  if (!response.ok) throw new WrongformApiError(response.status, 'file.not_found')
  return response.blob()
}

async function openImagePreview(result: Promise<Response>, request: typeof globalThis.fetch, signal?: AbortSignal): Promise<Blob> {
  const response = await result
  const mime = response.headers.get('content-type')?.split(';')[0]
  if (mime === 'application/json') return openPrivateFile(Promise.resolve(response), request, signal)
  if (mime !== 'image/png' && mime !== 'image/jpeg' && mime !== 'image/webp') throw new WrongformApiError(response.status, 'http.invalid_response')
  return response.blob()
}

export type RespondentLocator = { readonly token: string } | { readonly tenantSlug: string; readonly slug: string }

export interface StartRespondentInput {
  readonly link: RespondentLocator
  readonly locale?: string
  readonly prefill?: Readonly<Record<string, string>>
  readonly pow?: RespondentProofChallenge & { readonly nonce: number }
}

async function json<T>(response: Promise<Response>, schema: v.Schema<T, unknown, unknown>): Promise<T> {
  const reply = await response
  const parsed = schema.safeParse(await reply.json().catch(() => null))
  if (!parsed.success) throw new WrongformApiError(reply.status, 'http.invalid_response')
  return parsed.data
}

async function revision<T>(response: Promise<Response>, schema: v.Schema<T, unknown, unknown>): Promise<Revision<T>> {
  const reply = await response
  const etag = reply.headers.get('etag')
  if (!etag) throw new WrongformApiError(reply.status, 'http.invalid_response')
  return { value: await json(Promise.resolve(reply), schema), etag }
}

export function createRespondentClient(options: Pick<WrongformClientOptions, 'fetch' | 'baseUrl'> = {}) {
  const send = createWrongformRequest(options)
  const collection = '/api/public/v1/sessions'
  const session = (id: string) => `${collection}/${encodeURIComponent(id)}`
  const bearer = (token: string, headers?: Record<string, string>) => ({ headers: { ...headers, Authorization: 'Bearer ' + token } })
  const receiptDocumentPath = (id: string, submissionId: string) => `${session(id)}/receipts/${encodeURIComponent(submissionId)}/document`
  const action = '/api/public/v1/workflow-action'
  const editing = '/api/public/v1/response-edit'
  return {
    readWorkflowAction(token: string, signal?: AbortSignal): Promise<WorkflowActionContext> {
      return json(send(action, 'GET', undefined, signal, bearer(token)), workflowActionContextSchema)
    },
    async submitWorkflowAction(token: string, input: WorkflowActionInput, signal?: AbortSignal): Promise<void> {
      await send(action, 'POST', input, signal, bearer(token))
    },
    async refreshWorkflowAction(locator: string, signal?: AbortSignal): Promise<void> {
      await send(action + '/refresh', 'POST', {}, signal, bearer(locator))
    },
    tracking(token: string, signal?: AbortSignal): Promise<WorkflowTrackingResponse> {
      return json(send('/api/public/v1/response-status', 'GET', undefined, signal, bearer(token)), workflowTrackingResponseSchema)
    },
    async refreshWorkflowTracking(locator: string, signal?: AbortSignal): Promise<void> {
      await send('/api/public/v1/response-status/refresh', 'POST', {}, signal, bearer(locator))
    },
    async authorizeCorrection(token: string, signal?: AbortSignal): Promise<string> {
      const result = await send(editing + '/authorize', 'POST', {}, signal, bearer(token))
      return v.strictObject({ editToken: v.string().regex(/^[A-Za-z0-9_-]{43}\.[A-Za-z0-9_-]{43}$/u) }).parse(await result.json()).editToken
    },
    async refreshCorrection(locator: string, signal?: AbortSignal): Promise<void> {
      await send(editing + '/refresh', 'POST', {}, signal, bearer(locator))
    },
    async readEdit(token: string, signal?: AbortSignal): Promise<Revision<RespondentEditContext>> {
      const { respondentEditContextSchema } = await import('@wrongform/schema/inbox')
      return revision(send(editing, 'GET', undefined, signal, bearer(token)), respondentEditContextSchema)
    },
    editOptions(token: string, input: {
      readonly path: readonly (string | number)[]
      readonly q: string
      readonly values: Readonly<Record<string, unknown>>
    }, etag: string, signal?: AbortSignal) {
      return json(send(editing + '/options', 'POST', input, signal, bearer(token, { 'If-Match': etag })), respondentOptions)
    },
    validateEditField(token: string, input: {
      readonly path: readonly (string | number)[]
      readonly validatorId: string
      readonly values: Readonly<Record<string, unknown>>
    }, etag: string, signal?: AbortSignal) {
      return json(send(editing + '/remote-validate', 'POST', input, signal, bearer(token, { 'If-Match': etag })), completedRespondentValidation)
    },
    async saveEdit(token: string, values: Readonly<Record<string, unknown>>, etag: string, signal?: AbortSignal) {
      const { respondentEditSavedSchema } = await import('@wrongform/schema/inbox')
      return revision(send(editing, 'PUT', { values }, signal, bearer(token, { 'If-Match': etag })), respondentEditSavedSchema)
    },
    async proofChallenge(link: RespondentLocator, formVersion?: string, signal?: AbortSignal) {
      const headers = { ...(formVersion && { 'X-WF-Form-Version': formVersion }),
        ...('token' in link && { Authorization: `Bearer ${link.token}` }) }
      const search = 'token' in link ? '' : `?${new URLSearchParams({ tenantSlug: link.tenantSlug, slug: link.slug })}`
      const result = await send('/api/public/v1/pow/challenge' + search, 'GET', undefined, signal, { headers })
      return respondentProofChallenge.parse(await result.json())
    },
    async start(input: StartRespondentInput, formVersion?: string, signal?: AbortSignal) {
      const result = await send(collection, 'POST', input, signal, formVersion ? { headers: { 'X-WF-Form-Version': formVersion } } : {})
      return startedRespondent.parse(await result.json())
    },
    async recordAnalytics(id: string, token: string, events: readonly RespondentAnalyticsEvent[], keepalive = false) {
      await send(session(id) + '/events', 'POST', { events }, undefined, { ...bearer(token), keepalive })
    },
    async sendVerification(id: string, token: string, channel: VerificationChannel, value: string, signal?: AbortSignal) {
      await send(session(id) + '/verify/' + channel + '/start', 'POST', { value }, signal, bearer(token))
    },
    async checkVerification(id: string, token: string, channel: VerificationChannel, code: string, signal?: AbortSignal) {
      const result = await send(session(id) + '/verify/' + channel + '/check', 'POST', { code }, signal, bearer(token))
      return respondentVerification.parse(await result.json())
    },
    async sendResumeLink(id: string, token: string, email: string, signal?: AbortSignal) {
      await send(session(id) + '/resume-link', 'POST', { email }, signal, bearer(token))
    },
    async refreshResumeLink(locator: string, signal?: AbortSignal) {
      await send(collection + '/resume/refresh', 'POST', { locator }, signal)
    },
    async resume(token: string, signal?: AbortSignal) {
      return startedRespondent.parse(await (await send(collection + '/resume', 'POST', { token }, signal)).json())
    },
    async read(id: string, token: string, signal?: AbortSignal) {
      return respondentBootstrap.parse(await (await send(session(id), 'GET', undefined, signal, bearer(token))).json())
    },
    previewMedia(id: string, token: string, fileId: string, signal?: AbortSignal) {
      const path = `${session(id)}/media/${encodeURIComponent(fileId)}/url`
      return openImagePreview(send(path, 'GET', undefined, signal, bearer(token, { 'X-WF-Media-Transport': 'stream' })),
        options.fetch ?? globalThis.fetch, signal)
    },
    async validateRemote(id: string, token: string, input: {
      readonly validatorId: string
      readonly path: readonly (string | number)[]
      readonly params: Readonly<Record<string, unknown>>
    }, signal?: AbortSignal) {
      const result = await send(session(id) + '/remote-validate', 'POST', input, signal, bearer(token))
      return completedRespondentValidation.parse(await result.json())
    },
    async readOptions(id: string, token: string, sourceId: string, path: readonly (string | number)[],
      params: Readonly<Record<string, unknown>>, signal?: AbortSignal) {
      const source = sourceId.split('/').map(encodeURIComponent).join('/')
      const result = await send(session(id) + '/data-sources/' + source, 'POST', { path, params }, signal, bearer(token))
      return respondentOptions.parse(await result.json())
    },
    async searchDatasetOptions(id: string, token: string, input: {
      readonly path: readonly (string | number)[]
      readonly q: string
      readonly values: Readonly<Record<string, unknown>>
    }, signal?: AbortSignal) {
      const result = await send(session(id) + '/data-sources/core/dataset', 'POST', input, signal, bearer(token))
      return respondentOptions.parse(await result.json())
    },
    async setLocale(id: string, token: string, locale: string, signal?: AbortSignal) {
      const result = await send(session(id) + '/locale', 'PATCH', { locale }, signal, bearer(token))
      return respondentBootstrap.parse(await result.json())
    },
    async submit(id: string, token: string, input: RespondentSubmissionInput, key?: string, signal?: AbortSignal) {
      const headers = { ...bearer(token).headers, ...(key && { 'Idempotency-Key': key }) }
      const result = await send(session(id) + '/submit', 'POST', input, signal, { headers })
      const parsed = respondentSubmissionReceipt.safeParse(await result.json().catch(() => null))
      if (!parsed.success) throw new WrongformApiError(result.status, 'http.invalid_response')
      return parsed.data
    },
    createPaymentIntent(id: string, token: string, values: RespondentSubmissionInput['values'], signal?: AbortSignal) {
      return json(send(session(id) + '/payments/intent', 'POST', { values }, signal, bearer(token)), respondentPaymentIntent)
    },
    async receiptDocument(id: string, token: string, submissionId: string, signal?: AbortSignal) {
      const { respondentReceiptDocumentSchema } = await import('@wrongform/schema/inbox')
      const headers = { ...bearer(token).headers, 'X-WF-Receipt-Transport': 'header' }
      return json(send(receiptDocumentPath(id, submissionId), 'GET', undefined, signal, { headers }), respondentReceiptDocumentSchema)
    },
    async downloadReceiptDocument(id: string, token: string, submissionId: string, url: string, signal?: AbortSignal) {
      const path = receiptDocumentPath(id, submissionId) + '/download'
      const headerTransport = url.startsWith(path + '#')
      if (!headerTransport && !url.startsWith(path + '?')) throw new WrongformApiError(0, 'http.invalid_response')
      const search = new URLSearchParams(url.slice(path.length + 1))
      const [exp] = search.getAll('exp')
      const [sig] = search.getAll('sig')
      if (search.size !== 2 || !exp || !sig) throw new WrongformApiError(0, 'http.invalid_response')
      const grant = new URLSearchParams({ exp, sig }).toString()
      const headers = { ...bearer(token).headers, Accept: 'application/pdf', ...(headerTransport && { 'X-WF-Receipt-Grant': grant }) }
      const response = await send(headerTransport ? path : path + '?' + grant, 'GET', undefined, signal, { headers })
      if (response.headers.get('content-type')?.split(';')[0] !== 'application/pdf') {
        throw new WrongformApiError(response.status, 'http.invalid_response')
      }
      return response.blob()
    },
    async saveDraft(id: string, token: string, draft: RespondentDraft, signal?: AbortSignal,
      { keepalive = false }: { readonly keepalive?: boolean } = {}) {
      await send(session(id) + '/draft', 'PUT', draft, signal, { ...bearer(token), keepalive })
    },
  }
}

function createPasskeyClient(send: ReturnType<typeof createWrongformRequest>) {
  return {
    beginPasswordRecoveryPasskey: (email: string): Promise<PasskeyAuthenticationOptions> =>
      json(send('/auth/password-recovery/passkey', 'POST', { email }), passkeyAuthenticationOptionsSchema),
    beginPasswordRecoveryEmailMfa: (challenge: string): Promise<PasskeyAuthenticationOptions> =>
      json(send('/auth/password-recovery/email/passkey', 'POST', { challenge }), passkeyAuthenticationOptionsSchema),
    beginPasskeySignIn: (): Promise<PasskeyAuthenticationOptions> => json(send('/auth/passkey/options', 'POST'), passkeyAuthenticationOptionsSchema),
    loginWithPasskey: (input: { readonly challenge: string; readonly response: object }): Promise<v.infer<typeof loginSchema>> =>
      json(send('/auth/passkey', 'POST', input), loginSchema),
    passkeyMfaStatus: (challengeId: string, signal?: AbortSignal): Promise<{ available: boolean }> =>
      json(send('/auth/mfa/passkey?' + new URLSearchParams({ challengeId }), 'GET', undefined, signal), passkeyMfaAvailabilitySchema),
    beginPasskeyMfa: (challengeId: string): Promise<PasskeyAuthenticationOptions> =>
      json(send('/auth/mfa/passkey/options', 'POST', { challengeId }), passkeyAuthenticationOptionsSchema),
    verifyPasskeyMfa: (input: { readonly challengeId: string; readonly challenge: string; readonly response: object }) =>
      json(send('/auth/mfa/passkey', 'POST', input), verifiedSchema),
    listPasskeys: (signal?: AbortSignal): Promise<PasskeyList> => json(send('/me/passkeys', 'GET', undefined, signal), passkeyListSchema),
    beginPasskeyRegistration: (): Promise<PasskeyRegistrationOptions> => json(send('/me/passkeys/options', 'POST'), passkeyRegistrationOptionsSchema),
    registerPasskey: (input: { readonly challenge: string; readonly label: string; readonly response: object }): Promise<PasskeySummary> =>
      json(send('/me/passkeys', 'POST', input), passkeySummarySchema),
    async revokePasskey(id: string) { await send(`/me/passkeys/${encodeURIComponent(id)}`, 'DELETE') },
  }
}

const googleSheetsPath = '/tenant/google-sheets'
const spreadsheetId = v.string().min(1).max(128).regex(/^[A-Za-z0-9_-]+$/u)
const googleSheetsConnection = v.union([
  v.object({ connected: v.literal(true), spreadsheetId }),
  v.object({ connected: v.literal(false), spreadsheetId: v.literal(null) }),
])
const googleSheetsTabs = v.object({
  spreadsheetId, title: v.string(),
  tabs: v.array(v.object({ sheetId: v.number().int().nonnegative(), title: v.string(),
    rowCount: v.number().int().positive(), columnCount: v.number().int().positive() })),
})
const googleSheetsConsent = v.object({
  authorizationUrl: v.string().refine(value => {
    const url = URL.parse(value)
    return url?.origin === 'https://accounts.google.com' && url.pathname === '/o/oauth2/v2/auth' &&
      !url.username && !url.password && !url.hash
  }, 'Expected the Google authorization endpoint.'),
})

const sheetsMappingColumns = { sheetId: v.number().int().nonnegative(), fieldIds: v.array(v.string()) }
const sheetsMapping = v.object({
  ...sheetsMappingColumns, enabled: v.boolean(), spreadsheetId, publicationId: v.string(),
})
const sheetsMappingState = v.object({
  publicationId: v.string().nullable(), spreadsheetId: spreadsheetId.nullable(), active: v.boolean(),
  mapping: sheetsMapping.nullable(), fields: v.array(v.object({ id: v.string(), key: v.string(), label: v.record(v.string()) })),
})
export type GoogleSheetsMapping = v.infer<typeof sheetsMappingState>
export type GoogleSheetsMappingUpdate = { readonly enabled: false } |
  { readonly enabled: true; readonly sheetId: number; readonly fieldIds: readonly string[] }

function createGoogleSheetsClient(send: ReturnType<typeof createWrongformRequest>) {
  return {
    googleSheetsConnection: (signal?: AbortSignal) => json(send(googleSheetsPath, 'GET', undefined, signal), googleSheetsConnection),
    authorizeGoogleSheets: (spreadsheetId: string, signal?: AbortSignal) =>
      json(send(googleSheetsPath + '/authorize', 'POST', { spreadsheetId }, signal), googleSheetsConsent),
    googleSheetsTabs: (signal?: AbortSignal) => json(send(googleSheetsPath + '/tabs', 'GET', undefined, signal), googleSheetsTabs),
    formGoogleSheetsMapping: (id: string, signal?: AbortSignal) =>
      revision(send(resource('/forms', id) + '/google-sheets', 'GET', undefined, signal), sheetsMappingState),
    saveFormGoogleSheetsMapping: (id: string, input: GoogleSheetsMappingUpdate, etag: string) =>
      revision(send(resource('/forms', id) + '/google-sheets', 'PUT', input, undefined, { headers: { 'If-Match': etag } }), sheetsMappingState),
  }
}

function createOidcManagementClient(send: ReturnType<typeof createWrongformRequest>) {
  const collection = '/tenant/oidc-providers'
  const item = (id: string) => `${collection}/${encodeURIComponent(id)}`
  return {
    oidcProviderOptions: (signal?: AbortSignal) => json(send('/tenant/oidc-provider-options', 'GET', undefined, signal), oidcProviderOptions),
    oidcProviders: (cursor?: string | null, signal?: AbortSignal) =>
      json(send(withCursor(collection, cursor), 'GET', undefined, signal), oidcProviderSettingsPage),
    oidcProviderRevision: (id: string, signal?: AbortSignal) =>
      revision(send(item(id), 'GET', undefined, signal), oidcProviderSettings),
    createOidcProvider: (input: OidcProviderInput) =>
      revision(send(collection, 'POST', input), oidcProviderSettings),
    updateOidcProvider: (id: string, input: Partial<OidcProviderInput> & { readonly enabled?: boolean }, etag: string) =>
      revision(send(item(id), 'PATCH', input, undefined, { headers: { 'If-Match': etag } }), oidcProviderSettings),
  }
}

function createSamlManagementClient(send: ReturnType<typeof createWrongformRequest>) {
  const collection = '/tenant/saml-providers'
  const item = (id: string) => `${collection}/${encodeURIComponent(id)}`
  return {
    readSamlProviderMetadata: (input: { readonly source: 'url'; readonly url: string } | { readonly source: 'xml'; readonly xml: string }) =>
      json(send('/tenant/saml-provider-metadata', 'POST', input), samlProviderMetadata),
    samlProviders: (cursor?: string | null, signal?: AbortSignal) =>
      json(send(withCursor(collection, cursor), 'GET', undefined, signal), samlProviderSettingsPage),
    samlProviderRevision: (id: string, signal?: AbortSignal) =>
      revision(send(item(id), 'GET', undefined, signal), samlProviderSettings),
    createSamlProvider: (input: SamlProviderInput) =>
      revision(send(collection, 'POST', input), samlProviderSettings),
    updateSamlProvider: (id: string, input: Partial<SamlProviderInput> & { readonly enabled?: boolean; readonly portalLoginEnabled?: boolean }, etag: string) =>
      revision(send(item(id), 'PATCH', input, undefined, { headers: { 'If-Match': etag } }), samlProviderSettings),
    samlSignInProviders: (tenant: string, signal?: AbortSignal) =>
      json(send('/auth/saml/providers?' + new URLSearchParams({ tenant }), 'GET', undefined, signal), samlSignInProviders),
    startSamlSignIn: (id: string, tenant: string, returnTo: string) =>
      json(send(`/auth/saml/${encodeURIComponent(id)}/start`, 'POST', { tenant, returnTo }), organizationSignInRedirect),
  }
}

function createScimManagementClient(send: ReturnType<typeof createWrongformRequest>) {
  const collection = '/tenant/scim-credentials'
  const groups = '/tenant/scim-groups'
  const mapping = '/tenant/scim-role-mapping'
  return {
    scimCredentials: (cursor?: string | null, signal?: AbortSignal) =>
      json(send(withCursor(collection, cursor), 'GET', undefined, signal), scimCredentialsSchema),
    createScimCredential: (input: { readonly name: string; readonly expiresAt?: string }, key: string) =>
      json(send(collection, 'POST', input, undefined, { headers: { 'Idempotency-Key': key } }), issuedScimCredentialSchema),
    scimGroupOptions: (cursor?: string | null, signal?: AbortSignal, q = '') =>
      json(send(withCursor(q ? groups + '?' + new URLSearchParams({ q }) : groups, cursor), 'GET', undefined, signal), scimGroupOptionsSchema),
    scimGroupOption: (id: string, signal?: AbortSignal) =>
      json(send(`${groups}/${encodeURIComponent(id)}`, 'GET', undefined, signal), scimGroupOptionSchema),
    scimRoleOptions: (cursor?: string | null, signal?: AbortSignal) =>
      json(send(withCursor('/tenant/scim-role-options', cursor), 'GET', undefined, signal), scimRoleOptionsSchema),
    scimRoleMapping: (signal?: AbortSignal) => revision(send(mapping, 'GET', undefined, signal), scimRoleMappingSchema),
    updateScimRoleMapping: (configuration: ScimRoleMapping, etag: string) =>
      revision(send(mapping, 'PUT', configuration, undefined, { headers: { 'If-Match': etag } }), scimRoleMappingSchema),
    async revokeScimCredential(id: string) { await send(`${collection}/${encodeURIComponent(id)}`, 'DELETE') },
  }
}

function createTenantScriptClient(send: ReturnType<typeof createWrongformRequest>) {
  const collection = '/tenant/scripts'
  const item = (id: string) => collection + '/' + encodeURIComponent(id)
  const versions = (id: string) => item(id) + '/versions'
  return {
    tenantScripts: (cursor?: string | null, signal?: AbortSignal) =>
      json(send(withCursor(collection, cursor), 'GET', undefined, signal), tenantScriptsPage),
    tenantScript: (id: string, signal?: AbortSignal) =>
      revision(send(item(id), 'GET', undefined, signal), tenantScriptDetail),
    previewTenantScript: (input: TenantScriptPreview): Promise<TenantScriptPreviewResult> =>
      json(send(collection + '/preview', 'POST', input), tenantScriptPreviewResult),
    createTenantScript: (input: TenantScriptInput, key: string) =>
      revision(send(collection, 'POST', input, undefined, { headers: { 'Idempotency-Key': key } }), tenantScriptSummary),
    tenantScriptVersions: (id: string, cursor?: string | null, signal?: AbortSignal) =>
      json(send(withCursor(versions(id), cursor), 'GET', undefined, signal), tenantScriptVersionsPage),
    tenantScriptVersion: (id: string, version: number, signal?: AbortSignal) =>
      json(send(versions(id) + '/' + encodeURIComponent(version), 'GET', undefined, signal), tenantScriptVersion),
    appendTenantScriptVersion: (id: string, source: string, etag: string) =>
      revision(send(versions(id), 'POST', { source }, undefined, { headers: { 'If-Match': etag } }), tenantScriptSummary),
    activateTenantScriptVersion: (id: string, version: number, etag: string) =>
      revision(send(item(id) + '/activation', 'POST', { version }, undefined, { headers: { 'If-Match': etag } }), tenantScriptSummary),
  }
}

function createTenantSecuritySettingsClient(send: ReturnType<typeof createWrongformRequest>) {
  return {
    memberSessions: (id: string, cursor?: string | null, signal?: AbortSignal) =>
      json(send(withCursor(`/members/${encodeURIComponent(id)}/sessions`, cursor), 'GET', undefined, signal), memberSessionsSchema),
    async revokeMemberSessions(id: string) {
      await send(`/members/${encodeURIComponent(id)}/sessions`, 'DELETE')
    },
    async revokeOrganizationMemberSessions() {
      await send('/tenant/sessions', 'DELETE')
    },
    async revokeMemberSession(id: string, session: string) {
      await send(`/members/${encodeURIComponent(id)}/sessions/${encodeURIComponent(session)}`, 'DELETE')
    },
    tenantApiKeyPolicy: (signal?: AbortSignal) =>
      revision(send('/tenant/api-key-policy', 'GET', undefined, signal), tenantApiKeyPolicySchema),
    updateTenantApiKeyPolicy: (maxDays: number | null, etag: string) =>
      revision(send('/tenant/api-key-policy', 'PUT', { maxDays }, undefined, { headers: { 'If-Match': etag } }), tenantApiKeyPolicySchema),
    tenantSsoPolicy: (signal?: AbortSignal) =>
      revision(send('/tenant/sso-policy', 'GET', undefined, signal), tenantSsoPolicySchema),
    updateTenantSsoPolicy: (required: boolean, etag: string) =>
      revision(send('/tenant/sso-policy', 'PUT', { required }, undefined, { headers: { 'If-Match': etag } }), tenantSsoPolicySchema),
    tenantMfaPolicy: (signal?: AbortSignal): Promise<Revision<TenantMfaPolicy>> =>
      revision(send('/tenant/mfa-policy', 'GET', undefined, signal), tenantMfaPolicy),
    updateTenantMfaPolicy: (value: TenantMfaInput, etag: string): Promise<Revision<TenantMfaPolicy>> =>
      revision(send('/tenant/mfa-policy', 'PUT', value, undefined, { headers: { 'If-Match': etag } }), tenantMfaPolicy),
    tenantMfaRoleOptions: (cursor?: string | null, signal?: AbortSignal) =>
      json(send(withCursor('/tenant/mfa-role-options', cursor), 'GET', undefined, signal), tenantMfaRoleOptions),
    tenantSessionPolicy: (signal?: AbortSignal): Promise<Revision<TenantSessionPolicy>> =>
      revision(send('/tenant/session-policy', 'GET', undefined, signal), tenantSessionPolicy),
    updateTenantSessionPolicy: (hours: number | null, etag: string): Promise<Revision<TenantSessionPolicy>> =>
      revision(send('/tenant/session-policy', 'PUT', { hours }, undefined, { headers: { 'If-Match': etag } }), tenantSessionPolicy),
    tenantSessionIdlePolicy: (signal?: AbortSignal): Promise<Revision<TenantSessionIdlePolicy>> =>
      revision(send('/tenant/session-policy/idle', 'GET', undefined, signal), tenantSessionIdlePolicy),
    updateTenantSessionIdlePolicy: (minutes: number | null, etag: string): Promise<Revision<TenantSessionIdlePolicy>> =>
      revision(send('/tenant/session-policy/idle', 'PUT', { minutes }, undefined, { headers: { 'If-Match': etag } }), tenantSessionIdlePolicy),
    tenantPasswordPolicy: (signal?: AbortSignal): Promise<Revision<TenantPasswordPolicy>> =>
      revision(send('/tenant/password-policy', 'GET', undefined, signal), tenantPasswordPolicy),
    updateTenantPasswordPolicy: (minLength: number, etag: string, clearLegacyBreachRequirement = false): Promise<Revision<TenantPasswordPolicy>> =>
      revision(send('/tenant/password-policy', 'PUT', { minLength, ...(clearLegacyBreachRequirement && { clearLegacyBreachRequirement: true }) },
        undefined, { headers: { 'If-Match': etag } }), tenantPasswordPolicy),
    checkTenantResponseKey: (): Promise<TenantResponseKeyCheck> =>
      json(send('/tenant/response-encryption/check', 'POST'), tenantResponseKeyCheck),
    initializeTenantResponseKey: (): Promise<TenantResponseKeyCheck> =>
      json(send('/tenant/response-encryption/initialize', 'POST'), tenantResponseKeyCheck),
    tenantNetworkPolicy: (signal?: AbortSignal) =>
      revision(send('/tenant/network-policy', 'GET', undefined, signal), tenantNetworkPolicySchema),
    updateTenantNetworkPolicy: (ipAllowlist: readonly string[], etag: string) =>
      revision(send('/tenant/network-policy', 'PUT', { ipAllowlist }, undefined, { headers: { 'If-Match': etag } }), tenantNetworkPolicySchema),
  }
}

function createLegalHoldClient(send: ReturnType<typeof createWrongformRequest>) {
  const path = '/tenant/legal-holds'
  const detail = (id: string) => path + '/' + encodeURIComponent(id)
  return {
    legalHolds(status: LegalHoldStatus, cursor?: string | null, signal?: AbortSignal): Promise<LegalHoldPage> {
      const query = new URLSearchParams({ status, ...(cursor && { cursor }) })
      return json(send(path + '?' + query, 'GET', undefined, signal), legalHoldPage)
    },
    createLegalHold(input: CreateLegalHold, key: string, signal?: AbortSignal): Promise<Revision<LegalHold>> {
      return revision(send(path, 'POST', input, signal, { headers: { 'Idempotency-Key': key } }), legalHoldSummary)
    },
    legalHold(id: string, signal?: AbortSignal): Promise<Revision<LegalHoldDetail>> {
      return revision(send(detail(id), 'GET', undefined, signal), legalHoldDetail)
    },
    releaseLegalHold(id: string, etag: string, signal?: AbortSignal): Promise<Revision<LegalHold>> {
      return revision(send(detail(id) + '/release', 'POST', undefined, signal,
        { headers: { 'If-Match': etag } }), legalHoldSummary)
    },
  }
}

function createTenantRetentionPolicyClient(send: ReturnType<typeof createWrongformRequest>) {
  const path = '/tenant/retention-policy'
  return {
    tenantRetentionPolicy(signal?: AbortSignal): Promise<Revision<TenantRetentionPolicy>> {
      return revision(send(path, 'GET', undefined, signal), tenantRetentionPolicy)
    },
    updateTenantRetentionPolicy(minimumDays: number | null, etag: string): Promise<Revision<TenantRetentionPolicy>> {
      return revision(send(path, 'PUT', { minimumDays }, undefined, { headers: { 'If-Match': etag } }), tenantRetentionPolicy)
    },
  }
}

function createFormEditorClient(send: ReturnType<typeof createWrongformRequest>) {
  const formPath = (id: string) => '/forms/' + encodeURIComponent(id)
  return {
    draftPreviewFunctions: (formId: string, rev: number, signal?: AbortSignal): Promise<DraftPreviewFunctions> =>
      json(send(`${formPath(formId)}/draft/preview-functions?rev=${rev}`, 'GET', undefined, signal), draftPreviewFunctionsSchema),
    submissionEditFunctions(formId: string, id: string, versionId: string, signal?: AbortSignal): Promise<SubmissionEditFunctions> {
      const path = `${formPath(formId)}/submissions/${encodeURIComponent(id)}/edit-functions?version=${encodeURIComponent(versionId)}`
      return json(send(path, 'GET', undefined, signal), submissionEditFunctionsSchema)
    },
    async draftPrintPreview(formId: string, input: import('@wrongform/schema/inbox').DraftPrintPreviewInput, signal?: AbortSignal) {
      const { draftPrintPreviewResult } = await import('@wrongform/schema/inbox')
      return json(send(`${formPath(formId)}/draft/print-preview`, 'POST', input, signal), draftPrintPreviewResult)
    },
  }
}

function createAccountSecurityClient(send: ReturnType<typeof createWrongformRequest>) {
  return {
    accountPassword: (signal?: AbortSignal) => json(send('/me/password', 'GET', undefined, signal), accountPasswordSchema),
    async changeAccountPassword(currentPassword: string, newPassword: string, options?: { readonly revokeOtherSessions?: boolean }) {
      await send('/me/password', 'POST', {
        currentPassword, newPassword, ...(options?.revokeOtherSessions && { revokeOtherSessions: true }),
      })
    },
    accountSessions: (cursor?: string | null, signal?: AbortSignal) =>
      json(send(withCursor('/me/sessions', cursor), 'GET', undefined, signal), accountSessionsSchema),
    async revokeAccountSession(id: string) { await send(`/me/sessions/${encodeURIComponent(id)}`, 'DELETE') },
    async revokeAccountSessions() { await send('/me/sessions', 'DELETE') },
  }
}

function createWorkflowDesignClient(send: ReturnType<typeof createWrongformRequest>) {
  const formWorkflows = (formId: string) => `${resource('/forms', formId)}/workflows`
  const workflowVersions = (formId: string, workflowId: string) => `${resource(formWorkflows(formId), workflowId)}/versions`
  return {
    formWorkflowCatalogue: (formId: string, signal?: AbortSignal): Promise<WorkflowStepCatalogue> =>
      json(send(resource('/forms', formId) + '/workflow-steps', 'GET', undefined, signal), workflowStepCatalogueSchema),
    async findWorkflowMembers(formId: string, query: string, selected: string, signal?: AbortSignal): Promise<{ items: SubmissionAssignee[] }> {
      const params = new URLSearchParams({ q: query.trim().slice(0, 120) })
      if (/^usr_[0-9A-HJKMNP-TV-Z]{26}$/u.test(selected)) params.set('selected', selected)
      const { submissionAssigneesPageSchema } = await import('@wrongform/schema/inbox')
      return json(send(resource('/forms', formId) + '/workflow-members?' + params, 'GET', undefined, signal),
        submissionAssigneesPageSchema.pick({ items: true }))
    },
    formWorkflows: (formId: string, cursor?: string | null, signal?: AbortSignal): Promise<WorkflowList> =>
      json(send(withCursor(formWorkflows(formId), cursor), 'GET', undefined, signal), workflowListSchema),
    formWorkflow: (formId: string, workflowId: string, signal?: AbortSignal): Promise<Revision<WorkflowDraft>> =>
      revision(send(resource(formWorkflows(formId), workflowId), 'GET', undefined, signal), workflowDraftSchema),
    formWorkflowVersions: (formId: string, workflowId: string, cursor?: string | null, signal?: AbortSignal): Promise<WorkflowVersionList> =>
      json(send(withCursor(workflowVersions(formId, workflowId), cursor), 'GET', undefined, signal), workflowVersionListSchema),
    formWorkflowVersion: (formId: string, workflowId: string, version: number, signal?: AbortSignal): Promise<WorkflowVersionDetail> =>
      json(send(resource(workflowVersions(formId, workflowId), String(version)), 'GET', undefined, signal), workflowVersionDetailSchema),
    simulateFormWorkflow: (formId: string, input: WorkflowSimulationInput, signal?: AbortSignal): Promise<WorkflowSimulationResult> =>
      json(send(resource('/forms', formId) + '/workflow-simulation', 'POST', workflowSimulationInputSchema.parse(input), signal), workflowSimulationResultSchema),
    createFormWorkflow: (formId: string, name: string, key: string, signal?: AbortSignal): Promise<Revision<WorkflowDraft>> =>
      revision(send(formWorkflows(formId), 'POST', { name }, signal, { headers: { 'Idempotency-Key': key } }), workflowDraftSchema),
    publishFormWorkflow: (formId: string, workflowId: string, etag: string, signal?: AbortSignal): Promise<Revision<WorkflowDraft>> =>
      revision(send(resource(formWorkflows(formId), workflowId) + '/publish', 'POST', {}, signal, { headers: { 'If-Match': etag } }), workflowDraftSchema),
    archiveFormWorkflow: (formId: string, workflowId: string, etag: string, signal?: AbortSignal): Promise<Revision<WorkflowDraft>> =>
      revision(send(resource(formWorkflows(formId), workflowId), 'DELETE', undefined, signal, { headers: { 'If-Match': etag } }), workflowDraftSchema),
    saveFormWorkflow: (formId: string, workflowId: string, input: { readonly name: string; readonly draft: WorkflowDefinition },
      etag: string, signal?: AbortSignal): Promise<Revision<WorkflowDraft>> =>
      revision(send(resource(formWorkflows(formId), workflowId), 'PUT', input, signal, { headers: { 'If-Match': etag } }), workflowDraftSchema),
  }
}

function createDashboardClient(send: ReturnType<typeof createWrongformRequest>) {
  const schedule = (id: string) => resource('/dashboards', id) + '/schedule'
  return {
    dashboardReportSchedule: (id: string, signal?: AbortSignal): Promise<Revision<DashboardReportScheduleState>> =>
      revision(send(schedule(id), 'GET', undefined, signal), dashboardReportScheduleStateSchema),
    updateDashboardReportSchedule: (id: string, input: DashboardReportSchedule, etag: string, signal?: AbortSignal):
      Promise<Revision<DashboardReportScheduleState>> => revision(send(schedule(id), 'PUT', input, signal, {
        headers: { 'If-Match': etag },
      }), dashboardReportScheduleStateSchema),
    dashboardReportRecipients: (id: string, kind: DashboardReportRecipientKind, q = '', cursor?: string | null, signal?: AbortSignal) =>
      json(send(withCursor(schedule(id) + '/recipients?' + new URLSearchParams({ kind, ...(q && { q }) }), cursor), 'GET', undefined, signal),
        dashboardReportRecipientsSchema),
    dashboardWidgetTypes: (signal?: AbortSignal) =>
      json(send('/dashboards/widget-types', 'GET', undefined, signal), dashboardWidgetTypesSchema),
    dashboardWidget: (id: string, widgetId: string, signal?: AbortSignal): Promise<DashboardWidgetResult> =>
      json(send(resource(resource('/dashboards', id) + '/widgets', widgetId), 'GET', undefined, signal), dashboardWidgetResultSchema),
    dashboardScopeOptions: (kind: DashboardScopeKind, cursor?: string | null, signal?: AbortSignal): Promise<DashboardScopeOptions> =>
      json(send(withCursor('/dashboards/options?' + new URLSearchParams({ kind }), cursor), 'GET', undefined, signal), dashboardScopeOptionsSchema),
    dashboards: (cursor?: string | null, signal?: AbortSignal): Promise<DashboardsPage> =>
      json(send(withCursor('/dashboards', cursor), 'GET', undefined, signal), dashboardsPageSchema),
    dashboard: (id: string, signal?: AbortSignal): Promise<Revision<Dashboard>> =>
      revision(send(resource('/dashboards', id), 'GET', undefined, signal), dashboardSchema),
    createDashboard: (input: DashboardDefinition, key: string, signal?: AbortSignal): Promise<Revision<Dashboard>> =>
      revision(send('/dashboards', 'POST', input, signal, { headers: { 'Idempotency-Key': key } }), dashboardSchema),
    updateDashboard: (id: string, input: DashboardDefinition, etag: string, signal?: AbortSignal): Promise<Revision<Dashboard>> =>
      revision(send(resource('/dashboards', id), 'PATCH', input, signal, { headers: { 'If-Match': etag } }), dashboardSchema),
  }
}

function createManagementClient(options: WrongformClientOptions, send: ReturnType<typeof createWrongformRequest>) {

  function create<T>(path: string, schema: v.Schema<T, unknown, unknown>, input: object, key?: string, signal?: AbortSignal) {
    return json(send(path, 'POST', input, signal, key ? { headers: { 'Idempotency-Key': key } } : undefined), schema)
  }

  function update<T>(path: string, schema: v.Schema<T, unknown, unknown>, input: object, etag: string, signal?: AbortSignal) {
    return revision(send(path, 'PATCH', input, signal, { headers: { 'If-Match': etag } }), schema)
  }

  async function remove(path: string, etag?: string, signal?: AbortSignal) {
    await send(path, 'DELETE', undefined, signal, etag ? { headers: { 'If-Match': etag } } : undefined)
  }

  const mediaPath = (collection: '/forms' | '/themes', id: string) => `${resource(collection, id)}/media`
  const listMedia = (path: string, cursor?: string | null, signal?: AbortSignal) =>
    json(send(withCursor(path, cursor), 'GET', undefined, signal), formMediaPageSchema)
  const uploadMedia = (path: string, file: File, key: string, signal?: AbortSignal) =>
    json(send(path, 'POST', undefined, signal, { body: file,
      headers: { 'Content-Type': file.type || 'application/octet-stream', 'X-WF-Filename': encodeURIComponent(file.name), 'Idempotency-Key': key } }),
    formMediaUploadSchema)
  const previewMedia = (path: string, fileId: string, signal?: AbortSignal) =>
    openImagePreview(send(resource(path, fileId) + '/url', 'GET', undefined, signal, { headers: { 'X-WF-Media-Transport': 'stream' } }),
      options.fetch ?? globalThis.fetch, signal)
  const savedViews = (formId: string) => `${resource('/forms', formId)}/views`
  const pdfSources = (formId: string) => `${resource('/forms', formId)}/draft/pdf-sources`
  const formExports = (formId: string) => `${resource('/forms', formId)}/exports`
  const formExportSchedules = (formId: string) => `${resource('/forms', formId)}/export-schedules`
  async function exportLink(path: string, schema: v.Schema<{ url: string; expiresAt: string }, unknown, unknown>, signal?: AbortSignal) {
    const link = await json(send(path + '/url', 'GET', undefined, signal), schema)
    if (!link.url.startsWith(`/api/v1${path}/download?`)) throw new WrongformApiError(200, 'http.invalid_response')
    return link
  }
  async function responseExportLink(id: string, signal?: AbortSignal) {
    const { responseExportLinkSchema } = await import('@wrongform/schema/inbox')
    return exportLink(resource('/exports', id), responseExportLinkSchema, signal)
  }
  const privacyExportLink = (id: string, signal?: AbortSignal) => exportLink(resource('/gdpr-requests', id), privacyExportLinkSchema, signal)
  const downloadExport = (url: string, signal?: AbortSignal) =>
    send(url.slice('/api/v1'.length), 'GET', undefined, signal, { headers: { Accept: 'application/octet-stream' } })
  async function downloadContent(path: string, legacyLink: () => Promise<{ url: string }>, signal?: AbortSignal) {
    try {
      return await send(path + '/content', 'GET', undefined, signal, { headers: { Accept: 'application/octet-stream' } })
    } catch (error) {
      if (!(error instanceof WrongformApiError) || error.status !== 404 || error.code !== 'http.not_found') throw error
      const { url } = await legacyLink()
      return downloadExport(url, signal)
    }
  }
  const inboxActions = (formId: string) => `${resource('/forms', formId)}/inbox-actions`
  const formLinks = (formId: string) => `${resource('/forms', formId)}/links`
  const webhookDeliveries = (id: string) => `${resource('/webhooks', id)}/deliveries`
  const digitizeSources = (workspaceId: string) => `${resource('/workspaces', workspaceId)}/ai/digitize/sources`
  const grants = (workspaceId: string) => `${resource('/workspaces', workspaceId)}/grants`
  const formChat = (id: string, thread?: string) => {
    const path = `${resource('/forms', id)}/ai/chat`
    return thread ? `${path}?${new URLSearchParams({ thread })}` : path
  }
  const platformTenants = '/api/platform/v1/tenants'
  const ownerInvitation = (id: string) => `${resource(platformTenants, id)}/owner-invitation`
  const platformPlans = '/api/platform/v1/plans'
  const platformPricing = '/api/platform/v1/ai/pricing'
  const platformAiUsage = '/api/platform/v1/ai/usage'
  const platformPlugins = '/api/platform/v1/plugins'
  const platformJobs = '/api/platform/v1/jobs'
  const jobsPage = (view: 'queues' | 'dead', cursor: string | null | undefined) =>
    `${platformJobs}?${new URLSearchParams({ view, ...(cursor && { cursor }) })}`
  const { member, role, workspace, grant } = managementSchemas

  return {
    profile: (signal?: AbortSignal) => json(send('/me', 'GET', undefined, signal), profileSchema),
    async setupStatus(signal?: AbortSignal): Promise<v.infer<typeof setupStatusSchema>> {
      const response = await send('/setup?defaults=1', 'GET', undefined, signal, { acceptStatus: 404 })
      return response.status === 404 ? { required: false } : json(Promise.resolve(response), setupStatusSchema)
    },
    async createFirstAdministrator(key: string,
      input: {
        readonly name: string
        readonly email: string
        readonly password: string
        readonly publicUrl?: string
        readonly smtp?: { readonly url: string; readonly from: string }
      }) {
      await send('/setup', 'POST', input, undefined, { headers: { 'X-WF-Setup-Key': key } })
    },
    authProviders: (signal?: AbortSignal) => json(send('/auth/providers', 'GET', undefined, signal), authProvidersSchema),
    organizationSignInProviders: (tenant: string, signal?: AbortSignal) =>
      json(send('/auth/oidc/providers?' + new URLSearchParams({ tenant }), 'GET', undefined, signal), organizationSignInProviders),
    startOrganizationSignIn: (id: string, tenant: string, returnTo: string) =>
      json(send(`/auth/oidc/${encodeURIComponent(id)}/start`, 'POST', { tenant, returnTo }), organizationSignInRedirect),
    reauthenticateWorkAccount: (method: 'oidc' | 'saml') =>
      json(send(`/auth/${encodeURIComponent(method)}/reauthenticate`, 'POST'), organizationSignInRedirect),
    login: (email: string, password: string) => json(send('/auth/login', 'POST', { email, password }), loginSchema),
    verifyTotp: (challengeId: string, response: string) => json(send('/auth/mfa/verify', 'POST', { challengeId, method: 'totp', response }), verifiedSchema),
    totpStatus: (signal?: AbortSignal) => json(send('/me/totp?includeRemoval=1', 'GET', undefined, signal), totpStatusSchema),
    beginTotp: () => json(send('/auth/mfa/totp/setup', 'POST'), totpSchema),
    confirmTotp: (code: string) => json(send('/auth/mfa/totp/confirm', 'POST', { code }), recoverySchema),
    async removeTotp(code: string) { await send('/me/totp', 'DELETE', { code }) },
    async requestMagicLink(email: string, destination?: 'organization' | 'platform') {
      await send('/auth/magic-link', 'POST', { email, ...(destination && { destination }) })
    },
    async requestPasswordRecoveryEmail(email: string) { await send('/auth/password-recovery/email', 'POST', { email }) },
    async completePasswordRecovery(input: { readonly method: 'email' | 'passkey'; readonly challenge: string;
      readonly newPassword: string; readonly passkey?: object; readonly totp?: string }) {
      await send('/auth/password-recovery/complete', 'POST', input)
    },
    async acceptInvitation(token: string) { await send(`/invitations/${encodeURIComponent(token)}/accept`, 'POST') },
    async selectTenant(tenantId: string) { await send('/session/switch-tenant', 'POST', { tenantId }) },
    async logout() { await send('/auth/logout', 'POST') },
    tenant: (signal?: AbortSignal) => json(send('/tenant', 'GET', undefined, signal), tenantSchema),
    tenantRevision: (signal?: AbortSignal) => revision(send('/tenant', 'GET', undefined, signal), tenantSchema),
    updateTenant: (input: TenantSettingsPatch, etag: string) => update('/tenant', tenantSchema, input, etag),
    tenantSmtpSettings: (signal?: AbortSignal) => revision(send('/tenant/notifications/smtp', 'GET', undefined, signal), tenantSmtpSchema),
    updateTenantSmtpSettings: (input: TenantSmtpPatch, etag: string) => update('/tenant/notifications/smtp', tenantSmtpSchema, input, etag),
    usage: (signal?: AbortSignal) => json(send('/tenant/usage', 'GET', undefined, signal), usageSchema),
    adminPages: (signal?: AbortSignal) => json(send('/admin-pages', 'GET', undefined, signal), adminPageCatalog),
    builderCatalog: (workspaceId: string, signal?: AbortSignal) =>
      json(send(`/registry?${new URLSearchParams({ workspaceId })}`, 'GET', undefined, signal), builderCatalog),
    createBlock: (input: BlockWrite, key: string, signal?: AbortSignal) =>
      create('/blocks', blockMetadata, input, key, signal),
    async updateBlockVersion(id: string, expectedVersion: number, input: BlockWrite, signal?: AbortSignal) {
      const path = resource('/blocks', id)
      const current = await revision(send(path, 'GET', undefined, signal), blockSnapshot)
      if (current.value.currentVersion !== expectedVersion || current.value.archivedAt !== null) throw new WrongformApiError(409, 'conflict.stale')
      return (await update(path, blockMetadata, input, current.etag, signal)).value
    },
    forms(cursor?: string | null, signal?: AbortSignal, filter: FormFilter = {}) {
      const { q, status, workspaceId, limit } = filter
      const query = new URLSearchParams({ ...(cursor && { cursor }), ...(q && { q }), ...(status && { status }),
        ...(workspaceId && { workspaceId }), ...(limit !== undefined && { limit: String(limit) }) })
      return json(send(query.size ? `/forms?${query}` : '/forms', 'GET', undefined, signal), formsSchema)
    },
    formWorkspaceOptions: (cursor?: string | null, signal?: AbortSignal) =>
      json(send(withCursor('/forms/workspace-options', cursor), 'GET', undefined, signal), formWorkspaceOptionsSchema),
    readableFormWorkspaces: (cursor?: string | null, signal?: AbortSignal) =>
      json(send(withCursor('/forms/readable-workspaces', cursor), 'GET', undefined, signal), readableFormWorkspacesSchema),
    formTemplates(locale: string, cursor?: string | null, signal?: AbortSignal) {
      const query = new URLSearchParams({ locale, ...(cursor && { cursor }) })
      return json(send(`/templates?${query}`, 'GET', undefined, signal), formTemplatesSchema)
    },
    formTemplate: (id: string, signal?: AbortSignal) => json(send(resource('/templates', id), 'GET', undefined, signal), formTemplateSchema),
    createBlankForm: (input: { readonly title: string; readonly workspaceId: string }, key: string) =>
      create('/forms', formMetadata, input, key),
    createImportedForm: ({ schema, ...input }: { readonly title: string; readonly workspaceId: string; readonly schema: FormSchema }, key: string) =>
      create('/forms', formMetadata, { ...input, from: { importSchema: schema } }, key),
    createTemplateForm: ({ templateId, ...input }: { readonly title: string; readonly workspaceId: string; readonly templateId: string }, key: string) =>
      create('/forms', formMetadata, { ...input, from: { templateId } }, key),
    duplicateForm: (id: string, input: { readonly title: string; readonly workspaceId: string }, key: string) =>
      create(`${resource('/forms', id)}/duplicate`, formMetadata, input, key),
    form: (id: string, signal?: AbortSignal) => revision(send(resource('/forms', id), 'GET', undefined, signal), formMetadata),
    formLinks: (id: string, cursor?: string | null, signal?: AbortSignal) =>
      json(send(withCursor(formLinks(id), cursor), 'GET', undefined, signal), formLinkPageSchema),
    createFormLink: (id: string, input: CreateFormLink, key: string, signal?: AbortSignal) =>
      create(formLinks(id), formLinkIssuedSchema, input, key, signal),
    createBulkFormLinks: (id: string, input: CreateBulkFormLinks, key: string, signal?: AbortSignal) =>
      create(formLinks(id) + '/bulk', bulkFormLinksSchema, input, key, signal),
    updateFormLink: (id: string, linkId: string, input: UpdateFormLink, etag: string, signal?: AbortSignal) =>
      json(send(resource(formLinks(id), linkId), 'PATCH', input, signal, { headers: { 'If-Match': etag } }), formLinkSchema),
    revokeFormLink: (id: string, linkId: string, etag: string, signal?: AbortSignal) =>
      json(send(resource(formLinks(id), linkId), 'DELETE', undefined, signal, { headers: { 'If-Match': etag } }), formLinkSchema),
    formMedia: (formId: string, cursor?: string | null, signal?: AbortSignal) =>
      listMedia(mediaPath('/forms', formId), cursor, signal),
    uploadFormMedia: (formId: string, file: File, key: string, signal?: AbortSignal) =>
      uploadMedia(mediaPath('/forms', formId), file, key, signal),
    previewFormMedia: (formId: string, fileId: string, signal?: AbortSignal) =>
      previewMedia(mediaPath('/forms', formId), fileId, signal),
    askAggregate: (formId: string, input: import('@wrongform/schema').AskAggregateInput, signal?: AbortSignal) =>
      json(send(`${resource('/forms', formId)}/ai/ask`, 'POST', input, signal), askAggregateResponseSchema),
    async submissions(formId: string, view: SubmissionsListOptions = {},
      cursor?: string | null, signal?: AbortSignal, savedViewId?: string): Promise<SubmissionsPage> {
      const query = new URLSearchParams()
      if (view.filter) query.set('filter', JSON.stringify(view.filter))
      if (view.sort) query.set('sort', JSON.stringify(view.sort))
      if (view.columns) query.set('columns', JSON.stringify(view.columns))
      if (view.limit !== undefined) query.set('limit', String(view.limit))
      if (cursor) query.set('cursor', cursor)
      if (savedViewId) query.set('view', savedViewId)
      if (view.workflow?.status) query.set('workflowStatus', view.workflow.status)
      if (view.workflow?.step) query.set('workflowStep', view.workflow.step)
      if (view.includePaymentStatus) query.set('includePaymentStatus', 'true')
      if (view.paymentStatus) query.set('paymentStatus', view.paymentStatus)
      const path = `${resource('/forms', formId)}/submissions${query.size ? '?' + query : ''}`
      const { submissionsPageSchema } = await import('@wrongform/schema/inbox')
      return json(send(path, 'GET', undefined, signal), submissionsPageSchema)
    },
    async createResponseExport(formId: string, input: ResponseExportRequest, key: string, signal?: AbortSignal) {
      const { responseExportAcceptedSchema } = await import('@wrongform/schema/inbox')
      return create(formExports(formId), responseExportAcceptedSchema, input, key, signal)
    },
    async responseExports(formId: string, cursor?: string | null, signal?: AbortSignal) {
      const { responseExportsPageSchema } = await import('@wrongform/schema/inbox')
      return json(send(withCursor(formExports(formId), cursor), 'GET', undefined, signal), responseExportsPageSchema)
    },
    async draftPrintTemplates(formId: string, cursor?: string | null, signal?: AbortSignal) {
      const { draftPrintTemplatesPage } = await import('@wrongform/schema/inbox')
      return json(send(withCursor(`${resource('/forms', formId)}/draft/print-templates`, cursor), 'GET', undefined, signal), draftPrintTemplatesPage)
    },
    async documentPdfElements(formId: string, signal?: AbortSignal) {
      const { documentPdfElementsSchema } = await import('@wrongform/schema/inbox')
      return json(send(`${resource('/forms', formId)}/draft/pdf-elements`, 'GET', undefined, signal), documentPdfElementsSchema)
    },
    async documentSigningProviders(formId: string, signal?: AbortSignal) {
      const { documentSigningProvidersSchema } = await import('@wrongform/schema/inbox')
      return json(send(`${resource('/forms', formId)}/draft/signing-providers`, 'GET', undefined, signal), documentSigningProvidersSchema)
    },
    async digitizedOverlayAvailability(formId: string, signal?: AbortSignal) {
      const { digitizedOverlayAvailability } = await import('@wrongform/schema/inbox')
      return json(send(`${resource('/forms', formId)}/draft/digitized-overlay`, 'GET', undefined, signal), digitizedOverlayAvailability)
    },
    async prepareDigitizedOverlay(formId: string, rev: number, signal?: AbortSignal) {
      const { digitizedOverlayDraft } = await import('@wrongform/schema/inbox')
      return json(send(`${resource('/forms', formId)}/draft/digitized-overlay`, 'POST', { rev }, signal), digitizedOverlayDraft)
    },
    async pdfOverlaySources(formId: string, cursor?: string | null, signal?: AbortSignal) {
      const { documentPdfSourcesSchema } = await import('@wrongform/schema/inbox')
      return json(send(withCursor(pdfSources(formId), cursor), 'GET', undefined, signal), documentPdfSourcesSchema)
    },
    async uploadPdfOverlaySource(formId: string, file: File, key: string, signal?: AbortSignal) {
      const { documentPdfSourceSchema } = await import('@wrongform/schema/inbox')
      return json(send(pdfSources(formId), 'POST', undefined, signal, { body: file,
        headers: { 'Content-Type': 'application/pdf', 'X-WF-Filename': encodeURIComponent(file.name), 'Idempotency-Key': key } }),
      documentPdfSourceSchema)
    },
    async pdfOverlaySource(formId: string, fileId: string, signal?: AbortSignal) {
      const { documentPdfSourceDetailsSchema } = await import('@wrongform/schema/inbox')
      return json(send(resource(pdfSources(formId), fileId), 'GET', undefined, signal), documentPdfSourceDetailsSchema)
    },
    async previewPdfOverlayPage(formId: string, fileId: string, page: number, signal?: AbortSignal) {
      const response = await send(resource(pdfSources(formId), fileId) + '/pages/' + encodeURIComponent(String(page)), 'GET', undefined, signal)
      if (response.headers.get('content-type')?.split(';')[0] !== 'image/png') {
        throw new WrongformApiError(response.status, 'http.invalid_response')
      }
      return response.blob()
    },
    async documentTemplates(formId?: string, cursor?: string | null, signal?: AbortSignal, status?: 'active' | 'archived', kind?: 'designed' | 'overlay') {
      const { documentTemplatesPageSchema } = await import('@wrongform/schema/inbox')
      const query = new URLSearchParams()
      if (formId) query.set('formId', formId)
      if (status) query.set('status', status)
      if (kind) query.set('kind', kind)
      if (cursor) query.set('cursor', cursor)
      return json(send('/document-templates' + (query.size ? '?' + query : ''), 'GET', undefined, signal), documentTemplatesPageSchema)
    },
    async documentTemplate(id: string, signal?: AbortSignal): Promise<Revision<DocumentTemplateDetail>> {
      const { documentTemplateDetailSchema } = await import('@wrongform/schema/inbox')
      return revision(send(resource('/document-templates', id), 'GET', undefined, signal), documentTemplateDetailSchema)
    },
    async createDocumentTemplate(input: import('@wrongform/schema/inbox').CreateDocumentTemplate, key: string, signal?: AbortSignal): Promise<Revision<DocumentTemplateDetail>> {
      const { documentTemplateDetailSchema } = await import('@wrongform/schema/inbox')
      return revision(send('/document-templates', 'POST', input, signal, { headers: { 'Idempotency-Key': key } }), documentTemplateDetailSchema)
    },
    async publishDocumentTemplate(id: string, input: import('@wrongform/schema/inbox').UpdateDocumentTemplate, etag: string, signal?: AbortSignal): Promise<Revision<DocumentTemplateDetail>> {
      const { documentTemplateDetailSchema } = await import('@wrongform/schema/inbox')
      return update(resource('/document-templates', id), documentTemplateDetailSchema, input, etag, signal)
    },
    archiveDocumentTemplate: (id: string, etag: string) => remove(resource('/document-templates', id), etag),
    async restoreDocumentTemplate(id: string, etag: string, signal?: AbortSignal): Promise<Revision<DocumentTemplateDetail>> {
      const { documentTemplateDetailSchema } = await import('@wrongform/schema/inbox')
      return revision(send(resource('/document-templates', id) + '/restore', 'POST', undefined, signal, { headers: { 'If-Match': etag } }), documentTemplateDetailSchema)
    },
    async previewDocumentTemplate(id: string, input: import('@wrongform/schema/inbox').DocumentTemplatePreviewInput, signal?: AbortSignal) {
      const response = await send(resource('/document-templates', id) + '/preview', 'POST', input, signal)
      if (response.headers.get('content-type')?.split(';')[0] !== 'application/pdf') {
        throw new WrongformApiError(response.status, 'http.invalid_response')
      }
      return response.blob()
    },
    async responseDocuments(submissionId: string, cursor?: string | null, signal?: AbortSignal) {
      const { responseDocumentsPageSchema } = await import('@wrongform/schema/inbox')
      return json(send(withCursor(`${resource('/submissions', submissionId)}/documents`, cursor), 'GET', undefined, signal), responseDocumentsPageSchema)
    },
    async responseDocumentPreview(id: string, signal?: AbortSignal) {
      const { responseDocumentPreviewSchema } = await import('@wrongform/schema/inbox')
      return json(send(`${resource('/documents', id)}/preview`, 'GET', undefined, signal), responseDocumentPreviewSchema)
    },
    async responseDocumentLink(id: string, signal?: AbortSignal) {
      const { responseDocumentLinkSchema } = await import('@wrongform/schema/inbox')
      return exportLink(resource('/documents', id), responseDocumentLinkSchema, signal)
    },
    downloadResponseDocument(id: string, signal?: AbortSignal): Promise<Response> {
      const path = resource('/documents', id)
      return downloadContent(path, async () => {
        const { responseDocumentLinkSchema } = await import('@wrongform/schema/inbox')
        return exportLink(path, responseDocumentLinkSchema, signal)
      }, signal)
    },
    async revokeResponseDocument(id: string, body: import('@wrongform/schema/inbox').DocumentRevocationInput, signal?: AbortSignal) {
      const { documentRevocationSchema } = await import('@wrongform/schema/inbox')
      return json(send(`${resource('/documents', id)}/revoke`, 'POST', body, signal), documentRevocationSchema)
    },
    async generateResponseDocument(submissionId: string, key: string, signal?: AbortSignal) {
      const { documentRenderAcceptedSchema } = await import('@wrongform/schema/inbox')
      return create(`${resource('/submissions', submissionId)}/documents`, documentRenderAcceptedSchema, {}, key, signal)
    },
    async regenerateResponseDocument(id: string, key: string, signal?: AbortSignal) {
      const { documentRenderAcceptedSchema } = await import('@wrongform/schema/inbox')
      return create(`${resource('/documents', id)}/regenerate`, documentRenderAcceptedSchema, {}, key, signal)
    },
    async responseDocumentJob(id: string, signal?: AbortSignal) {
      const { documentRenderStatusSchema } = await import('@wrongform/schema/inbox')
      return json(send(resource('/document-jobs', id), 'GET', undefined, signal), documentRenderStatusSchema)
    },
    async createDocumentBatch(input: import('@wrongform/schema/inbox').DocumentBatchInput, key: string, signal?: AbortSignal) {
      const { documentBatchAcceptedSchema } = await import('@wrongform/schema/inbox')
      return create('/documents/bulk', documentBatchAcceptedSchema, input, key, signal)
    },
    async documentBatch(id: string, signal?: AbortSignal) {
      const { documentBatchStatusSchema } = await import('@wrongform/schema/inbox')
      return json(send(resource('/document-batches', id), 'GET', undefined, signal), documentBatchStatusSchema)
    },
    async documentBatchLink(id: string, signal?: AbortSignal) {
      const { documentBatchLinkSchema } = await import('@wrongform/schema/inbox')
      return exportLink(resource('/document-batches', id), documentBatchLinkSchema, signal)
    },
    downloadDocumentBatch(id: string, signal?: AbortSignal): Promise<Response> {
      const path = resource('/document-batches', id)
      return downloadContent(path, async () => {
        const { documentBatchLinkSchema } = await import('@wrongform/schema/inbox')
        return exportLink(path, documentBatchLinkSchema, signal)
      }, signal)
    },
    async responseExport(id: string, signal?: AbortSignal) {
      const { responseExportSchema } = await import('@wrongform/schema/inbox')
      return json(send(resource('/exports', id), 'GET', undefined, signal), responseExportSchema)
    },
    responseExportLink,
    downloadResponseExport: (id: string, signal?: AbortSignal): Promise<Response> =>
      downloadContent(resource('/exports', id), () => responseExportLink(id, signal), signal),
    async exportSchedules(formId: string, cursor?: string | null, signal?: AbortSignal) {
      const { exportSchedulesPageSchema } = await import('@wrongform/schema/inbox')
      return json(send(withCursor(formExportSchedules(formId), cursor), 'GET', undefined, signal), exportSchedulesPageSchema)
    },
    async exportSchedule(formId: string, id: string, signal?: AbortSignal) {
      const { exportScheduleSchema } = await import('@wrongform/schema/inbox')
      return revision(send(resource(formExportSchedules(formId), id), 'GET', undefined, signal), exportScheduleSchema)
    },
    async createExportSchedule(formId: string, input: CreateExportSchedule, key: string, signal?: AbortSignal) {
      const { exportScheduleSchema } = await import('@wrongform/schema/inbox')
      return revision(send(formExportSchedules(formId), 'POST', input, signal, { headers: { 'Idempotency-Key': key } }), exportScheduleSchema)
    },
    async updateExportSchedule(formId: string, id: string, input: PatchExportSchedule, etag: string, signal?: AbortSignal) {
      const { exportScheduleSchema } = await import('@wrongform/schema/inbox')
      return update(resource(formExportSchedules(formId), id), exportScheduleSchema, input, etag, signal)
    },
    async exportScheduleRecipients(formId: string, search: string, cursor?: string | null, signal?: AbortSignal) {
      const query = new URLSearchParams()
      if (search) query.set('q', search)
      if (cursor) query.set('cursor', cursor)
      const path = `${formExportSchedules(formId)}/recipients${query.size ? '?' + query : ''}`
      const { submissionAssigneesPageSchema } = await import('@wrongform/schema/inbox')
      return json(send(path, 'GET', undefined, signal), submissionAssigneesPageSchema)
    },
    async savedViews(formId: string, cursor?: string | null, signal?: AbortSignal) {
      const { savedViewsPageSchema } = await import('@wrongform/schema/inbox')
      return json(send(withCursor(savedViews(formId), cursor), 'GET', undefined, signal), savedViewsPageSchema)
    },
    async submissionAssignees(formId: string, search: string, cursor?: string | null, signal?: AbortSignal) {
      const query = new URLSearchParams()
      if (search) query.set('q', search)
      if (cursor) query.set('cursor', cursor)
      const path = `${resource('/forms', formId)}/submissions/assignees${query.size ? '?' + query : ''}`
      const { submissionAssigneesPageSchema } = await import('@wrongform/schema/inbox')
      return json(send(path, 'GET', undefined, signal), submissionAssigneesPageSchema)
    },
    async updateSubmissions(input: SubmissionBulkUpdate, signal?: AbortSignal) {
      const { submissionBulkResultSchema } = await import('@wrongform/schema/inbox')
      return create('/submissions/bulk', submissionBulkResultSchema, input, undefined, signal)
    },
    async inboxActions(formId: string, signal?: AbortSignal) {
      const { inboxActionsSchema } = await import('@wrongform/schema/inbox')
      return json(send(inboxActions(formId), 'GET', undefined, signal), inboxActionsSchema)
    },
    async runInboxAction(formId: string, action: Pick<InboxActionDescriptor, 'pluginId' | 'name'>, input: InboxActionInput, signal?: AbortSignal) {
      const { inboxActionResultSchema } = await import('@wrongform/schema/inbox')
      return create(resource(resource(inboxActions(formId), action.pluginId), action.name), inboxActionResultSchema, input, undefined, signal)
    },
    async savedView(formId: string, id: string, signal?: AbortSignal) {
      const { savedViewSchema } = await import('@wrongform/schema/inbox')
      return revision(send(resource(savedViews(formId), id), 'GET', undefined, signal), savedViewSchema)
    },
    async createSavedView(formId: string, input: CreateSavedView, key: string, signal?: AbortSignal) {
      const { savedViewSchema } = await import('@wrongform/schema/inbox')
      return revision(send(savedViews(formId), 'POST', input, signal, { headers: { 'Idempotency-Key': key } }), savedViewSchema)
    },
    async updateSavedView(formId: string, id: string, input: PatchSavedView, etag: string, signal?: AbortSignal) {
      const { savedViewSchema } = await import('@wrongform/schema/inbox')
      return update(resource(savedViews(formId), id), savedViewSchema, input, etag, signal)
    },
    deleteSavedView(formId: string, id: string, etag: string, signal?: AbortSignal) {
      return remove(resource(savedViews(formId), id), etag, signal)
    },
    hideSubmission(id: string, etag: string, signal?: AbortSignal) {
      return remove(resource('/submissions', id), etag, signal)
    },
    workflowNotificationPreferences: (signal?: AbortSignal): Promise<WorkflowNotificationPreferences> =>
      json(send('/me/notification-preferences', 'GET', undefined, signal), workflowNotificationPreferencesSchema),
    setWorkflowNotificationPreferences: (preferences: WorkflowNotificationPreferencesPatch, signal?: AbortSignal): Promise<WorkflowNotificationPreferences> =>
      json(send('/me/notification-preferences', 'PATCH', preferences, signal), workflowNotificationPreferencesSchema),
    workflowNotifications: (signal?: AbortSignal): Promise<WorkflowNotifications> =>
      json(send('/notifications', 'GET', undefined, signal), workflowNotificationsSchema),
    async markWorkflowNotificationRead(id: string, signal?: AbortSignal) {
      await send(resource('/notifications', id), 'PATCH', { read: true }, signal)
    },
    myWorkflowTasks(submissionId?: string, signal?: AbortSignal, filters?: WorkflowTaskFilters): Promise<WorkflowTaskList> {
      const query = new URLSearchParams({ mine: 'true', status: filters?.status ?? 'open' })
      if (submissionId) query.set('submissionId', submissionId)
      if (filters?.formId) query.set('formId', filters.formId)
      if (filters?.deadline) query.set('deadline', filters.deadline)
      return json(send('/tasks?' + query, 'GET', undefined, signal), workflowTaskListSchema)
    },
    async approveWorkflowTasks(input: WorkflowBatchApproval, signal?: AbortSignal): Promise<void> {
      await send('/tasks/approve-batch', 'POST', input, signal)
    },
    async workflowTaskAssignees(id: string, search: string, signal?: AbortSignal): Promise<{ items: SubmissionAssignee[] }> {
      const { submissionAssigneesPageSchema } = await import('@wrongform/schema/inbox')
      const query = new URLSearchParams({ q: search.trim().slice(0, 120) })
      return json(send(resource('/tasks', id) + '/assignees?' + query, 'GET', undefined, signal),
        submissionAssigneesPageSchema.pick({ items: true }))
    },
    async reassignWorkflowTask(id: string, userId: string, signal?: AbortSignal) {
      await send(resource('/tasks', id) + '/reassign', 'POST', { userId }, signal)
    },
    async completeWorkflowTask(id: string, input: WorkflowTaskDecision, signal?: AbortSignal, etag?: string) {
      await send(resource('/tasks', id) + '/complete', 'POST', workflowTaskDecisionSchema.parse(input), signal,
        etag ? { headers: { 'If-Match': etag } } : undefined)
    },
    responseWorkflows: (id: string, signal?: AbortSignal): Promise<ResponseWorkflows> =>
      json(send(resource('/submissions', id) + '/workflow-runs', 'GET', undefined, signal), responseWorkflowsSchema),
    workflowRunTimeline: (id: string, signal?: AbortSignal): Promise<WorkflowRunTimeline> =>
      json(send(resource('/workflow-runs', id), 'GET', undefined, signal), workflowRunTimelineSchema),
    startResponseWorkflow: (id: string, workflowId: string, key: string, signal?: AbortSignal) =>
      json(send(resource('/submissions', id) + '/workflow-runs', 'POST', { workflowId }, signal,
        { headers: { 'Idempotency-Key': key } }), workflowRunAcceptedSchema),
    retryWorkflowStep: (id: string, key: string, signal?: AbortSignal): Promise<{ id: string }> =>
      json(send(resource('/workflow-runs', id) + '/retry', 'POST', {}, signal, { headers: { 'Idempotency-Key': key } }), workflowRunAcceptedSchema),
    cancelWorkflowRun: (id: string, signal?: AbortSignal) =>
      json(send(resource('/workflow-runs', id) + '/cancel', 'POST', {}, signal), workflowRunAcceptedSchema),
    async submission(id: string, eventsCursor?: string | null, signal?: AbortSignal): Promise<SubmissionDetail> {
      const { submissionDetailSchema } = await import('@wrongform/schema/inbox')
      return json(send(withCursor(resource('/submissions', id), eventsCursor), 'GET', undefined, signal), submissionDetailSchema)
    },
    async submissionRevision(id: string, signal?: AbortSignal): Promise<Revision<SubmissionDetail>> {
      const { submissionDetailSchema } = await import('@wrongform/schema/inbox')
      return revision(send(resource('/submissions', id), 'GET', undefined, signal), submissionDetailSchema)
    },
    async refundSubmissionPayment(id: string, amountMinor: number | null, key: string, signal?: AbortSignal): Promise<PaymentRefundReceipt> {
      const { paymentRefundReceiptSchema } = await import('@wrongform/schema/inbox')
      return json(send(resource('/submissions', id) + '/payment/refunds', 'POST', { amountMinor }, signal,
        { headers: { 'Idempotency-Key': key } }), paymentRefundReceiptSchema)
    },
    async refreshSubmissionRefund(id: string, refundId: string, signal?: AbortSignal): Promise<PaymentRefundReceipt> {
      const { paymentRefundReceiptSchema, paymentRefundIdSchema } = await import('@wrongform/schema/inbox')
      const path = resource(resource('/submissions', id) + '/payment/refunds', paymentRefundIdSchema.parse(refundId))
      return json(send(path + '/refresh', 'POST', {}, signal), paymentRefundReceiptSchema)
    },
    previewSubmissionAnalysis(id: string, input: SubmissionAnalysisPreviewRequest, etag: string, signal?: AbortSignal): Promise<SubmissionAnalysisPreview> {
      return json(send(resource('/submissions', id) + '/ai/preview', 'POST', submissionAnalysisPreviewRequestSchema.parse(input), signal,
        { headers: { 'If-Match': etag } }), submissionAnalysisPreviewSchema)
    },
    listSubmissionTextInsights(id: string, etag: string, signal?: AbortSignal): Promise<SubmissionTextInsights> {
      return json(send(resource('/submissions', id) + '/ai/insights', 'GET', undefined, signal,
        { headers: { 'If-Match': etag } }), submissionTextInsightsSchema)
    },
    submissionDocumentInsight(id: string, name: string, fileId: string, etag: string, signal?: AbortSignal): Promise<SubmissionDocumentInsight> {
      const query = new URLSearchParams(submissionDocumentInsightQuerySchema.parse({ name, fileId }))
      return json(send(resource('/submissions', id) + '/ai/extraction?' + query, 'GET', undefined, signal,
        { headers: { 'If-Match': etag } }), submissionDocumentInsightSchema)
    },
    async submissionEditContext(id: string, signal?: AbortSignal, options?: { readonly scriptStatus?: true }): Promise<Revision<SubmissionEditContext>> {
      const { submissionEditContextSchema } = await import('@wrongform/schema/inbox')
      const path = resource('/submissions', id) + '/edit-context' + (options?.scriptStatus ? '?scriptStatus=1' : '')
      return revision(send(path, 'GET', undefined, signal), submissionEditContextSchema)
    },
    submissionEditOptions(id: string, input: {
      readonly path: readonly (string | number)[]
      readonly q: string
      readonly values: Readonly<Record<string, unknown>>
    }, etag: string, signal?: AbortSignal) {
      return json(send(resource('/submissions', id) + '/edit-options', 'POST', input, signal, { headers: { 'If-Match': etag } }), respondentOptions)
    },
    async updateSubmissionMetadata(id: string, input: PatchSubmissionMetadata, etag: string, signal?: AbortSignal): Promise<Revision<SubmissionMetadata>> {
      const { submissionMetadataSchema } = await import('@wrongform/schema/inbox')
      return update(resource('/submissions', id), submissionMetadataSchema, input, etag, signal)
    },
    async updateSubmission(id: string, input: PatchSubmission, etag: string, signal?: AbortSignal): Promise<Revision<SubmissionMetadata>> {
      const { submissionMetadataSchema } = await import('@wrongform/schema/inbox')
      return update(resource('/submissions', id), submissionMetadataSchema, input, etag, signal)
    },
    async privacyRequests(cursor?: string | null, signal?: AbortSignal): Promise<PrivacyRequestPage> {
      const path = '/gdpr-requests' + (cursor ? '?' + new URLSearchParams({ cursor }) : '')
      return json(send(path, 'GET', undefined, signal), privacyRequestPageSchema)
    },
    async createPrivacyRequest(input: CreatePrivacyRequest, key: string, signal?: AbortSignal): Promise<PrivacyRequest> {
      return create('/gdpr-requests', privacyRequestSchema, input, key, signal)
    },
    preparePrivacyExport(id: string, signal?: AbortSignal): Promise<PrivacyRequest> {
      return json(send(resource('/gdpr-requests', id) + '/prepare', 'POST', undefined, signal), privacyRequestSchema)
    },
    privacyErasureScope(id: string, signal?: AbortSignal): Promise<Revision<PrivacyErasureScope>> {
      return revision(send(resource('/gdpr-requests', id) + '/erase-scope', 'GET', undefined, signal), privacyErasureScopeSchema)
    },
    approvePrivacyErasure(id: string, etag: string, signal?: AbortSignal): Promise<PrivacyRequest> {
      return json(send(resource('/gdpr-requests', id) + '/erase', 'POST', undefined, signal, { headers: { 'If-Match': etag } }), privacyRequestSchema)
    },
    privacyExportLink,
    downloadPrivacyExport: (id: string, signal?: AbortSignal): Promise<Response> =>
      downloadContent(resource('/gdpr-requests', id), () => privacyExportLink(id, signal), signal),
    async requestSubmissionCorrection(id: string, input: CreateSubmissionCorrection, etag: string, key: string,
      signal?: AbortSignal): Promise<SubmissionCorrectionReceipt> {
      const { submissionCorrectionReceiptSchema } = await import('@wrongform/schema/inbox')
      return json(send(resource('/submissions', id) + '/request-changes', 'POST', input, signal,
        { headers: { 'If-Match': etag, 'Idempotency-Key': key } }), submissionCorrectionReceiptSchema)
    },
    async findSubmissionNoteMentions(id: string, search: string, signal?: AbortSignal): Promise<{ items: SubmissionAssignee[] }> {
      const q = new URLSearchParams({ q: search })
      const { submissionAssigneesPageSchema } = await import('@wrongform/schema/inbox')
      return json(send(resource('/submissions', id) + '/notes/mentions?' + q, 'GET', undefined, signal), submissionAssigneesPageSchema.pick({ items: true }))
    },
    async addSubmissionNote(id: string, input: CreateSubmissionNote, key: string, signal?: AbortSignal): Promise<SubmissionNoteReceipt> {
      const { submissionNoteReceiptSchema } = await import('@wrongform/schema/inbox')
      return create(resource('/submissions', id) + '/notes', submissionNoteReceiptSchema, input, key, signal)
    },
    async submissionNotifications(id: string, signal?: AbortSignal) {
      const { submissionNotificationsSchema } = await import('@wrongform/schema/inbox')
      return json(send(resource('/submissions', id) + '/notifications', 'GET', undefined, signal), submissionNotificationsSchema)
    },
    submissionAttachmentLink(fileId: string, signal?: AbortSignal) {
      return json(send(`${resource('/files', fileId)}/url`, 'GET', undefined, signal), privateFileLinkSchema)
    },
    async submissionAttachment(fileId: string, signal?: AbortSignal): Promise<Blob> {
      const path = resource('/files', fileId)
      try {
        return (await send(path + '/download?disposition=inline', 'GET', undefined, signal)).blob()
      } catch (error) {
        if (!(error instanceof WrongformApiError) || error.status !== 404 || error.code !== 'http.not_found') throw error
        return openPrivateFile(send(path + '/url?disposition=inline', 'GET', undefined, signal), options.fetch ?? globalThis.fetch, signal)
      }
    },
    formAnalyticsFunnel: (id: string, filter: FormAnalyticsFilter = {}, signal?: AbortSignal): Promise<FormAnalyticsFunnel> =>
      json(send(formAnalyticsPath(id, 'funnel', filter), 'GET', undefined, signal), formAnalyticsFunnelSchema),
    formAnalyticsFields: (id: string, filter: FormAnalyticsFilter = {}, signal?: AbortSignal): Promise<FormAnalyticsFields> =>
      json(send(formAnalyticsPath(id, 'fields', filter), 'GET', undefined, signal), formAnalyticsFieldsSchema),
    formAnalyticsWorkflows: (id: string, signal?: AbortSignal): Promise<WorkflowAnalyticsList> =>
      json(send(formAnalyticsPath(id, 'workflows', {}), 'GET', undefined, signal), workflowAnalyticsListSchema),
    workflowAnalytics: (id: string, filter: { readonly version?: number; readonly days?: number } = {},
      signal?: AbortSignal): Promise<WorkflowAnalytics> => {
      const params = new URLSearchParams()
      if (filter.version !== undefined) params.set('version', String(filter.version))
      if (filter.days !== undefined) params.set('days', String(filter.days))
      return json(send(`${resource('/workflows', id)}/analytics${params.size ? '?' + params : ''}`, 'GET', undefined, signal), workflowAnalyticsSchema)
    },
    formAnalyticsResponses: (id: string, filter: { readonly version?: number; readonly field?: string } = {},
      signal?: AbortSignal): Promise<FormAnalyticsResponses> =>
      json(send(formAnalyticsPath(id, 'responses', filter), 'GET', undefined, signal), formAnalyticsResponsesSchema),
    formVersions: (id: string, cursor?: string | null, signal?: AbortSignal) =>
      json(send(withCursor(`${resource('/forms', id)}/versions`, cursor), 'GET', undefined, signal), formVersionsSchema),
    formVersion: (id: string, versionId: string, signal?: AbortSignal) =>
      json(send(`${resource('/forms', id)}/versions/${encodeURIComponent(versionId)}`, 'GET', undefined, signal), formVersionDetailSchema),
    restoreForm: (id: string, input: FormRestoreInput, key: string) =>
      create(`${resource('/forms', id)}/restore`, formRestoreResultSchema, input, key),
    formVersionDiff: (id: string, before: string, after: string, signal?: AbortSignal) =>
      json(send(`${resource('/forms', id)}/versions/${encodeURIComponent(before)}/diff/${encodeURIComponent(after)}`, 'GET', undefined, signal),
        formVersionDiffSchema),
    renameForm: (id: string, title: string, etag: string) => update(resource('/forms', id), formMetadata, { title }, etag),
    archiveForm: (id: string, etag: string) => remove(resource('/forms', id), etag),
    formThemeOptions: (id: string, cursor?: string | null, signal?: AbortSignal) =>
      json(send(withCursor(`${resource('/forms', id)}/theme-options`, cursor), 'GET', undefined, signal), formThemeOptions),
    assignFormTheme: (id: string, themeId: string | null, etag: string) => update(resource('/forms', id), formMetadata, { themeId }, etag),
    datasets: (archived: boolean, cursor?: string | null, signal?: AbortSignal) =>
      json(send(withCursor(archived ? '/datasets?archived=true' : '/datasets', cursor), 'GET', undefined, signal), datasetPage),
    dataset: (id: string, signal?: AbortSignal) => revision(send(resource('/datasets', id), 'GET', undefined, signal), datasetRecord),
    createDataset: (input: DatasetCreate, key: string) =>
      revision(send('/datasets', 'POST', input, undefined, { headers: { 'Idempotency-Key': key } }), datasetRecord),
    updateDataset: (id: string, input: DatasetUpdate, etag: string) => update(resource('/datasets', id), datasetRecord, input, etag),
    archiveDataset: (id: string, etag: string) => remove(resource('/datasets', id), etag),
    datasetRows: (id: string, cursor?: string | null, signal?: AbortSignal) =>
      json(send(withCursor(resource('/datasets', id) + '/rows', cursor), 'GET', undefined, signal), datasetRowsPage),
    importDatasetRows: (id: string, input: { readonly file: Blob; readonly format: DatasetImportFormat; readonly mode: DatasetImportMode },
      etag: string, key: string, signal?: AbortSignal) =>
      revision(send(resource('/datasets', id) + '/rows?' + new URLSearchParams({ mode: input.mode }), 'PUT', undefined, signal, {
        body: input.file, headers: { 'Content-Type': input.format === 'csv' ? 'text/csv' : 'application/json', 'If-Match': etag, 'Idempotency-Key': key },
      }), datasetRecord),
    restoreDataset: (id: string, etag: string) => update(resource('/datasets', id), datasetRecord, { archived: false }, etag),
    domains: (archived: boolean, cursor?: string | null, signal?: AbortSignal) =>
      json(send(withCursor(archived ? '/domains?archived=true' : '/domains', cursor), 'GET', undefined, signal), domainPage),
    domain: (id: string, signal?: AbortSignal) =>
      revision(send(resource('/domains', id), 'GET', undefined, signal), domainDetail),
    createDomain: (hostname: string, key: string) =>
      revision(send('/domains', 'POST', { hostname }, undefined, { headers: { 'Idempotency-Key': key } }), domainRecord),
    verifyDomain: (id: string, method: DomainVerificationMethod, etag: string) =>
      revision(send(resource('/domains', id) + '/verify', 'POST', { method }, undefined, { headers: { 'If-Match': etag } }), domainRecord),
    restoreDomain: (id: string, etag: string) => update(resource('/domains', id), domainRecord, { archived: false }, etag),
    archiveDomain: (id: string, etag: string) => remove(resource('/domains', id), etag),
    themes: (archived: boolean, cursor?: string | null, signal?: AbortSignal) =>
      json(send(withCursor(archived ? '/themes?archived=true' : '/themes', cursor), 'GET', undefined, signal), themePage),
    theme: (id: string, signal?: AbortSignal) => revision(send(resource('/themes', id), 'GET', undefined, signal), themeRecord),
    createTheme: (input: ThemeInput, key: string) =>
      revision(send('/themes', 'POST', input, undefined, { headers: { 'Idempotency-Key': key } }), themeRecord),
    updateTheme: (id: string, input: ThemeUpdate, etag: string) => update(resource('/themes', id), themeRecord, input, etag),
    archiveTheme: (id: string, etag: string) => remove(resource('/themes', id), etag),
    validateThemeCss: (css: string, signal?: AbortSignal) => json(send('/themes/validate-css', 'POST', { css }, signal), scopedThemeCss),
    themeMedia: (id: string, cursor?: string | null, signal?: AbortSignal) =>
      listMedia(mediaPath('/themes', id), cursor, signal),
    uploadThemeMedia: (id: string, file: File, key: string, signal?: AbortSignal) =>
      uploadMedia(mediaPath('/themes', id), file, key, signal),
    previewThemeMedia: (id: string, fileId: string, signal?: AbortSignal) =>
      previewMedia(mediaPath('/themes', id), fileId, signal),
    plugins: (cursor?: string | null, signal?: AbortSignal) => json(send(withCursor('/plugins', cursor), 'GET', undefined, signal), pluginsSchema),
    plugin: (id: string, signal?: AbortSignal) => revision(send(resource('/plugins', id), 'GET', undefined, signal), pluginSchema),
    updatePlugin: (id: string, input: TenantPluginPatch, etag: string) => update(resource('/plugins', id), pluginSchema, input, etag),
    async putPluginSecret(id: string, name: string, value: string) {
      await send(resource(`${resource('/plugins', id)}/secrets`, name), 'PUT', { value })
    },
    audit(cursor?: string | null, signal?: AbortSignal, filter?: AuditFilter) {
      const query = new URLSearchParams()
      if (cursor) query.set('cursor', cursor)
      if (filter && Object.keys(filter).length) query.set('filter', JSON.stringify(filter))
      return json(send(query.size ? `/audit?${query}` : '/audit', 'GET', undefined, signal), auditSchema)
    },
    verifyAudit(range: Pick<AuditFilter, 'from' | 'to'> = {}, signal?: AbortSignal) {
      const query = new URLSearchParams()
      if (range.from) query.set('from', range.from)
      if (range.to) query.set('to', range.to)
      return json(send(query.size ? `/audit/verify?${query}` : '/audit/verify', 'GET', undefined, signal), auditVerificationSchema)
    },
    platformTenants: (cursor?: string | null, signal?: AbortSignal) => json(send(withCursor(platformTenants, cursor), 'GET', undefined, signal), platformTenantsSchema),
    platformTenant: (id: string, signal?: AbortSignal) => revision(send(resource(platformTenants, id), 'GET', undefined, signal), platformTenantSchema),
    createPlatformTenant: (input: PlatformTenantInput, key?: string) => create(platformTenants, platformTenantSchema, input, key),
    platformOwnerInvitation: (id: string, signal?: AbortSignal) => json(send(ownerInvitation(id), 'GET', undefined, signal), ownerInvitationStatusSchema),
    resendPlatformOwnerInvitation: (id: string, key?: string) => create(ownerInvitation(id), invitationSchema, {}, key),
    updatePlatformTenant: (id: string, input: PlatformTenantPatch, etag: string) => update(resource(platformTenants, id), platformTenantSchema, input, etag),
    async uploadDigitizeImageSource(workspaceId: string, file: File, key: string, signal?: AbortSignal) {
      const { digitizeImageSource } = await import('@wrongform/schema/inbox')
      return json(send(`${resource('/workspaces', workspaceId)}/ai/digitize/images`, 'POST', undefined, signal, { body: file,
        headers: { 'Content-Type': file.type, 'X-WF-Filename': encodeURIComponent(file.name), 'Idempotency-Key': key } }), digitizeImageSource)
    },
    async digitizeImageSource(workspaceId: string, fileId: string, signal?: AbortSignal) {
      const { digitizeImageSource } = await import('@wrongform/schema/inbox')
      return json(send(resource(`${resource('/workspaces', workspaceId)}/ai/digitize/images`, fileId), 'GET', undefined, signal), digitizeImageSource)
    },
    async uploadDigitizePdfSource(workspaceId: string, file: File, key: string, signal?: AbortSignal) {
      const { documentPdfSourceSchema } = await import('@wrongform/schema/inbox')
      return json(send(digitizeSources(workspaceId), 'POST', undefined, signal, { body: file,
        headers: { 'Content-Type': 'application/pdf', 'X-WF-Filename': encodeURIComponent(file.name), 'Idempotency-Key': key } }),
      documentPdfSourceSchema)
    },
    async digitizePdfSource(workspaceId: string, fileId: string, signal?: AbortSignal) {
      const { documentPdfSourceSchema } = await import('@wrongform/schema/inbox')
      return json(send(resource(digitizeSources(workspaceId), fileId), 'GET', undefined, signal), documentPdfSourceSchema)
    },
    async uploadDigitizeDocxSource(workspaceId: string, file: File, key: string, signal?: AbortSignal) {
      const { digitizeDocxMime, digitizeDocxSource } = await import('@wrongform/schema/inbox')
      return json(send(`${resource('/workspaces', workspaceId)}/ai/digitize/docx`, 'POST', undefined, signal, { body: file,
        headers: { 'Content-Type': digitizeDocxMime, 'X-WF-Filename': encodeURIComponent(file.name), 'Idempotency-Key': key } }), digitizeDocxSource)
    },
    async digitizeDocxSource(workspaceId: string, fileId: string, signal?: AbortSignal) {
      const { digitizeDocxSource } = await import('@wrongform/schema/inbox')
      return json(send(resource(`${resource('/workspaces', workspaceId)}/ai/digitize/docx`, fileId), 'GET', undefined, signal), digitizeDocxSource)
    },
    startDigitizeJob: (input: { readonly workspaceId: string; readonly locale: string; readonly mode?: 'single' | 'wizard' } &
      ({ readonly fileId: string; readonly imageIds?: never; readonly docxId?: never } |
        { readonly imageIds: readonly string[]; readonly fileId?: never; readonly docxId?: never } |
        { readonly docxId: string; readonly fileId?: never; readonly imageIds?: never }), key: string, signal?: AbortSignal) => create('/ai/digitize', digitizeJobAccepted, input, key, signal),
    digitizeJob: (id: string, signal?: AbortSignal) => json(send(resource('/ai/digitize', id), 'GET', undefined, signal), digitizeJobStatus),
    digitizeJobEvents: (id: string, signal?: AbortSignal) => send(`${resource('/ai/digitize', id)}/events`, 'GET', undefined, signal,
      { headers: { Accept: 'text/event-stream' } }),
    generateFormAi: (input: { readonly prompt: string; readonly locale: string; readonly workspaceId: string; readonly mode: 'single' | 'wizard' },
      signal?: AbortSignal) => send('/ai/builder/generate', 'POST', input, signal, { headers: { Accept: 'text/event-stream' } }),
    proposeFormAiEdit: (id: string, input: { readonly instruction: string; readonly selection?: readonly NodeId[] }, signal?: AbortSignal) =>
      send(`${resource('/forms', id)}/ai/edit`, 'POST', input, signal, { headers: { Accept: 'text/event-stream' } }),
    reviewFormDraft: (id: string, input: AiFormReviewRequest, signal?: AbortSignal) =>
      json(send(`${resource('/forms', id)}/ai/lint`, 'POST', input, signal), aiFormReview),
    proposeFormPdfTemplate: (id: string, input: AiTemplateRequest, signal?: AbortSignal) =>
      json(send(`${resource('/forms', id)}/ai/template`, 'POST', input, signal), aiTemplateProposal),
    proposeFormTranslations: (id: string, input: AiTranslationRequest, signal?: AbortSignal) =>
      json(send(`${resource('/forms', id)}/ai/translate`, 'POST', input, signal), aiTranslationProposal),
    proposeFormAiRule: (id: string, input: AiRuleRequest, signal?: AbortSignal) =>
      json(send(`${resource('/forms', id)}/ai/rule`, 'POST', input, signal), aiRuleProposal),
    formAiConversation: (id: string, signal?: AbortSignal, thread?: string) =>
      revision(send(formChat(id, thread), 'GET', undefined, signal), builderChatTranscriptSchema),
    formAiConversations: (id: string, signal?: AbortSignal, cursor?: string) =>
      json(send(withCursor(`${formChat(id)}/threads`, cursor), 'GET', undefined, signal), builderChatThreadPageSchema),
    startFormAiConversation: (id: string, signal?: AbortSignal) =>
      json(send(`${formChat(id)}/threads`, 'POST', undefined, signal), builderChatThreadSchema),
    chatAboutForm: (id: string, input: { readonly message: string;
      readonly history?: readonly { readonly role: 'user' | 'assistant'; readonly content: string }[] }, signal?: AbortSignal) =>
      send(formChat(id), 'POST', input, signal, { headers: { Accept: 'text/event-stream' } }),
    continueFormAiConversation: (id: string, message: string, etag: string, signal?: AbortSignal, thread?: string) =>
      send(formChat(id, thread), 'POST', { message }, signal, { headers: { Accept: 'text/event-stream', 'If-Match': etag } }),
    createFormFromDigitize: ({ jobId, ...input }: { readonly title: string; readonly workspaceId: string; readonly jobId: string }, key?: string) =>
      create('/forms', formMetadata, { ...input, from: { digitizeJobId: jobId } }, key),
    createAiForm: (input: { readonly title: string; readonly workspaceId: string; readonly aiProposal: object }, key?: string) =>
      create('/forms', formMetadata, { title: input.title, workspaceId: input.workspaceId, from: { aiProposal: input.aiProposal } }, key),
    tenantAiSettings: (signal?: AbortSignal) => revision(send('/ai/settings', 'GET', undefined, signal), tenantAiSettingsSchema),
    tenantAiUsageReport({ period, group }: { readonly period?: string; readonly group?: AiUsageGroup } = {}, signal?: AbortSignal) {
      const query = new URLSearchParams()
      if (period) query.set('period', period)
      if (group) query.set('group', group)
      return json(send(query.size ? `/ai/usage/report?${query}` : '/ai/usage/report', 'GET', undefined, signal), aiUsageReportSchema)
    },
    platformAiUsageReport({ period, cursor }: { readonly period?: string; readonly cursor?: string } = {}, signal?: AbortSignal) {
      const query = new URLSearchParams()
      if (period) query.set('period', period)
      if (cursor) query.set('cursor', cursor)
      return json(send(query.size ? `${platformAiUsage}?${query}` : platformAiUsage, 'GET', undefined, signal), platformAiUsageReportSchema)
    },
    updateTenantAiSettings: (input: {
      readonly selection: TenantAiSelectionInput | null
      readonly glossary?: AiTranslationGlossary
      readonly apiKey?: string
      readonly privacy?: NonNullable<TenantAiSettings['privacy']>
    }, etag: string) =>
      update('/ai/settings', tenantAiSettingsSchema, input, etag),
    testTenantAiConnection: (signal?: AbortSignal) => json(send('/ai/connection', 'POST', undefined, signal), aiConnectionSchema),
    testAiFeatureConnection: (feature: import('@wrongform/schema').AiFeature, signal?: AbortSignal) =>
      json(send('/ai/connection?' + new URLSearchParams({ feature }), 'POST', undefined, signal), aiConnectionSchema),
    testAiFallbackConnection: (signal?: AbortSignal) =>
      json(send('/ai/connection?target=fallback', 'POST', undefined, signal), aiConnectionSchema),
    platformModelPrices: (signal?: AbortSignal) => revision(send(platformPricing, 'GET', undefined, signal), modelPricesSchema),
    updatePlatformModelPrice: (input: ModelPriceInput, etag: string) => update(platformPricing, modelPricesSchema, input, etag),
    platformPlans: (cursor?: string | null, signal?: AbortSignal) => json(send(withCursor(platformPlans, cursor), 'GET', undefined, signal), platformPlansSchema),
    platformPlan: (id: string, signal?: AbortSignal) => revision(send(resource(platformPlans, id), 'GET', undefined, signal), platformPlanSchema),
    createPlatformPlan: (input: PlatformPlanInput, key?: string) => create(platformPlans, platformPlanSchema, input, key),
    updatePlatformPlan: (id: string, input: PlatformPlanPatch, etag: string) => update(resource(platformPlans, id), platformPlanSchema, input, etag),
    platformPlugins: (cursor?: string | null, signal?: AbortSignal) => json(send(withCursor(platformPlugins, cursor), 'GET', undefined, signal), platformPluginsSchema),
    approvePlatformPlugin: (id: string, candidate: string) =>
      json(send(`${resource(platformPlugins, id)}/approve-permissions`, 'POST', { candidate }), platformPluginApprovalSchema),
    platformAuditChecks: (signal?: AbortSignal) => json(send('/api/platform/v1/audit-checks', 'GET', undefined, signal), platformAuditChecksSchema),
    platformHealth: (signal?: AbortSignal) => json(send('/api/platform/v1/health', 'GET', undefined, signal, { acceptStatus: 503 }), platformHealthSchema),
    platformQueues: (cursor?: string | null, signal?: AbortSignal) => json(send(jobsPage('queues', cursor), 'GET', undefined, signal), platformQueuesSchema),
    platformDeliveries: (cursor?: string | null, signal?: AbortSignal) => json(send(jobsPage('dead', cursor), 'GET', undefined, signal), platformDeliveriesSchema),
    async retryPlatformDelivery(id: string) { await send(`${resource(platformJobs, id)}/retry`, 'POST') },
    members: (cursor?: string | null, signal?: AbortSignal) => json(send(withCursor('/members', cursor), 'GET', undefined, signal), managementPages.members),
    webhooks: (archived: boolean, cursor?: string | null, signal?: AbortSignal) => {
      const query = new URLSearchParams({ ...(archived && { archived: 'true' }), ...(cursor && { cursor }) })
      return json(send(query.size ? `/webhooks?${query}` : '/webhooks', 'GET', undefined, signal), webhookPage)
    },
    webhook: (id: string, signal?: AbortSignal) => revision(send(resource('/webhooks', id), 'GET', undefined, signal), webhookSettings),
    createWebhook: (input: WebhookInput, key: string) =>
      revision(send('/webhooks', 'POST', input, undefined, { headers: { 'Idempotency-Key': key } }), issuedWebhook),
    updateWebhook: (id: string, input: WebhookUpdate, etag: string) => update(resource('/webhooks', id), webhookSettings, input, etag),
    archiveWebhook: (id: string, etag: string) => remove(resource('/webhooks', id), etag),
    webhookDeliveries: (id: string, cursor?: string | null, signal?: AbortSignal) =>
      json(send(withCursor(webhookDeliveries(id), cursor), 'GET', undefined, signal), webhookDeliveryPage),
    webhookDelivery: (id: string, deliveryId: string, signal?: AbortSignal) =>
      json(send(resource(webhookDeliveries(id), deliveryId), 'GET', undefined, signal), webhookDeliveryDetail),
    redeliverWebhook: (id: string, deliveryId: string, key: string) =>
      json(send(`${resource(webhookDeliveries(id), deliveryId)}/redeliver`, 'POST', undefined, undefined,
        { headers: { 'Idempotency-Key': key } }), webhookDelivery),
    member: (id: string, signal?: AbortSignal) => revision(send(resource('/members', id), 'GET', undefined, signal), member),
    inviteMember: (input: { email: string; roleId: string }, key?: string) => create('/members', invitationSchema, input, key),
    updateMember: (id: string, input: { roleId: string }, etag: string) => update(resource('/members', id), member, input, etag),
    removeMember: (id: string, etag: string) => remove(resource('/members', id), etag),
    roles: (cursor?: string | null, signal?: AbortSignal) => json(send(withCursor('/roles', cursor), 'GET', undefined, signal), managementPages.roles),
    role: (id: string, signal?: AbortSignal) => revision(send(resource('/roles', id), 'GET', undefined, signal), role),
    createRole: (input: RoleInput & { key: string }, key?: string) => create('/roles', role, input, key),
    updateRole: (id: string, input: Partial<RoleInput>, etag: string) => update(resource('/roles', id), role, input, etag),
    archiveRole: (id: string, etag: string) => remove(resource('/roles', id), etag),
    workspaces: (cursor?: string | null, signal?: AbortSignal) => json(send(withCursor('/workspaces', cursor), 'GET', undefined, signal), managementPages.workspaces),
    workspace: (id: string, signal?: AbortSignal) => revision(send(resource('/workspaces', id), 'GET', undefined, signal), workspace),
    createWorkspace: (input: WorkspaceInput, key?: string) => create('/workspaces', workspace, input, key),
    updateWorkspace: (id: string, input: Partial<WorkspaceInput>, etag: string) => update(resource('/workspaces', id), workspace, input, etag),
    archiveWorkspace: (id: string, etag: string) => remove(resource('/workspaces', id), etag),
    grants: (workspaceId: string, cursor?: string | null, signal?: AbortSignal) => json(send(withCursor(grants(workspaceId), cursor), 'GET', undefined, signal), managementPages.grants),
    grant: (workspaceId: string, id: string, signal?: AbortSignal) => revision(send(resource(grants(workspaceId), id), 'GET', undefined, signal), grant),
    createGrant: (workspaceId: string, input: GrantInput, key?: string) => create(grants(workspaceId), grant, input, key),
    updateGrant: (workspaceId: string, id: string, permissions: readonly string[], etag: string) => update(resource(grants(workspaceId), id), grant, { permissions }, etag),
    revokeGrant: (workspaceId: string, id: string, etag: string) => remove(resource(grants(workspaceId), id), etag),
    apiKeys: (cursor?: string | null, signal?: AbortSignal) => json(send(withCursor('/api-keys', cursor), 'GET', undefined, signal), managementPages.apiKeys),
    createApiKey: (input: ApiKeyInput, key?: string) => create('/api-keys', issuedKeySchema, input, key),
    revokeApiKey: (id: string) => remove(resource('/api-keys', id)),
  }
}

export type WrongformClient = ReturnType<typeof createManagementClient> & ReturnType<typeof createAccountSecurityClient>
  & ReturnType<typeof createPasskeyClient> & ReturnType<typeof createOidcManagementClient> & ReturnType<typeof createSamlManagementClient>
  & ReturnType<typeof createScimManagementClient> & ReturnType<typeof createTenantSecuritySettingsClient> & ReturnType<typeof createTenantScriptClient>
  & ReturnType<typeof createLegalHoldClient> & ReturnType<typeof createFormEditorClient> & ReturnType<typeof createTenantRetentionPolicyClient>
  & ReturnType<typeof createWorkflowDesignClient> & ReturnType<typeof createDashboardClient> & ReturnType<typeof createGoogleSheetsClient>

export function createWrongformClient(options: WrongformClientOptions = {}): WrongformClient {
  const send = createWrongformRequest(options)
  return Object.assign(createManagementClient(options, send), createAccountSecurityClient(send), createPasskeyClient(send),
    createGoogleSheetsClient(send),
    createOidcManagementClient(send), createSamlManagementClient(send), createScimManagementClient(send), createTenantSecuritySettingsClient(send),
    createTenantScriptClient(send), createLegalHoldClient(send), createFormEditorClient(send), createTenantRetentionPolicyClient(send),
    createWorkflowDesignClient(send), createDashboardClient(send))
}

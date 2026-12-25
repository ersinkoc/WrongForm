# Plugin SDK public API

Bu dosya `pnpm sdk:api` ile üretilir.

## `@wrongform/plugin-sdk`

```ts
import { H as HookName, V as VldSchema } from './client-C7gS7fdU.js';
export { A as AddressChoices, a as AddressFormatDef, b as AdminPageDef, c as AdminPageProps, d as AiChatRequest, e as AiChunk, f as AiContentPart, g as AiFacade, h as AiMessage, i as AiModelInfo, j as AiProviderDef, k as AiProviderHttpError, l as AiResponseData, m as AiToolCall, n as AiToolContext, o as AiToolDef, p as AiToolSpec, q as AssigneeSpec, r as AuthProviderDef, s as AuthRouteRegistrar, B as BlockDef, t as BuilderContext, u as BuilderLintContext, v as BuilderLintDef, w as BuilderPanelDef, x as BuilderPanelProps, C as ClamAvScan, y as ClientComponent, D as DashboardWidgetDef, z as DashboardWidgetInspectorProps, E as DashboardWidgetProps, F as DashboardWidgetReport, G as DataSourceContext, I as DataSourceDef, J as DisplayRendererProps, K as DocumentsFacade, L as EnqueueJobOptions, M as EventData, N as EventEnvelope, O as EventHandler, P as EventHandlerContext, Q as EventSubject, R as ExportColumn, S as ExportDeflate, T as ExportFile, U as ExportFormatDef, W as ExportRow, X as ExportTable, Y as ExportWriteInput, Z as FieldCheckIssue, _ as FieldPreset, $ as FieldPrintContext, a0 as FieldReceipt, a1 as FieldRendererProps, a2 as FieldTypeDef, a3 as FieldValidateContext, a4 as FileInfo, a5 as FileOwner, a6 as FilesFacade, a7 as FormContributionRegistries, a8 as FormSummary, a9 as FormTemplateDef, aa as FormsFacade, ab as HookActor, ac as HookContext, ad as HookHandler, ae as HookInput, af as HookInvocation, ag as HookIssue, ah as HookMap, ai as HookOptions, aj as HookOutput, ak as HttpMethod, al as InboxActionDef, am as JobContext, an as JobDefinitionOptions, ao as JobHandler, ap as KmsProviderDef, aq as LocaleRegistry, ar as MagicLinkDestination, as as MagicLinkIdentity, at as MagicLinkOrigin, au as MagicLinkProvider, av as MagicLinkSession, aw as MapApi, ax as MapAttribution, ay as MapPlace, az as MapProviderDef, aA as MapSearchDef, aB as MapTile, aC as Margins, aD as NamedComponentRegistry, aE as NamedContribution, aF as NotifyChannelDef, aG as NotifyContext, aH as NotifyFacade, aI as NotifyMessage, aJ as NotifyResult, aK as OidcClientConfiguration, aL as OidcProof, aM as OidcProvider, aN as OidcTransport, aO as OllamaTransport, aP as PageOptions, aQ as PaperOrientation, aR as PaperSize, aS as PasskeyCredential, aT as PasskeyProvider, aU as PasskeyRegistration, aV as PasskeyScope, aW as PasskeyVerification, aX as PasswordCredentials, aY as PasswordVerifier, aZ as PaymentCheckoutAccount, a_ as PaymentIntent, a$ as PaymentIntentInput, b0 as PaymentProviderDef, b1 as PaymentProviderWebhookResult, b2 as PaymentRefundInput, b3 as PaymentRefundResult, b4 as PaymentRefunds, b5 as PdfElementDef, b6 as PdfElementInspectorProps, b7 as PdfElementMetadata, b8 as PdfElementRenderModel, b9 as PdfLayoutAssets, ba as PdfLayoutDef, bb as PdfLayoutEditorDef, bc as PdfLayoutEditorForm, bd as PdfLayoutEditorProps, be as PdfLayoutElementEditor, bf as PdfLayoutImage, bg as PdfLayoutRenderSource, bh as PdfOverlayAcroBinding, bi as PdfOverlayAcroFormEditorProps, bj as PdfOverlayBinding, bk as PdfOverlayCandidate, bl as PdfOverlayCanvasProps, bm as PdfOverlayCharacterBoxes, bn as PdfOverlayDef, bo as PdfOverlayDraft, bp as PdfOverlayField, bq as PdfOverlayFontFamily, br as PdfOverlayImage, bs as PdfOverlayInfo, bt as PdfOverlayPlacementFrame, bu as PdfOverlayPlacementInspectorProps, bv as PdfOverlayPlacementStyle, bw as PdfOverlayPlan, bx as PdfOverlayRect, by as PdfOverlayRenderSource, bz as PdfOverlayTemplateDeserializer, bA as PdfOverlayTemplateSerializer, bB as PdfRasterOptions, bC as PdfRasterPage, bD as PdfRect, bE as PdfRenderInput, bF as PdfRendererDef, bG as PdfRendererTransport, bH as PhoneMetaDef, bI as PluginAuditContext, bJ as PluginConfigContext, bK as PluginDbContext, bL as PluginEventContext, bM as PluginHttpContext, bN as PluginJobContext, bO as PluginKvContext, bP as PluginLogger, bQ as PluginNetContext, bR as PluginRouteContext, bS as PluginRouteOptions, bT as PluginSecretContext, bU as PluginSetup, bV as PluginWebhookSender, bW as PluginWebhookTransport, bX as PrintContext, bY as PrintModel, bZ as PublishedFormVersion, b_ as RemoteValidatorContext, b$ as RemoteValidatorDef, c0 as ResultPage, c1 as RouteHandler, c2 as RunOutcome, c3 as RuntimeContext, c4 as SamlClientConfiguration, c5 as SamlProvider, c6 as SamlServiceProvider, c7 as ScannerDef, c8 as ScimDiscovery, c9 as ScimDiscoveryCollection, ca as ScimGroupChange, cb as ScimGroupInput, cc as ScimGroupProtocol, cd as ScimGroupRecord, ce as ScimInput, cf as ScimInputError, cg as ScimPageQuery, ch as ScimResource, ci as ScimUserChange, cj as ScimUserInput, ck as ScimUserProtocol, cl as ScimUserRecord, cm as ServerContext, cn as SigningIdentityUnavailableError, co as SigningProviderDef, cp as SqlRow, cq as SqlTag, cr as SqlValue, cs as StepContext, ct as StepId, cu as StepResult, cv as StorageAdapterDef, cw as StorageDriver, cx as SubmissionCondition, cy as SubmissionDetail, cz as SubmissionListItem, cA as SubmissionPatch, cB as SubmissionQuery, cC as SubmissionQueryField, cD as SubmissionSummary, cE as SubmissionsFacade, cF as TaskRecord, cG as TaskSpec, cH as TenantSecretValidator, cI as TotpConfirmation, cJ as TotpEnrollment, cK as TotpProvider, cL as TotpSessionProof, cM as UploadApi, cN as ValidateContext, cO as ValidatorDef, cP as VerifiedOidcIdentity, cQ as VerifiedSamlIdentity, cR as WebhookPost, cS as WebhookPostResult, cT as WebhookSend, cU as WidgetQueryContext, cV as WorkflowActions, cW as WorkflowDefinition, cX as WorkflowInspectorOption, cY as WorkflowInspectorProps, cZ as WorkflowOutcomeContext, c_ as WorkflowRecipient, c$ as WorkflowStep, d0 as WorkflowStepDef, d1 as WorkflowTransition, d2 as WorkflowTriggerDef, d3 as defineBlock, d4 as defineBuilder, d5 as defineDataSource, d6 as defineFieldType, d7 as defineFunction, d8 as definePrint, d9 as defineRemoteValidator, da as defineRuntime, db as defineServer, dc as defineValidator, dd as overlayCharacterPitch, de as printableFieldNodes } from './client-C7gS7fdU.js';
import { Text, FormSchemaDiff, FormSchema, FormValues, WorkflowTaskFilters, WorkflowTaskDecision, AggregateQuery } from '@wrongform/schema';
export { Address, AiFeature, BlockFragment, DisplayPrintBlock, FieldNode, FieldPrintChecklist, FieldPrintTable, FieldPrintValue, FileRef, FormSchema, FormValues, LocaleFieldData, Money, Option, RegisteredAddressMetadata, RegisteredPhoneMetadata, ScoreQuestion, ScoreRange, SlaSpec, Text, Value, addressMetadata, addressSchema, calendarDateFormatter, checkoutFieldMappingSchema, choiceSourceSchema, currencyFractionDigits, dashboardAskConfigSchema, dashboardDistributionConfigSchema, dashboardFormConfigSchema, dashboardMetricConfigSchema, dashboardSavedViewConfigSchema, dashboardWorkflowConfigSchema, dataKeySchema, durationMilliseconds, exprSchema, fileRefSchema, formattingLocale, localeFieldData, maxEmailPdfBytes, aggregateQuerySchema as mcpSubmissionAggregateSchema, workflowTaskDecisionSchema as mcpTaskDecisionSchema, workflowTaskFiltersSchema as mcpTaskFiltersSchema, workflowTaskIdSchema as mcpTaskIdSchema, moneySchema, normalizeJsonSchema, optionSchema, parseInterpolation, paymentFieldPropsSchema, phoneMetadata, printSettingsSchema, repeatPropsSchema, resolveText, scoreQuestionSchema, scoreQuestionsSchema, scoreRangeSchema, sectionPropsSchema, selectPublishedAnalyticsEvents, textSchema, valueSchema, workflowActionSummaryKeysSchema, workflowAssigneeSchema, dataKeySchema as workflowDataKeySchema, workflowDurationSchema, formValuesSchema as workflowFormValuesSchema, workflowSlaSchema, workflowStepIdSchema, textSchema as workflowTextSchema } from '@wrongform/schema';
export { ContributionIssue, EvaluationBudget, EvaluationScope, ExprCallContext, ExprFunctionDef, ExprFunctionSignature, ExprRecord, ExprType, ExprValue, Expression, FieldData, FieldValidationContext, NodeState, evaluateExpression, expressionChildren, matchSafePattern, parseExpression, standardFunctions } from '@wrongform/engine';
import { SubmissionListItem, SubmissionsPage, PatchSubmissionMetadata, SubmissionMetadata, SubmissionNoteReceipt, SubmissionSummary, ExportFormat } from '@wrongform/schema/inbox';
export { documentTemplateIdSchema as mcpDocumentTemplateIdSchema, exportFormatSchema as mcpExportFormatSchema, patchSubmissionMetadataSchema as mcpSubmissionMetadataSchema, createSubmissionNoteSchema as mcpSubmissionNoteSchema } from '@wrongform/schema/inbox';
import { Query } from '@wrongform/schema/query';
export { querySchema as mcpSubmissionQuerySchema } from '@wrongform/schema/query';
import '@oxog/vld';

type PluginTrust = 'core' | 'platform';
type PluginEntry = 'server' | 'runtime' | 'builder' | 'print';
type PluginConfigScope = 'platform' | 'tenant' | 'both';
type PluginContribution = 'fields' | 'validators' | 'functions' | 'dataSources' | 'remoteValidators' | 'blocks' | 'templates' | 'storage' | 'antivirus' | 'pdfRenderers' | 'pdfLayouts' | 'pdfOverlays' | 'pdfElements' | 'exports' | 'notifyChannels' | 'aiProviders' | 'aiTools' | 'authProviders' | 'kmsProviders' | 'workflowSteps' | 'workflowTriggers' | 'paymentProviders' | 'signingProviders' | 'mapProviders' | 'locales' | 'adminPages' | 'inboxActions' | 'dashboardWidgets' | 'builderPanels' | 'builderLints' | 'httpRoutes' | 'jobs';
type PluginPermission = `hooks:${HookName}` | `events:subscribe:${string}` | `network:${string}` | 'storage:own' | 'forms:read' | 'submissions:read' | 'submissions:write' | 'files:read' | 'files:write' | 'documents:generate' | 'notify:send' | 'ai:invoke' | 'http:routes' | 'jobs' | 'secrets' | 'tenants:iterate' | 'audit:capture' | 'webhooks:deliver' | 'identity:passwords' | 'identity:totp' | 'identity:magic-links' | 'identity:passkeys' | 'identity:oidc' | 'identity:saml' | 'identity:scim';
interface PluginSecretDefinition {
    readonly name: string;
    readonly scope: 'tenant' | 'platform';
    readonly label: Text;
}
interface PluginManifest<Config = unknown> {
    readonly id: string;
    readonly version: string;
    readonly engine: string;
    readonly displayName: Text;
    readonly description: Text;
    readonly author: string;
    readonly license: string;
    readonly homepage?: string;
    readonly trust: PluginTrust;
    readonly dependsOn?: Readonly<Record<string, string>>;
    readonly functionsNamespace?: string;
    readonly contributes?: readonly PluginContribution[];
    readonly permissions?: readonly PluginPermission[];
    readonly config?: VldSchema<Config>;
    readonly configScope?: PluginConfigScope;
    readonly secrets?: readonly PluginSecretDefinition[];
    readonly entries: Readonly<Partial<Record<PluginEntry, string>>>;
}
declare function definePlugin<const Manifest extends PluginManifest>(manifest: Manifest): Manifest;

interface ServerEvent {
    readonly type: string;
    readonly data: string;
}
declare function readServerEvents(response: Response): AsyncIterable<ServerEvent>;

interface FormProofChallenge {
    readonly challenge: string;
    readonly difficulty: 16 | 20;
    readonly expiresAt: string;
    readonly sig: string;
}
interface FormProofSolution extends FormProofChallenge {
    readonly nonce: number;
}
interface FormProofScope {
    readonly tenantId: string;
    readonly linkId: string;
    readonly versionId: string;
    readonly level: 'low' | 'high';
}
type FormProofFactory = (key: Uint8Array) => {
    issue(scope: FormProofScope, now: Date): Promise<FormProofChallenge>;
    verify(scope: FormProofScope, solution: FormProofSolution, now: Date): Promise<boolean>;
};
type FormSubmissionGuard = (input: {
    readonly honeypotEnabled: boolean;
    readonly honeypotValue: string;
    readonly minFillSeconds: number;
    readonly elapsedMs: number;
}) => 'allow' | 'reject';

declare function readStorageParts(body: ReadableStream<Uint8Array>, size: number, partSize: number): AsyncGenerator<Uint8Array<ArrayBuffer>>;

interface McpFormListInput {
    readonly limit?: number;
    readonly cursor?: string;
}
interface McpFormListItem {
    readonly id: string;
    readonly title: string;
    readonly slug: string;
    readonly status: 'draft' | 'published' | 'closed' | 'archived';
    readonly workspaceId: string;
    readonly currentVersion: number | null;
}
interface McpFormList {
    readonly items: readonly McpFormListItem[];
    readonly nextCursor: string | null;
}
type McpFormListResult = McpFormList | {
    readonly error: 'invalidCursor' | 'accessDenied';
};
interface McpFormSnapshotInput {
    readonly formId: string;
    readonly version?: number;
}
interface McpFormSnapshot {
    readonly formId: string;
    readonly title: string;
    readonly source: {
        readonly kind: 'draft';
        readonly revision: number;
    } | {
        readonly kind: 'published';
        readonly version: number;
    };
    readonly description: string;
    readonly schema: FormSchema;
    readonly redacted: boolean;
}
/** Request-local access to the operations authorized by the installation. */
interface McpRequestServices {
    readonly readPayload: () => Promise<{
        readonly ok: true;
        readonly value: unknown;
    } | {
        readonly ok: false;
    }>;
    readonly listForms?: (input: McpFormListInput) => Promise<McpFormListResult>;
    readonly getForm?: (input: McpFormSnapshotInput) => Promise<McpFormSnapshot | null>;
    readonly listFormWorkspaces?: (input: McpFormListInput) => Promise<McpToolOutcome<McpFormWorkspaceList>>;
    readonly createForm?: (input: McpFormCreationInput) => Promise<McpToolOutcome<McpFormCreated>>;
    readonly publishForm?: (input: McpFormPublicationInput) => Promise<McpToolOutcome<McpFormPublished>>;
    readonly proposeFormChanges?: (input: McpFormProposalInput) => Promise<McpToolOutcome<McpFormProposal>>;
    readonly applyFormChanges?: (input: McpApplyFormChangesInput) => Promise<McpToolOutcome<McpFormChangesApplied>>;
    readonly querySubmissions?: (input: McpSubmissionQueryInput) => Promise<McpToolOutcome<McpSubmissionPage>>;
    readonly updateSubmission?: (input: McpSubmissionUpdateInput) => Promise<McpToolOutcome<McpSubmissionUpdateResult>>;
    readonly getSubmission?: (id: string) => Promise<McpToolOutcome<McpSubmissionRecord>>;
    readonly listMyTasks?: (input: WorkflowTaskFilters) => Promise<McpToolOutcome<McpWorkflowTaskList>>;
    readonly completeTask?: (input: McpWorkflowTaskDecision) => Promise<McpToolOutcome<McpWorkflowTaskCompleted>>;
    readonly generateDocument?: (input: McpDocumentGenerationInput) => Promise<McpToolOutcome<McpDocumentQueued>>;
    readonly exportSubmissions?: (input: McpSubmissionExportInput) => Promise<McpToolOutcome<McpSubmissionExportQueued>>;
    readonly aggregateSubmissions?: (input: McpSubmissionAggregateInput) => Promise<McpToolOutcome<McpSubmissionAggregate>>;
}
type McpTransport = (headers: Headers, services: McpRequestServices) => Promise<Response>;
interface McpFormCreationInput {
    readonly title: string;
    readonly workspaceId: string;
    readonly idempotencyKey: string;
    readonly source: {
        readonly kind: 'schema';
        readonly schema: unknown;
    } | {
        readonly kind: 'description';
        readonly prompt: string;
        readonly locale?: string;
        readonly mode?: 'single' | 'wizard';
    };
}
interface McpFormPublicationInput {
    readonly formId: string;
    readonly expectedDraftRev: number;
    readonly idempotencyKey: string;
    readonly notes?: string;
}
type McpToolOutcome<Result> = Result | {
    readonly error: string;
};
interface McpFormWorkspaceList {
    readonly items: readonly {
        readonly id: string;
        readonly name: string;
    }[];
    readonly nextCursor: string | null;
}
interface McpFormCreated {
    readonly id: string;
    readonly title: string;
    readonly workspaceId: string;
    readonly draftRev: number;
}
interface McpFormPublished {
    readonly id: string;
    readonly formId: string;
    readonly version: number;
    readonly draftRev: number;
    readonly publishedAt: string;
}
interface McpFormChanges {
    readonly formId: string;
    readonly operations: readonly unknown[];
    readonly label?: string;
}
interface McpFormProposalInput extends McpFormChanges {
    readonly expectedDraftRev: number;
}
interface McpApplyFormChangesInput extends McpFormChanges {
    readonly confirmation: string;
    readonly idempotencyKey: string;
}
interface McpFormProposal {
    readonly confirmation: string;
    readonly expiresAt: string;
    readonly expectedDraftRev: number;
    readonly changes: FormSchemaDiff;
    readonly redacted: boolean;
}
interface McpFormChangesApplied {
    readonly formId: string;
    readonly draftRev: number;
    readonly applied: number;
}
interface McpSubmissionQueryInput extends McpFormListInput {
    readonly formId: string;
    readonly query?: Query;
}
interface McpSubmissionPage {
    readonly items: readonly Omit<SubmissionListItem, 'meta' | 'respondentEmail'>[];
    readonly fields: SubmissionsPage['fields'];
    readonly nextCursor: string | null;
}
type McpSubmissionRecord = Omit<SubmissionSummary, 'meta' | 'respondentEmail'> & {
    readonly values: FormValues;
    readonly revisionTag: string;
};
type McpSubmissionUpdateInput = {
    readonly action: 'metadata';
    readonly submissionId: string;
    readonly revisionTag: string;
    readonly patch: PatchSubmissionMetadata;
} | {
    readonly action: 'note';
    readonly submissionId: string;
    readonly text: string;
    readonly idempotencyKey: string;
};
type McpSubmissionUpdateResult = (SubmissionMetadata & {
    readonly revisionTag: string;
}) | SubmissionNoteReceipt;
interface McpSubmissionAggregateInput {
    readonly formId: string;
    readonly query: AggregateQuery;
}
interface McpSubmissionAggregate {
    readonly rows: readonly Readonly<Record<string, string | number | boolean | null>>[];
    readonly suppressed: boolean;
}
interface McpDocumentGenerationInput {
    readonly submissionId: string;
    readonly templateId?: string;
    readonly idempotencyKey: string;
}
interface McpDocumentQueued {
    readonly id: string;
    readonly status: 'queued';
}
interface McpSubmissionExportInput {
    readonly formId: string;
    readonly format: ExportFormat;
    readonly idempotencyKey: string;
}
interface McpSubmissionExportQueued {
    readonly id: string;
    readonly status: 'queued';
}
type McpWorkflowTaskDecision = Omit<WorkflowTaskDecision, 'values'> & {
    readonly taskId: string;
};
interface McpWorkflowTaskCompleted {
    readonly taskId: string;
    readonly status: 'completed';
}
interface McpWorkflowTaskList {
    readonly items: readonly {
        readonly id: string;
        readonly runId: string;
        readonly submissionId: string;
        readonly formId: string;
        readonly name: string;
        readonly formTitle?: string;
        readonly title: Readonly<Record<string, string>>;
        readonly responseNumber?: number;
        readonly allowedDecisions: readonly WorkflowTaskDecision['decision'][];
        readonly requireComment: 'never' | 'onReject' | 'always';
        readonly createdAt: string;
        readonly dueAt?: string | null;
        readonly completion?: {
            readonly decision: WorkflowTaskDecision['decision'];
            readonly at: string;
        };
    }[];
}

export { HookName, VldSchema, definePlugin, readServerEvents, readStorageParts };
export type { FormProofChallenge, FormProofFactory, FormProofScope, FormProofSolution, FormSubmissionGuard, McpApplyFormChangesInput, McpDocumentGenerationInput, McpDocumentQueued, McpFormChanges, McpFormChangesApplied, McpFormCreated, McpFormCreationInput, McpFormList, McpFormListInput, McpFormListItem, McpFormListResult, McpFormProposal, McpFormProposalInput, McpFormPublicationInput, McpFormPublished, McpFormSnapshot, McpFormSnapshotInput, McpFormWorkspaceList, McpRequestServices, McpSubmissionAggregate, McpSubmissionAggregateInput, McpSubmissionExportInput, McpSubmissionExportQueued, McpSubmissionPage, McpSubmissionQueryInput, McpSubmissionRecord, McpSubmissionUpdateInput, McpSubmissionUpdateResult, McpToolOutcome, McpTransport, McpWorkflowTaskCompleted, McpWorkflowTaskDecision, McpWorkflowTaskList, PluginConfigScope, PluginContribution, PluginEntry, PluginManifest, PluginPermission, PluginSecretDefinition, PluginTrust, ServerEvent };
```

## `@wrongform/plugin-sdk/client`

```ts
export { ContributionIssue, EvaluationBudget, EvaluationScope, ExprCallContext, ExprFunctionDef, ExprFunctionSignature, ExprRecord, ExprType, ExprValue, Expression, FieldData, FieldValidationContext, NodeState, evaluateExpression, expressionChildren, matchSafePattern, parseExpression, standardFunctions } from '@wrongform/engine';
export { Address, BlockFragment, DisplayPrintBlock, FieldNode, FieldPrintChecklist, FieldPrintTable, FieldPrintValue, FileRef, FormSchema, FormValues, LocaleFieldData, Money, Option, RegisteredAddressMetadata, RegisteredPhoneMetadata, ScoreQuestion, ScoreRange, Text, Value, addressMetadata, addressSchema, calendarDateFormatter, checkoutFieldMappingSchema, choiceSourceSchema, currencyFractionDigits, dataKeySchema, exprSchema, fileRefSchema, formattingLocale, localeFieldData, moneySchema, optionSchema, parseInterpolation, paymentFieldPropsSchema, phoneMetadata, printSettingsSchema, repeatPropsSchema, resolveText, scoreQuestionSchema, scoreQuestionsSchema, scoreRangeSchema, sectionPropsSchema, textSchema, valueSchema } from '@wrongform/schema';
export { A as AddressChoices, a as AddressFormatDef, c as AdminPageProps, B as BlockDef, t as BuilderContext, u as BuilderLintContext, v as BuilderLintDef, w as BuilderPanelDef, x as BuilderPanelProps, y as ClientComponent, z as DashboardWidgetInspectorProps, E as DashboardWidgetProps, G as DataSourceContext, I as DataSourceDef, J as DisplayRendererProps, Z as FieldCheckIssue, _ as FieldPreset, $ as FieldPrintContext, a0 as FieldReceipt, a1 as FieldRendererProps, a2 as FieldTypeDef, a3 as FieldValidateContext, a7 as FormContributionRegistries, aq as LocaleRegistry, aw as MapApi, ax as MapAttribution, ay as MapPlace, aB as MapTile, aD as NamedComponentRegistry, aE as NamedContribution, a_ as PaymentIntent, b6 as PdfElementInspectorProps, b7 as PdfElementMetadata, b8 as PdfElementRenderModel, bb as PdfLayoutEditorDef, bc as PdfLayoutEditorForm, bd as PdfLayoutEditorProps, be as PdfLayoutElementEditor, bh as PdfOverlayAcroBinding, bi as PdfOverlayAcroFormEditorProps, bj as PdfOverlayBinding, bl as PdfOverlayCanvasProps, bm as PdfOverlayCharacterBoxes, bo as PdfOverlayDraft, bt as PdfOverlayPlacementFrame, bu as PdfOverlayPlacementInspectorProps, bv as PdfOverlayPlacementStyle, bx as PdfOverlayRect, bz as PdfOverlayTemplateDeserializer, bA as PdfOverlayTemplateSerializer, bH as PhoneMetaDef, bU as PluginSetup, bX as PrintContext, bY as PrintModel, b_ as RemoteValidatorContext, b$ as RemoteValidatorDef, c3 as RuntimeContext, cM as UploadApi, cN as ValidateContext, cO as ValidatorDef, V as VldSchema, cX as WorkflowInspectorOption, cY as WorkflowInspectorProps, d3 as defineBlock, d4 as defineBuilder, d5 as defineDataSource, d6 as defineFieldType, d7 as defineFunction, d8 as definePrint, d9 as defineRemoteValidator, da as defineRuntime, dc as defineValidator, dd as overlayCharacterPitch, de as printableFieldNodes } from './client-C7gS7fdU.js';
import '@oxog/vld';
```

## Shared declarations

### Shared declarations in `dist/client-C7gS7fdU.d.ts`

```ts
import { ExprType, FieldData, FieldValidationContext, ContributionIssue, ExprFunctionDef, NodeState, EvaluationScope, FormState } from '@wrongform/engine';
import { Option, Text, PhoneMeta, BlockFragment, Node, FormSchema, Issue, FieldNode, DigitizeFieldHint, FieldPrintValue, DisplayPrintBlock, AiFeature, PageId, NodeId, NodeType, FormAnalyticsFunnel, FormChoiceDistribution, DashboardWorkflow, FileRef, DisplayNode, FormValues, Expr, SlaSpec, DataKey, PrintSettings } from '@wrongform/schema';
import { v } from '@oxog/vld';

type VldSchema<Value = unknown> = v.Schema<Value, unknown, unknown>;
type PluginSetup<Context> = (context: Context) => void | Promise<void>;
interface NamedContribution {
    readonly name: string;
}
type ClientComponent<Props> = (props: Props) => unknown;
type AddressChoices = {
    readonly kind: 'list';
    readonly options: readonly Option[];
} | {
    readonly kind: 'dependent';
    readonly parent: string;
    readonly byValue: Readonly<Record<string, readonly Option[]>>;
};
interface AddressFormatDef {
    readonly country: string;
    readonly fields: readonly {
        readonly key: string;
        readonly label: Text;
        readonly required: boolean;
        readonly dataSource?: string;
        readonly choices?: AddressChoices;
        readonly pattern?: string;
    }[];
    readonly printTemplate: string;
}
type PhoneMetaDef = PhoneMeta;
interface LocaleRegistry {
    registerMessages(locale: string, messages: Readonly<Record<string, string>>): void;
    registerAddressFormat(definition: AddressFormatDef): void;
    registerPhoneMeta(definition: PhoneMetaDef): void;
}

type FieldValidateContext = FieldValidationContext;
type ValidateContext = FieldValidationContext;
interface FieldCheckIssue extends Pick<Issue, 'severity' | 'path'> {
    readonly code: string;
    readonly message?: string;
}
/** A ready-made starting point that the builder lists next to the field type. */
interface FieldPreset<Props> {
    readonly name: string;
    readonly label: Text;
    readonly help?: Text;
    readonly props: Props;
    /** Marks the new field as personal data. Falls back to `pii` of the field type. */
    readonly sensitive?: boolean;
}
/** A result that the respondent sees after the response is received. */
interface FieldReceipt {
    readonly value: string;
    readonly title?: string;
    readonly text?: string;
}
interface FieldDefinition<Props, Value> {
    readonly name: string;
    readonly version: number;
    readonly category: 'basic' | 'choice' | 'date' | 'media' | 'structure' | 'computed' | 'display' | 'locale' | 'payment';
    readonly icon: string;
    readonly label: Text;
    readonly propsSchema: VldSchema<Props>;
    readonly defaultProps: NoInfer<Props>;
    readonly presets?: readonly FieldPreset<NoInfer<Props>>[];
    readonly defaultValueExpression?: string;
    readonly managedValueExpression?: (props: Props) => string | undefined;
    readonly designOnly?: (props: Props) => boolean;
    readonly exprType: ExprType | ((props: Props) => ExprType);
    readonly expressions?: Readonly<Record<string, ExprType>>;
    readonly textTemplates?: readonly string[];
    readonly normalize?: (raw: unknown, props: Props, fieldData?: FieldData) => Value | null;
    readonly isEmpty?: (value: Value, props: Props) => boolean;
    /** Derives the effective answer from the stored one, for example by dropping members that an expression hides. */
    readonly resolveValue?: (value: Value, props: Props, expressionProps: Readonly<Record<string, unknown>>) => Value | null;
    /** Runs `valueSchema` and `validate` for an empty optional answer too. */
    readonly validatesEmpty?: (props: Props) => boolean;
    readonly validate?: (value: Value, props: Props, context: FieldValidateContext) => readonly ContributionIssue[];
    readonly check?: (node: Node, schema: FormSchema, fieldData?: FieldData) => readonly FieldCheckIssue[];
    readonly pluginDependencies?: (props: Props, fieldData?: FieldData) => readonly string[];
    readonly migrateProps?: (fromVersion: number, props: unknown) => Props;
    /** Locates the chosen options in a record answer so that response distributions can count them. */
    readonly selection?: (props: Props) => {
        readonly member: string;
        readonly multiple: boolean;
        readonly options: readonly Option[];
    };
    /** Shows the final value of a field outside repeating groups on the page that follows submission. */
    readonly receipt?: (value: Value, props: Props, context: Pick<FieldPrintContext, 'locale' | 'defaultLocale'>) => FieldReceipt | undefined;
    readonly pii?: boolean;
    /** Offers the map of the installation to respondents of a form with this field. */
    readonly usesMap?: (props: Props) => boolean;
    readonly export?: {
        columns(node: FieldNode, props: Props): readonly {
            readonly suffix: string;
            readonly label: Text;
        }[];
        cells(value: Value | undefined, props: Props, locale: string): readonly (string | number | boolean | null)[];
    };
    readonly ai: {
        readonly description: string;
        readonly propsHint?: string;
        readonly digitize?: DigitizeFieldHint;
        readonly examples?: readonly {
            readonly prompt: string;
            readonly props: Partial<Props>;
        }[];
    };
}
interface FieldPrintContext {
    readonly locale: string;
    readonly defaultLocale: string;
    readonly showEmpty: boolean;
    readonly showAllOptions?: boolean;
    readonly options?: readonly Option[];
    /** Results of the expressions that the field type declares, for example the visibility of a list item. */
    readonly expressionProps?: Readonly<Record<string, unknown>>;
    readonly fieldData?: FieldData;
}
type FieldTypeDef<Props, Value> = FieldDefinition<Props, Value> & ({
    readonly kind: 'field';
    readonly valueSchema: (props: Props) => VldSchema<Value>;
    readonly fieldPrint?: (value: Value | undefined, props: Props, context: FieldPrintContext) => FieldPrintValue | null | undefined;
} | {
    readonly kind: 'section' | 'repeat';
    readonly valueSchema?: (props: Props) => VldSchema<Value>;
} | {
    readonly kind: 'display';
    readonly valueSchema?: (props: Props) => VldSchema<Value>;
    readonly displayPrint?: (props: Props, locale: string, defaultLocale: string) => DisplayPrintBlock | undefined;
});
interface ValidatorDef<Params> {
    readonly name: string;
    readonly paramsSchema: VldSchema<Params>;
    readonly scope?: 'repeat';
    readonly expressions?: Readonly<Record<string, ExprType>>;
    readonly appliesTo: readonly ExprType[] | 'any';
    readonly validate: (value: unknown, params: NoInfer<Params>, context: ValidateContext) => ContributionIssue | null;
    readonly messageKey: string;
    readonly ai: {
        readonly description: string;
    };
}
interface DataSourceContext {
    readonly tenantId: string;
    readonly locale: string;
    readonly signal: AbortSignal;
}
type RemoteValidatorContext = DataSourceContext;
interface DataSourceDef<Params> {
    readonly name: string;
    readonly paramsSchema: VldSchema<Params>;
    readonly cacheTtlSeconds: number;
    readonly fetch: (params: NoInfer<Params>, context: DataSourceContext) => Promise<readonly Option[]>;
    readonly static?: boolean;
}
interface RemoteValidatorDef<Params> {
    readonly name: string;
    readonly paramsSchema: VldSchema<Params>;
    readonly timeoutMs: number;
    readonly cacheTtlSeconds: number;
    readonly run: (params: NoInfer<Params>, context: RemoteValidatorContext) => Promise<{
        readonly valid: boolean;
        readonly data?: Readonly<Record<string, unknown>>;
        readonly messageKey?: string;
    }>;
}
interface BlockDef {
    readonly name: string;
    readonly label: Text;
    readonly category: string;
    readonly fragment: BlockFragment;
    readonly ai: {
        readonly description: string;
    };
}
interface FormContributionRegistries {
    readonly fields: {
        register<Props, Value>(definition: FieldTypeDef<Props, Value>): void;
    };
    readonly validators: {
        register<Params>(definition: ValidatorDef<Params>): void;
    };
    readonly functions: {
        register(definition: ExprFunctionDef): void;
    };
    readonly dataSources: {
        register<Params>(definition: DataSourceDef<Params>): void;
    };
    readonly remoteValidators: {
        register<Params>(definition: RemoteValidatorDef<Params>): void;
    };
    readonly blocks: {
        register(definition: BlockDef): void;
    };
}
declare function defineFieldType<Props, Value>(definition: FieldTypeDef<Props, Value>): FieldTypeDef<Props, Value>;
declare function defineValidator<Params>(definition: ValidatorDef<Params>): ValidatorDef<Params>;
declare function defineFunction<const Definition extends ExprFunctionDef>(definition: Definition): Definition;
declare function defineDataSource<Params>(definition: DataSourceDef<Params>): DataSourceDef<Params>;
declare function defineRemoteValidator<Params>(definition: RemoteValidatorDef<Params>): RemoteValidatorDef<Params>;
declare function defineBlock<const Definition extends BlockDef>(definition: Definition): Definition;

interface EventSubject {
    readonly type: string;
    readonly id: string;
}
interface EventEnvelope<Data = unknown> {
    readonly id: string;
    readonly type: string;
    readonly version: number;
    readonly tenantId: string | null;
    readonly occurredAt: string;
    readonly actor: {
        readonly type: 'user' | 'respondent' | 'apiKey' | 'system' | 'plugin';
        readonly id: string | null;
    };
    readonly subject: EventSubject;
    readonly data: Data;
    readonly correlationId: string;
    readonly causationId?: string;
}
type EventData = null | boolean | number | string | readonly EventData[] | {
    readonly [key: string]: EventData;
};
interface EventHandlerContext {
    readonly tenantId: string | null;
    readonly now: Date;
    readonly signal: AbortSignal;
}
type EventHandler = (event: EventEnvelope, context: EventHandlerContext) => void | Promise<void>;
interface PluginEventContext {
    on(pattern: string, handler: EventHandler, options: {
        readonly consumer: string;
    }): void;
    define(name: string, version: number, schema: v.Schema<unknown, unknown, unknown>): void;
    emit(name: string, data: unknown, options: {
        readonly subject: EventSubject;
        readonly tenantId?: string;
    }): Promise<void>;
}
interface PluginAuditContext {
    captureCoreEvents(): void;
}

type AiContentPart = {
    readonly type: 'text';
    readonly text: string;
} | {
    readonly type: 'image';
    readonly mime: 'image/png' | 'image/jpeg' | 'image/webp';
    readonly data: Uint8Array;
};
interface AiToolCall {
    readonly id: string;
    readonly name: string;
    readonly input: EventData;
}
type AiMessage = {
    readonly role: 'system' | 'user';
    readonly content: string | readonly AiContentPart[];
} | {
    readonly role: 'assistant';
    readonly content: string | readonly AiContentPart[];
    readonly toolCalls?: readonly AiToolCall[];
} | {
    readonly role: 'tool';
    readonly toolCallId: string;
    readonly content: string;
};
interface AiToolSpec {
    readonly name: string;
    readonly description: string;
    readonly inputSchema: Readonly<Record<string, unknown>>;
}
interface AiResponseData {
    readonly values: EventData;
    readonly sensitive: readonly (readonly (string | number)[])[];
}
interface AiChatRequest {
    readonly feature: AiFeature;
    readonly messages: readonly AiMessage[];
    readonly tools?: readonly AiToolSpec[];
    readonly toolChoice?: 'auto' | {
        readonly name: string;
    };
    readonly responseFormat?: {
        readonly type: 'json_schema';
        readonly schema: Readonly<Record<string, unknown>>;
    };
    readonly maxOutputTokens?: number;
    readonly stream: boolean;
    readonly signal?: AbortSignal;
    readonly responseData?: AiResponseData;
}
type AiChunk = {
    readonly type: 'text';
    readonly delta: string;
} | {
    readonly type: 'toolCall';
    readonly id: string;
    readonly name?: string;
    readonly inputDelta: string;
} | {
    readonly type: 'usage';
    readonly inputTokens: number;
    readonly outputTokens: number;
} | {
    readonly type: 'done';
};
interface AiModelInfo {
    readonly id: string;
    readonly contextTokens?: number;
    readonly vision?: boolean;
    readonly tools?: boolean;
    readonly jsonSchema?: boolean;
    readonly local: boolean;
}
declare class AiProviderHttpError extends Error {
    readonly status: number;
    readonly code = "ai.provider_http_error";
    constructor(status: number, message: string);
}
interface AiProviderDef<Config = unknown> {
    readonly name: string;
    readonly configSchema: VldSchema<Config>;
    listModels(config: NoInfer<Config>, signal?: AbortSignal): Promise<readonly AiModelInfo[]>;
    chat(config: NoInfer<Config>, request: Omit<AiChatRequest, 'responseData'> & {
        readonly model: string;
    }): AsyncIterable<AiChunk>;
}
interface OllamaTransport {
    listModels(signal?: AbortSignal): Promise<Response>;
    inspectModel(model: string, signal?: AbortSignal): Promise<Response>;
    chat(payload: Readonly<Record<string, unknown>>, options: {
        readonly stream: boolean;
        readonly signal?: AbortSignal;
    }): Promise<Response>;
}
interface AiFacade {
    chat(request: AiChatRequest): AsyncIterable<AiChunk>;
}

interface FormTemplateDef {
    readonly name: string;
    readonly category: string;
    readonly locale: string;
    readonly schema: FormSchema;
}
interface AiToolContext {
    readonly tenantId: string;
    readonly feature: AiFeature;
    readonly signal: AbortSignal;
    readonly form?: {
        readonly id: string;
        readonly schema: FormSchema;
    };
    readonly selection?: readonly string[];
}
interface AiToolDef<Input = unknown, Output = unknown> {
    readonly name: string;
    readonly description: string;
    readonly features: readonly AiFeature[];
    readonly inputSchema: VldSchema<Input>;
    run(input: NoInfer<Input>, context: AiToolContext): Promise<Output>;
}
interface AdminPageProps {
    readonly locale: string;
}
interface AdminPageDef {
    readonly id: string;
    readonly path: string;
    readonly title: Text;
    readonly permission: string;
    readonly nav?: {
        readonly label: Text;
        readonly icon?: string;
        readonly order?: number;
    };
}
interface WidgetQueryContext {
    readonly tenantId: string;
    readonly locale: string;
    readonly signal: AbortSignal;
    formMetrics(formId: string): Promise<Pick<FormAnalyticsFunnel, 'title' | 'from' | 'to' | 'totals' | 'days'>>;
    formChoiceDistribution(formId: string, version: number, fieldId: string): Promise<FormChoiceDistribution & {
        readonly title: string;
        readonly fieldLabel: string;
    }>;
    workflowMetrics(formId: string, workflowId: string, version: number, days: 7 | 30 | 90): Promise<Omit<DashboardWorkflow, 'kind'>>;
}
interface DashboardWidgetReport<Data = unknown> {
    readonly kind: 'extension';
    readonly title: string;
    readonly summary: string;
    readonly data: Data;
}
interface DashboardWidgetProps<Config = unknown, Data = unknown> {
    readonly config: Config;
    readonly data: Data;
    readonly locale: string;
}
interface DashboardWidgetInspectorProps<Config = unknown> {
    readonly config: Config;
    readonly locale: string;
    readonly disabled: boolean;
    onChange(config: Config): void;
}
interface DashboardWidgetDef<Config = unknown, Result = unknown> {
    readonly name: string;
    readonly label: Text;
    readonly icon: string;
    readonly configSchema: VldSchema<Config>;
    readonly defaultSize: {
        readonly w: number;
        readonly h: number;
    };
    query(config: NoInfer<Config>, context: WidgetQueryContext): Promise<Result>;
}
interface BuilderPanelProps {
    readonly schema: Readonly<FormSchema>;
    readonly pageId?: PageId;
    readonly selection: readonly NodeId[];
    readonly locale: string;
}
interface BuilderPanelDef<Props = unknown> {
    readonly name: string;
    readonly label: Text;
    readonly area: 'left' | 'right';
    readonly component: ClientComponent<Props>;
}
interface BuilderLintContext {
    isPii(type: NodeType, version: number): boolean;
}
interface BuilderLintDef {
    readonly name: string;
    run(schema: FormSchema, context?: BuilderLintContext): readonly ContributionIssue[];
}
interface NamedComponentRegistry {
    register<Props>(definition: {
        readonly name: string;
        readonly component: ClientComponent<Props>;
    }): void;
}

interface UploadApi {
    upload(file: File, options?: {
        readonly signal?: AbortSignal;
        readonly onProgress?: (loaded: number, total: number) => void;
        readonly retainLocalPreview?: boolean;
        readonly waitForScan?: boolean;
        readonly onScanPending?: () => void;
        readonly replaceFileId?: string;
    }): Promise<FileRef>;
    cancel?(file: File): Promise<void>;
    remove?(fileId: string): Promise<void>;
    localPreview?(fileId: string): Blob | undefined;
    discardLocalPreview?(fileId: string): void;
}
interface MapTile {
    readonly z: number;
    readonly x: number;
    readonly y: number;
}
interface MapPlace {
    readonly label: string;
    readonly latitude: number;
    readonly longitude: number;
}
interface MapAttribution {
    readonly text: string;
    readonly url?: string | undefined;
}
/** The map of the installation. Requests go through the server, so the map service sees neither the respondent nor a key in the page. */
interface MapApi {
    readonly attribution: MapAttribution;
    readonly maxZoom: number;
    tile(tile: MapTile, signal: AbortSignal): Promise<Blob>;
    search?(text: string, signal: AbortSignal): Promise<readonly MapPlace[]>;
}
interface FieldRendererProps<Props, Value> {
    readonly node: FieldNode;
    readonly props: Props;
    readonly value: Value | null;
    readonly state: NodeState;
    readonly mode: 'fill' | 'design' | 'readonly';
    readonly locale: string;
    readonly defaultLocale?: string;
    readonly fieldData?: FieldData;
    readonly t: (key: string, params?: Readonly<Record<string, unknown>>) => string;
    readonly onChange: (value: Value | null) => void;
    readonly onBlur: () => void;
    readonly ids: {
        readonly input: string;
        readonly label: string;
        readonly description: string;
        readonly error: string;
    };
    readonly control?: {
        readonly required: boolean;
        readonly 'aria-describedby'?: string;
        readonly 'aria-invalid'?: true;
    };
    readonly placeholder?: string;
    readonly uploads: UploadApi;
    /** Reads an image the form author placed in this field's options. */
    readonly loadMedia?: (fileId: string, signal: AbortSignal) => Promise<Blob>;
    /** Present while a respondent fills a form whose field type declares `usesMap` and the installation has a map provider. */
    readonly map?: MapApi;
    readonly searchDatasetOptions?: (query: string) => void;
    readonly dataSource: (id: string, params: Readonly<Record<string, unknown>>) => Promise<readonly Option[]>;
}
interface DisplayRendererProps<Props> extends Pick<FieldRendererProps<Props, never>, 'mode' | 'locale' | 't'> {
    readonly node: DisplayNode;
    readonly props: Props;
    readonly defaultLocale: string;
    readonly interpolate: (text: Text) => string;
    readonly localAsset?: (fileId: string) => Blob | undefined;
}
interface RuntimeContext extends Pick<FormContributionRegistries, 'validators' | 'functions'> {
    readonly fields: FormContributionRegistries['fields'] & {
        registerRenderer<Props, Value>(name: string, component: ClientComponent<FieldRendererProps<Props, Value>>): void;
        registerDisplayRenderer<Props>(name: string, component: ClientComponent<DisplayRendererProps<Props>>): void;
    };
    readonly locales: LocaleRegistry;
    readonly paymentProviders: NamedComponentRegistry;
}
declare function defineRuntime<Setup extends PluginSetup<RuntimeContext>>(setup: Setup): Setup;

interface PluginConfigContext<Config = unknown> {
    platform(): Config;
    forTenant(tenantId: string): Promise<Config>;
}

type Data = Readonly<Record<string, unknown>>;
type Definition<Input, Write extends keyof Input = never> = {
    readonly input: Readonly<Input>;
    readonly output: Readonly<Partial<Pick<Input, Write>>>;
};
interface HookIssue {
    readonly code: string;
    readonly path: readonly (string | number)[];
    readonly message?: string;
    readonly messageKey?: string;
    readonly severity?: 'error' | 'warning';
}
type HookActor = {
    readonly kind: 'user' | 'respondent' | 'apiKey' | 'plugin';
    readonly id: string;
} | {
    readonly kind: 'system';
    readonly id?: string;
};
type SessionRequest = Readonly<{
    ip: string;
    country?: string;
    userAgent?: string;
}>;
type SubmissionValidation<Values = Readonly<FormValues>> = {
    schema: FormSchema;
    values: Values;
    session: Data;
};
interface HookMap {
    'form.ops.beforeApply': Definition<{
        form: Data;
        ops: readonly Data[];
        actor: HookActor;
    }, 'ops'>;
    'form.beforePublish': Definition<{
        form: Data;
        schema: FormSchema;
        issues: readonly HookIssue[];
    }, 'issues'>;
    'runtime.bootstrap': Definition<{
        form: Data;
        version: Data;
        link: Data;
        payload: Data;
    }, 'payload'>;
    'session.beforeStart': Definition<{
        link: Data;
        request: SessionRequest;
    }>;
    'submission.beforeValidate': Definition<SubmissionValidation<Data>, 'values'>;
    'submission.validate': Definition<SubmissionValidation & {
        issues: readonly HookIssue[];
    }, 'issues'>;
    'submission.beforeSave': Definition<{
        submission: Data;
    }, 'submission'>;
    'submission.beforeStatusChange': Definition<{
        submission: Data;
        from: string;
        to: string;
        actor: HookActor;
    }>;
    'file.beforeAccept': Definition<{
        file: Data;
        owner: Data;
        sniffedMime: string;
        action?: 'accept' | 'quarantine' | 'reject';
        reason?: string;
    }, 'action' | 'reason'>;
    'export.row': Definition<{
        form: Data;
        columns: readonly Data[];
        row: readonly unknown[];
    }, 'row'>;
    'webhook.beforeDeliver': Definition<{
        webhook: Data;
        event: Data;
        payload: Data;
    }, 'payload'>;
    'notify.beforeSend': Definition<{
        channel: Data;
        message: Data;
    }, 'message'>;
    'http.csp': Definition<{
        surface: 'admin' | 'runtime';
        directives: Readonly<Record<string, readonly string[]>>;
    }, 'directives'>;
    'document.beforeRender': Definition<{
        submission: Data;
        template: Data;
        model: Readonly<Pick<PrintModel, 'options'>>;
    }, 'model'>;
    'document.afterRender': Definition<{
        document: Data;
        bytes: Uint8Array;
    }, 'bytes'>;
    'ai.beforeRequest': Definition<{
        feature: string;
        request: Data;
    }, 'request'>;
    'ai.afterResponse': Definition<{
        feature: string;
        request: Data;
        response: Data;
    }, 'response'>;
    'workflow.beforeTransition': Definition<{
        run: Data;
        step: Data;
        transition: Data;
        actor: HookActor;
    }>;
    'auth.beforeLogin': Definition<{
        user: Data;
        method: string;
        request: SessionRequest;
    }>;
    'audit.redact': Definition<{
        entry: Data;
    }, 'entry'>;
}
type HookName = keyof HookMap;
type HookInput<Name extends HookName> = HookMap[Name]['input'];
type OutputByHook = {
    [Name in HookName]: keyof HookMap[Name]['output'] extends never ? void : HookMap[Name]['output'] | void;
};
type HookOutput<Name extends HookName> = OutputByHook[Name];
interface HookInvocation {
    readonly tenantId: string | null;
    readonly requestId?: string;
}
interface HookContext extends HookInvocation {
    readonly signal: AbortSignal;
    veto(code: `${string}.${string}`, message: string): never;
}
type HookHandler<Name extends HookName> = (input: HookInput<Name>, context: HookContext) => HookOutput<Name> | Promise<HookOutput<Name>>;
interface HookOptions {
    readonly priority?: number;
}

type HttpMethod = 'GET' | 'HEAD' | 'POST' | 'PUT' | 'PATCH' | 'DELETE' | 'OPTIONS';
interface PluginRouteContext<Body = unknown> {
    readonly tenantId: string | null;
    readonly params: Readonly<Record<string, string>>;
    readonly body: Body;
    readonly signal: AbortSignal;
}
type RouteHandler<Body = unknown> = (request: Request, context: PluginRouteContext<Body>) => Response | Promise<Response>;
interface PluginRouteOptions<Body = unknown> {
    readonly auth: 'admin' | 'apiKey' | 'public';
    readonly permission?: string;
    readonly bodySchema?: VldSchema<Body>;
}
interface PluginHttpContext {
    route<Body = unknown>(method: HttpMethod, path: string, handler: RouteHandler<NoInfer<Body>>, options: PluginRouteOptions<Body>): void;
}
type AuthRouteRegistrar = PluginHttpContext;
interface PasswordCredentials {
    readonly email: string;
    readonly password: string;
}
interface PasswordVerifier {
    verify(credentials: PasswordCredentials): Promise<string | null>;
}
interface TotpSessionProof {
    readonly token: string;
    readonly csrfToken: string;
}
interface TotpEnrollment {
    readonly secret: string;
    readonly uri: string;
    readonly expiresAt: string;
}
interface TotpConfirmation extends TotpSessionProof {
    readonly recoveryCodes: readonly string[];
}
interface TotpProvider {
    setup(proof: TotpSessionProof): Promise<TotpEnrollment>;
    confirm(proof: TotpSessionProof, code: string): Promise<TotpConfirmation>;
    verify(proof: TotpSessionProof, challengeId: string, response: string): Promise<TotpSessionProof>;
    remove?(proof: TotpSessionProof, code: string): Promise<void>;
}
type MagicLinkDestination = 'organization' | 'platform';
interface MagicLinkOrigin {
    readonly ip?: string | null;
    readonly userAgent?: string | null;
}
interface MagicLinkSession extends TotpSessionProof {
    readonly id: string;
    readonly mfaPending: boolean;
    readonly destination?: MagicLinkDestination;
    readonly returnTo?: string;
}
interface MagicLinkIdentity {
    issue(email: string, destination?: MagicLinkDestination, returnTo?: string): Promise<{
        readonly recipient: string;
        readonly locale: string;
        readonly url: string;
    } | null>;
    redeem(token: string, origin: MagicLinkOrigin): Promise<MagicLinkSession | null>;
}
interface MagicLinkProvider extends Pick<MagicLinkIdentity, 'redeem'> {
    request(email: string, destination?: MagicLinkDestination, returnTo?: string): Promise<void>;
}
interface PasskeyScope {
    readonly challenge: string;
    readonly rpId: string;
}
interface PasskeyRegistration extends PasskeyScope {
    readonly userId: string;
    readonly userName: string;
    readonly displayName: string;
    readonly excludedCredentials: readonly string[];
}
interface PasskeyCredential {
    readonly id: string;
    readonly publicKey: Uint8Array;
    readonly counter: number;
}
interface PasskeyVerification extends PasskeyScope {
    readonly origin: string;
    readonly response: unknown;
}
interface PasskeyProvider {
    registrationOptions(input: PasskeyRegistration): Promise<Readonly<Record<string, unknown>>>;
    verifyRegistration(input: PasskeyVerification): Promise<PasskeyCredential | null>;
    authenticationOptions(input: PasskeyScope & {
        readonly allowedCredentials?: readonly string[];
    }): Promise<Readonly<Record<string, unknown>>>;
    verifyAuthentication(input: PasskeyVerification & {
        readonly credential: PasskeyCredential;
    }): Promise<number | null>;
}
interface OidcClientConfiguration {
    readonly issuer: string;
    readonly clientId: string;
    readonly clientSecret: string;
    readonly redirectUri: string;
    readonly scopes: readonly string[];
    readonly trustedOrigins?: readonly string[];
}
interface OidcProof {
    readonly state: string;
    readonly nonce: string;
}
interface VerifiedOidcIdentity {
    readonly issuer: string;
    readonly subject: string;
    readonly claims: Readonly<Record<string, unknown>>;
    readonly authenticatedAt?: Date;
}
type OidcTransport = (target: URL, init: RequestInit) => Promise<Response>;
interface OidcProvider {
    authorizationUrl(config: OidcClientConfiguration, proof: OidcProof & {
        readonly codeChallenge: string;
        readonly reauthenticate?: boolean;
    }, fetch: OidcTransport): Promise<string>;
    verifyCallback(config: OidcClientConfiguration, proof: OidcProof & {
        readonly codeVerifier: string;
        readonly callbackUrl: string;
        readonly reauthenticationStartedAt?: Date;
    }, fetch: OidcTransport): Promise<VerifiedOidcIdentity | null>;
}
interface SamlServiceProvider {
    readonly entityId: string;
    readonly callbackUrl: string;
}
interface SamlClientConfiguration extends SamlServiceProvider {
    readonly identityProviderId: string;
    readonly entryPoint: string;
    readonly certificates: readonly string[];
}
interface VerifiedSamlIdentity {
    readonly issuer: string;
    readonly subject: string;
    readonly attributes: Readonly<Record<string, string | readonly string[]>>;
    readonly authenticatedAt?: Date;
}
interface SamlProvider {
    metadata(config: SamlServiceProvider): string;
    start(config: SamlClientConfiguration, relayState: string, options?: {
        readonly reauthenticate?: boolean;
    }): Promise<{
        readonly url: string;
        readonly requestId: string;
    }>;
    verify(config: SamlClientConfiguration, proof: {
        readonly response: string;
        readonly requestId: string;
        readonly startedAt: Date;
        readonly reauthenticate?: boolean;
    }): Promise<VerifiedSamlIdentity | null>;
    verifyPortal?(config: SamlClientConfiguration, response: string): Promise<(VerifiedSamlIdentity & {
        readonly assertionId: string;
        readonly validUntil: Date;
    }) | null>;
}
type ScimResource = 'User' | 'Group';
type ScimDiscoveryCollection = 'ServiceProviderConfig' | 'ResourceTypes' | 'Schemas';
type ScimInputError = 'invalidFilter' | 'invalidSyntax' | 'invalidPath' | 'invalidValue' | 'mutability' | 'noTarget';
type ScimInput<Value> = {
    readonly ok: true;
    readonly value: Value;
} | {
    readonly ok: false;
    readonly type: ScimInputError;
    readonly detail: string;
};
interface ScimUserInput {
    readonly userName: string;
    readonly active: boolean;
    readonly displayName?: string;
    readonly externalId?: string;
}
type ScimUserChange = {
    readonly field: 'active';
    readonly value: boolean;
} | {
    readonly field: 'displayName' | 'externalId';
    readonly value: string | null;
};
interface ScimUserRecord {
    readonly id: string;
    readonly userName: string;
    readonly active: boolean;
    readonly displayName: string | null;
    readonly externalId: string | null;
    readonly createdAt: Date;
    readonly updatedAt: Date;
}
interface ScimPageQuery {
    readonly startIndex: number;
    readonly count: number;
    readonly filter: string | null;
}
interface ScimUserProtocol {
    readList(parameters: URLSearchParams): ScimInput<ScimPageQuery>;
    readUser(input: unknown): ScimInput<ScimUserInput>;
    readPatch(input: unknown): ScimInput<readonly ScimUserChange[]>;
    writeUser(record: ScimUserRecord, base: string): Readonly<Record<string, unknown>>;
    writeList(page: {
        readonly items: readonly ScimUserRecord[];
        readonly totalResults: number;
        readonly startIndex: number;
    }, base: string): Readonly<Record<string, unknown>>;
}
interface ScimGroupInput {
    readonly displayName: string;
    readonly externalId?: string;
    readonly members: readonly string[];
}
type ScimGroupChange = {
    readonly field: 'displayName';
    readonly value: string;
} | {
    readonly field: 'members';
    readonly operation: 'add' | 'replace' | 'remove';
    readonly ids: readonly string[];
};
interface ScimGroupRecord {
    readonly id: string;
    readonly displayName: string;
    readonly externalId: string | null;
    readonly members: readonly string[];
    readonly createdAt: Date;
    readonly updatedAt: Date;
}
interface ScimGroupProtocol {
    readList(parameters: URLSearchParams): ScimInput<ScimPageQuery>;
    readGroup(input: unknown): ScimInput<ScimGroupInput>;
    readPatch(input: unknown): ScimInput<readonly ScimGroupChange[]>;
    writeGroup(record: ScimGroupRecord, base: string): Readonly<Record<string, unknown>>;
    writeList(page: {
        readonly items: readonly ScimGroupRecord[];
        readonly totalResults: number;
        readonly startIndex: number;
    }, base: string): Readonly<Record<string, unknown>>;
}
interface ScimDiscovery {
    readonly users?: ScimUserProtocol;
    readonly groups?: ScimGroupProtocol;
    read(options: {
        readonly base: string;
        readonly collection: ScimDiscoveryCollection;
        readonly resources: readonly ScimResource[];
        readonly id?: string;
    }): Readonly<Record<string, unknown>> | null;
}
interface AuthProviderDef<Config = unknown> {
    readonly name: string;
    readonly kind: 'primary' | 'mfa' | 'provisioning';
    readonly configSchema?: VldSchema<Config>;
    readonly routes?: (registrar: AuthRouteRegistrar) => void;
    readonly password?: PasswordVerifier;
    readonly totp?: TotpProvider;
    readonly magicLink?: MagicLinkProvider;
    readonly passkey?: PasskeyProvider;
    readonly oidc?: OidcProvider;
    readonly saml?: SamlProvider;
    readonly scim?: ScimDiscovery;
    readonly loginUi?: string;
}
interface PluginNetContext {
    fetch(url: string, init?: RequestInit & {
        readonly timeoutMs?: number;
        readonly stream?: boolean;
    }): Promise<Response>;
}
interface WebhookPost {
    readonly webhookId: string;
    readonly deliveryId: string;
    readonly eventType: string;
    readonly timestamp: string;
    readonly signature: string;
    readonly body: string;
}
interface WebhookSend extends Omit<WebhookPost, 'signature'> {
    readonly endpoint: string;
    readonly secret: string;
}
interface WebhookPostResult {
    readonly status: number;
    readonly elapsedMs: number;
}
type PluginWebhookSender = (delivery: WebhookSend, signal: AbortSignal) => Promise<WebhookPostResult>;
interface PluginWebhookTransport {
    registerSender(send: PluginWebhookSender): void;
    post(endpoint: string, delivery: WebhookPost, signal?: AbortSignal): Promise<WebhookPostResult>;
}
type SqlValue = EventData | Date | Uint8Array | bigint;
type SqlRow = Readonly<Record<string, unknown>>;
type SqlTag = (parts: TemplateStringsArray, ...values: readonly SqlValue[]) => Promise<readonly SqlRow[]>;
interface PluginDbContext {
    readonly sql: SqlTag;
    transaction<Result>(run: (sql: SqlTag) => Promise<Result>): Promise<Result>;
}
interface PluginLogger {
    debug(fields: Readonly<Record<string, unknown>>, message: string): void;
    info(fields: Readonly<Record<string, unknown>>, message: string): void;
    warn(fields: Readonly<Record<string, unknown>>, message: string): void;
    error(fields: Readonly<Record<string, unknown>>, message: string): void;
}

interface JobContext {
    readonly id: string;
    readonly tenantId: string | null;
    readonly now: Date;
    readonly signal: AbortSignal;
}
type JobHandler<Payload> = (payload: Payload, context: JobContext) => void | Promise<void>;
interface JobDefinitionOptions {
    readonly retryLimit?: number;
    readonly expireInSeconds?: number;
    readonly cron?: string;
}
interface EnqueueJobOptions {
    readonly startAfter?: Date;
    readonly singletonKey?: string;
}
interface PluginJobContext {
    define<Payload>(name: string, schema: v.Schema<Payload, unknown, unknown>, handler: JobHandler<Payload>, options?: JobDefinitionOptions): void;
    enqueue(name: string, payload: unknown, options?: EnqueueJobOptions): Promise<string>;
}

interface PluginKvContext {
    get<Value = unknown>(key: string): Promise<Value | null>;
    set(key: string, value: unknown, ttlSeconds?: number): Promise<void>;
    /** Writes only when the key is missing or expired. Returns true if this call wrote the value. */
    setIfAbsent(key: string, value: unknown, ttlSeconds?: number): Promise<boolean>;
    delete(key: string): Promise<void>;
}

type TenantSecretValidator = (value: string, signal: AbortSignal) => boolean | Promise<boolean>;
interface PluginSecretContext {
    get(name: string, tenantId?: string): Promise<string | null>;
}

type StepId = string;
type RunOutcome = 'approved' | 'rejected' | 'completed' | 'cancelled';
interface WorkflowTransition {
    readonly on: string;
    readonly when?: Expr;
    readonly to: StepId | '$end';
    readonly endOutcome?: RunOutcome;
}
interface WorkflowStep {
    readonly id: StepId;
    readonly type: `${string}/${string}`;
    readonly name: Text;
    readonly public?: boolean;
    readonly config: Readonly<Record<string, unknown>>;
    readonly transitions: readonly WorkflowTransition[];
    readonly position?: {
        readonly x: number;
        readonly y: number;
    };
}
interface WorkflowDefinition {
    readonly version: 1;
    readonly trigger: {
        readonly kind: 'submission.created';
    } | {
        readonly kind: 'submission.status_changed';
        readonly to?: readonly string[];
    } | {
        readonly kind: 'manual';
    } | {
        readonly kind: `${string}/${string}`;
        readonly config: unknown;
    };
    readonly condition?: Expr;
    readonly start: StepId;
    readonly steps: Readonly<Record<StepId, WorkflowStep>>;
    readonly variables?: readonly {
        readonly name: string;
        readonly value: Expr;
    }[];
    readonly settings: {
        readonly allowCancel: boolean;
        readonly tracking: {
            readonly enabled: boolean;
            readonly showSteps: 'none' | 'public' | 'all';
        };
        readonly endStatus?: Readonly<Partial<Record<RunOutcome, string>>>;
    };
}
type AssigneeSpec = {
    readonly kind: 'user';
    readonly userId: string;
} | {
    readonly kind: 'role';
    readonly roleKey: string;
    readonly mode: 'shared' | 'each';
} | {
    readonly kind: 'expr';
    readonly expr: Expr;
} | {
    readonly kind: 'dataset';
    readonly datasetKey: string;
    readonly keyExpr: Expr;
    readonly column: string;
} | {
    readonly kind: 'email';
    readonly email: string;
} | {
    readonly kind: 'submitter';
};
interface TaskSpec {
    readonly kind: 'approval' | 'review' | 'task';
    readonly assignee: AssigneeSpec;
    readonly dueAt?: string;
    readonly sla?: SlaSpec;
    readonly checklist?: readonly Text[];
    readonly title: Text;
    readonly instructions?: Text;
    readonly form?: {
        readonly editableKeys?: readonly DataKey[];
        readonly requireComment?: 'never' | 'onReject' | 'always';
    };
    readonly allowedDecisions: readonly string[];
    readonly allowDelegate: boolean;
    readonly allowBulk?: boolean;
    readonly summaryKeys?: readonly DataKey[];
}
interface TaskRecord {
    readonly id: string;
    readonly runId: string;
    readonly stepId: StepId;
    readonly status: 'open' | 'completed' | 'cancelled' | 'expired' | 'escalated';
    readonly decision: string | null;
    readonly comment: string | null;
    readonly completedBy: string | null;
    readonly completedAt: string | null;
}
type StepResult = {
    readonly complete: {
        readonly outcome: string;
        readonly data?: Readonly<Record<string, unknown>>;
    };
} | {
    readonly wait: {
        readonly tasks?: readonly TaskSpec[];
        readonly timers?: readonly {
            readonly name: string;
            readonly at: string;
        }[];
        readonly events?: readonly string[];
    };
} | {
    readonly fork: {
        readonly branches: readonly StepId[];
    };
} | {
    readonly join: {
        readonly mode: 'all' | 'any';
        readonly branches: readonly StepId[];
    };
};
type WorkflowRecipient = {
    readonly kind: 'user';
    readonly userId: string;
} | {
    readonly kind: 'email';
    readonly email: string;
};
interface WorkflowActions {
    notify(input: {
        readonly channel: string;
        readonly recipients: readonly AssigneeSpec[];
        readonly template: string;
        readonly includePdf?: boolean;
    }): Promise<boolean>;
    generateDocument(input: {
        readonly templateId?: string;
        readonly attachToSubmission: true;
    }): Promise<boolean>;
    postWebhook(input: {
        readonly url: string;
        readonly body: EventData;
        readonly secretRef?: string;
    }): Promise<boolean>;
    classify(): Promise<string | null>;
}
interface WorkflowOutcomeContext {
    readonly classificationLabels: readonly string[];
}
interface StepContext<Config> {
    readonly tenantId: string;
    readonly config: Config;
    readonly step: WorkflowStep;
    readonly run: {
        readonly id: string;
        readonly workflowId: string;
        readonly workflowVersion: number;
        readonly vars: Readonly<Record<string, EventData>>;
    };
    readonly submission: SubmissionSummary & {
        readonly values: Readonly<FormValues>;
    };
    readonly now: string;
    readonly signal: AbortSignal;
    evaluate(source: Expr): unknown;
    afterDuration(duration: string): string;
    resolveAssignees(assignee: AssigneeSpec): Promise<readonly WorkflowRecipient[]>;
    readonly actions: WorkflowActions;
    readonly services: Pick<ServerContext, 'submissions' | 'notify' | 'documents' | 'ai' | 'net' | 'secrets'>;
}
interface WorkflowStepDef<Config = unknown> {
    readonly name: string;
    readonly label: Text;
    readonly icon: string;
    readonly category: 'human' | 'automatic' | 'control';
    readonly configSchema: VldSchema<Config>;
    readonly defaultConfig: NoInfer<Config>;
    readonly outcomes: readonly string[] | ((config: NoInfer<Config>, context?: WorkflowOutcomeContext) => readonly string[]);
    readonly canWait?: boolean;
    branches?(config: NoInfer<Config>): {
        readonly parallel: readonly StepId[];
    } | {
        readonly join: readonly StepId[];
    };
    enter(context: StepContext<NoInfer<Config>>): Promise<StepResult>;
    onTaskCompleted?(context: StepContext<NoInfer<Config>>, task: TaskRecord, all: readonly TaskRecord[]): Promise<StepResult | void>;
    onTimer?(context: StepContext<NoInfer<Config>>, timer: {
        readonly name: string;
    }): Promise<StepResult | void>;
    onEvent?(context: StepContext<NoInfer<Config>>, event: EventEnvelope): Promise<StepResult | void>;
    validate?(config: NoInfer<Config>, definition: WorkflowDefinition): readonly Issue[];
}
interface WorkflowTriggerDef<Config = unknown> {
    readonly name: string;
    readonly label: Text;
    readonly configSchema: VldSchema<Config>;
    readonly events: readonly string[];
    match(event: EventEnvelope, config: NoInfer<Config>): boolean;
}

interface ServerContext<Config = unknown> extends FormContributionRegistries {
    readonly plugin: {
        readonly id: string;
        readonly version: string;
    };
    readonly log: PluginLogger;
    readonly config: PluginConfigContext<Config>;
    readonly secrets: PluginSecretContext;
    readonly tenantSecretValidators: {
        register(name: string, validate: TenantSecretValidator): void;
    };
    readonly kv: PluginKvContext;
    readonly events: PluginEventContext;
    readonly audit: PluginAuditContext;
    readonly jobs: PluginJobContext;
    readonly http: PluginHttpContext;
    readonly net: PluginNetContext;
    readonly webhookTransport: PluginWebhookTransport;
    readonly db: PluginDbContext;
    readonly passwords: PasswordVerifier;
    readonly totp: TotpProvider;
    readonly magicLinks: MagicLinkIdentity;
    readonly forms: FormsFacade;
    readonly submissions: SubmissionsFacade;
    readonly files: FilesFacade;
    readonly documents: DocumentsFacade;
    readonly notify: NotifyFacade;
    readonly ai: AiFacade;
    readonly templates: {
        register(definition: FormTemplateDef): void;
    };
    readonly storage: {
        register<ProviderConfig>(definition: StorageAdapterDef<ProviderConfig>): void;
        createLocal?(root: string): StorageDriver;
    };
    readonly antivirus: {
        register<ProviderConfig>(definition: ScannerDef<ProviderConfig>): void;
        scanClamAv?: ClamAvScan;
    };
    readonly pdfRenderers: {
        register<ProviderConfig>(definition: PdfRendererDef<ProviderConfig>): void;
        readonly transport?: PdfRendererTransport;
    };
    readonly pdfLayouts: {
        register<Definition>(definition: PdfLayoutDef<Definition>): void;
    };
    readonly pdfOverlays: {
        register<Definition>(definition: PdfOverlayDef<Definition>): void;
    };
    readonly pdfElements: {
        register<Props>(definition: PdfElementDef<Props>): void;
    };
    readonly exports: {
        register(definition: ExportFormatDef): void;
        readonly deflateRaw: ExportDeflate;
    };
    readonly notifyChannels: {
        register<ProviderConfig, Recipient>(definition: NotifyChannelDef<ProviderConfig, Recipient>): void;
    };
    readonly aiProviders: {
        register<ProviderConfig>(definition: AiProviderDef<ProviderConfig>): void;
        readonly ollama?: OllamaTransport;
    };
    readonly aiTools: {
        register<Input, Output>(definition: AiToolDef<Input, Output>): void;
    };
    readonly inboxActions: {
        register<Params>(definition: InboxActionDef<Params>): void;
    };
    readonly authProviders: {
        register<ProviderConfig>(definition: AuthProviderDef<ProviderConfig>): void;
    };
    readonly kmsProviders: {
        register<ProviderConfig>(definition: KmsProviderDef<ProviderConfig>): void;
    };
    readonly workflowSteps: {
        register<StepConfig>(definition: WorkflowStepDef<StepConfig>): void;
    };
    readonly workflowTriggers: {
        register<TriggerConfig>(definition: WorkflowTriggerDef<TriggerConfig>): void;
    };
    readonly paymentProviders: {
        register<ProviderConfig>(definition: PaymentProviderDef<ProviderConfig>): void;
    };
    readonly mapProviders: {
        register<ProviderConfig>(definition: MapProviderDef<ProviderConfig>): void;
    };
    readonly signingProviders: {
        register<ProviderConfig>(definition: SigningProviderDef<ProviderConfig>): void;
    };
    readonly dashboardWidgets: {
        register<WidgetConfig, Result>(definition: DashboardWidgetDef<WidgetConfig, Result>): void;
    };
    withTenant<Value>(tenantId: string, run: () => Value | Promise<Value>): Promise<Value>;
    readonly hooks: {
        on<Name extends HookName>(name: Name, handler: HookHandler<Name>, options?: HookOptions): void;
    };
    readonly locales: LocaleRegistry;
    readonly adminPages: {
        register(definition: AdminPageDef): void;
    };
    readonly services: {
        provide<Value>(name: string, implementation: Value): void;
        use<Value = unknown>(name: string): Value;
    };
    readonly lifecycle: {
        onStart(run: () => void | Promise<void>): void;
        onStop(run: () => void | Promise<void>): void;
    };
}
declare function defineServer<Config = unknown, Setup extends PluginSetup<ServerContext<Config>> = PluginSetup<ServerContext<Config>>>(setup: Setup): Setup;

interface PageOptions {
    readonly cursor?: string;
    readonly limit?: number;
}
interface ResultPage<Item> {
    readonly items: readonly Item[];
    readonly nextCursor: string | null;
}
interface FormSummary {
    readonly id: string;
    readonly workspaceId: string;
    readonly slug: string;
    readonly title: string;
    readonly status: 'draft' | 'published' | 'closed' | 'archived';
    readonly currentVersionId: string | null;
}
interface PublishedFormVersion {
    readonly id: string;
    readonly formId: string;
    readonly version: number;
    readonly schema: FormSchema;
    readonly schemaHash: string;
    readonly publishedAt: string;
}
interface FormsFacade {
    get(formId: string): Promise<FormSummary>;
    list(options?: PageOptions & {
        readonly workspaceId?: string;
    }): Promise<ResultPage<FormSummary>>;
    getVersion(formId: string, versionId: string): Promise<PublishedFormVersion>;
}
type SubmissionQueryField = 'number' | 'status' | 'createdAt' | 'updatedAt' | 'assignee' | 'tags' | 'respondentEmail' | 'version' | `values.${string}` | `meta.${'locale' | 'country' | 'device' | 'source'}`;
type SubmissionCondition = {
    readonly and: readonly SubmissionCondition[];
} | {
    readonly or: readonly SubmissionCondition[];
} | {
    readonly not: SubmissionCondition;
} | {
    readonly field: SubmissionQueryField;
    readonly op: 'eq' | 'neq' | 'lt' | 'lte' | 'gt' | 'gte' | 'in' | 'contains' | 'startsWith' | 'isEmpty' | 'isNotEmpty' | 'between';
    readonly value?: unknown;
};
interface SubmissionQuery {
    readonly filter?: SubmissionCondition;
    readonly sort?: readonly {
        readonly field: SubmissionQueryField;
        readonly dir: 'asc' | 'desc';
    }[];
    readonly columns?: readonly SubmissionQueryField[];
}
interface SubmissionSummary {
    readonly id: string;
    readonly formId: string;
    readonly formVersionId: string;
    readonly number: number;
    readonly status: string;
    readonly tags: readonly string[];
    readonly assigneeId: string | null;
    readonly createdAt: string;
    readonly updatedAt: string;
}
interface SubmissionDetail extends SubmissionSummary {
    readonly values: Readonly<FormValues>;
    readonly meta: Readonly<Record<string, EventData>>;
}
interface SubmissionListItem extends SubmissionSummary {
    readonly columns: Readonly<Partial<Record<SubmissionQueryField, EventData>>>;
}
interface SubmissionPatch {
    readonly values?: Readonly<FormValues>;
    readonly status?: string;
    readonly assigneeId?: string | null;
    readonly tags?: readonly string[];
}
interface SubmissionsFacade {
    get(submissionId: string): Promise<SubmissionDetail>;
    list(formId: string, options?: PageOptions & {
        readonly query?: SubmissionQuery;
    }): Promise<ResultPage<SubmissionListItem>>;
    update(submissionId: string, changes: SubmissionPatch): Promise<SubmissionDetail>;
    addNote(submissionId: string, text: string): Promise<void>;
}
interface InboxActionDef<Params = unknown> {
    readonly name: string;
    readonly label: Text;
    readonly icon: string;
    readonly permission: string;
    readonly scope: 'single' | 'bulk' | 'both';
    readonly paramsSchema?: VldSchema<Params>;
    run(input: {
        readonly submissionIds: readonly string[];
        readonly params: NoInfer<Params>;
    }, context: ServerContext): Promise<{
        readonly message?: Text;
    }>;
}
interface FileInfo {
    readonly id: string;
    readonly name: string;
    readonly mime: string;
    readonly size: number;
    readonly status: 'uploading' | 'quarantined' | 'clean' | 'rejected' | 'deleted';
}
interface FileOwner {
    readonly type: 'respondent_session' | 'submission' | 'theme' | 'template' | 'document' | 'export' | 'gdpr' | 'ai';
    readonly id: string;
}
interface FilesFacade {
    get(fileId: string): Promise<FileInfo>;
    open(fileId: string): Promise<ReadableStream<Uint8Array>>;
    downloadUrl(fileId: string): Promise<{
        readonly url: string;
        readonly expiresAt: string;
    }>;
    put(input: Omit<FileInfo, 'id' | 'status'> & {
        readonly owner: FileOwner;
        readonly body: ReadableStream<Uint8Array>;
    }): Promise<FileInfo>;
}
interface DocumentsFacade {
    generate(submissionId: string, options?: {
        readonly templateId?: string;
    }): Promise<{
        readonly jobId: string;
    }>;
}
interface NotifyMessage<Recipient = unknown> {
    readonly template: string;
    readonly locale: string;
    readonly data: Readonly<Record<string, unknown>>;
    readonly to: Recipient;
    readonly attachments?: readonly {
        readonly fileId: string;
        readonly pdf?: {
            readonly filename: string;
            readonly bytes: Uint8Array;
        };
    }[];
    readonly preparedPdf?: {
        readonly filename: string;
        readonly bytes: Uint8Array;
    };
    readonly content?: {
        readonly subject: string;
        readonly text: string;
        readonly html: string;
    };
}
interface NotifyResult {
    readonly providerId?: string;
}
interface NotifyFacade {
    send(message: Omit<NotifyMessage, 'locale'> & {
        readonly locale?: string;
        readonly channel?: string;
    }): Promise<NotifyResult>;
}

interface StorageDriver {
    put(key: string, body: ReadableStream<Uint8Array>, meta: {
        readonly size: number;
        readonly mime: string;
    }): Promise<void>;
    append?(key: string, body: ReadableStream<Uint8Array>, offset: number): Promise<void>;
    get(key: string, range?: {
        readonly start: number;
        readonly end: number;
    }): Promise<ReadableStream<Uint8Array>>;
    head(key: string): Promise<{
        readonly size: number;
    } | null>;
    /** Streams matching object keys and sizes in ascending key order. */
    list?(prefix: string): AsyncIterable<{
        readonly key: string;
        readonly size: number;
    }>;
    delete(key: string): Promise<void>;
    presignGet?(key: string, options: {
        readonly expiresInSeconds: number;
        readonly filename: string;
        readonly disposition: 'inline' | 'attachment';
    }): Promise<string>;
}
interface StorageAdapterDef<Config = unknown> {
    readonly name: string;
    readonly configSchema: VldSchema<Config>;
    create(config: NoInfer<Config>): StorageDriver;
}
interface ScannerDef<Config = unknown> {
    readonly name: string;
    readonly configSchema: VldSchema<Config>;
    scan(stream: ReadableStream<Uint8Array>, config: NoInfer<Config>): Promise<{
        readonly clean: boolean;
        readonly signature?: string;
    }>;
}
type ClamAvScan = ScannerDef<{
    readonly host: string;
    readonly port: number;
}>['scan'];
interface ExportColumn {
    readonly key: string;
    readonly label: Text;
    readonly format?: 'date' | 'datetime';
}
type ExportRow = Readonly<Record<string, EventData>>;
interface ExportFile {
    readonly filename: string;
    readonly body: ReadableStream<Uint8Array>;
}
interface ExportTable {
    readonly name: string;
    readonly columns: readonly ExportColumn[];
    readonly rows: AsyncIterable<ExportRow>;
}
type ExportDeflate = (source: AsyncIterable<Uint8Array>) => AsyncIterable<Uint8Array>;
interface ExportWriteInput {
    readonly columns: readonly ExportColumn[];
    readonly rows: AsyncIterable<ExportRow>;
    readonly files?: AsyncIterable<ExportFile>;
    readonly tables?: AsyncIterable<ExportTable>;
    readonly locale?: string;
    readonly options?: unknown;
}
interface ExportFormatDef {
    readonly name: string;
    readonly label: Text;
    readonly mime: string;
    readonly extension: string;
    write(input: ExportWriteInput, out: WritableStream<Uint8Array>): Promise<void>;
}
interface NotifyContext {
    readonly tenantId: string | null;
    readonly signal: AbortSignal;
}
interface NotifyChannelDef<Config = unknown, Recipient = unknown> {
    readonly name: string;
    readonly configSchema: VldSchema<Config>;
    readonly recipientSchema: VldSchema<Recipient>;
    send(message: NotifyMessage<NoInfer<Recipient>>, config: NoInfer<Config>, context: NotifyContext): Promise<NotifyResult>;
}
type PaperSize = NonNullable<PrintSettings['paper']>;
type PaperOrientation = NonNullable<PrintSettings['orientation']>;
type Margins = NonNullable<PrintSettings['marginsMm']>;
interface PrintModel {
    readonly tenant: {
        readonly name: string;
        readonly logoUrl?: string;
    };
    readonly form: {
        readonly title: string;
        readonly version: number;
        readonly locale: string;
    };
    readonly submission: {
        readonly id: string;
        readonly number: number;
        readonly createdAt: string;
        readonly status: string;
        readonly statusLabel: string;
    };
    readonly schema: FormSchema;
    readonly values: Readonly<FormValues>;
    readonly state: FormState;
    readonly fieldData?: FieldData;
    readonly verify?: {
        readonly code: string;
        readonly url: string;
    };
    readonly options: {
        readonly showEmpty: boolean;
        readonly paper: PaperSize;
        readonly orientation: PaperOrientation;
        readonly marginsMm: Margins;
    };
}
interface PdfRenderInput {
    readonly html: string;
    readonly assets: Readonly<Record<string, Uint8Array>>;
    readonly paper: PaperSize;
    readonly orientation: PaperOrientation;
    readonly marginsMm: Margins;
    readonly headerHtml?: string;
    readonly firstPageHeaderHtml?: string;
    readonly footerHtml?: string;
    readonly metadataAt?: string;
}
interface PdfRendererDef<Config = unknown> {
    readonly name: string;
    readonly configSchema: VldSchema<Config>;
    render(input: PdfRenderInput, config: NoInfer<Config>, signal?: AbortSignal): Promise<Uint8Array>;
    rasterize?(pdf: Uint8Array, options: PdfRasterOptions, config: NoInfer<Config>, signal?: AbortSignal): Promise<readonly PdfRasterPage[]>;
}
interface PdfRasterOptions {
    readonly pages?: readonly number[];
    readonly dpi: number;
    readonly maxSourcePages?: number;
    readonly maxDimension?: number;
}
interface PdfRasterPage {
    readonly page: number;
    readonly png: Uint8Array;
    readonly widthPt: number;
    readonly heightPt: number;
}
interface PdfRendererTransport {
    render(input: PdfRenderInput, signal?: AbortSignal): Promise<Uint8Array>;
    rasterize(pdf: Uint8Array, options: PdfRasterOptions, signal?: AbortSignal): Promise<readonly PdfRasterPage[]>;
}
interface PdfElementMetadata<Props = unknown> {
    readonly name: string;
    readonly label: Text;
    readonly icon: string;
    readonly propsSchema: VldSchema<Props>;
    readonly defaultProps: NoInfer<Props>;
}
interface PdfElementRenderModel extends EvaluationScope, Pick<PrintModel, 'tenant' | 'form' | 'submission' | 'options'> {
}
interface PdfElementDef<Props = unknown> extends PdfElementMetadata<Props> {
    render(props: NoInfer<Props>, model: PdfElementRenderModel): string | Promise<string>;
}
interface PdfLayoutAssets {
    readonly publishedFileIds: readonly string[];
    readonly tenantLogo: boolean;
    readonly verification: boolean;
}
interface PdfLayoutImage {
    readonly path: string;
    readonly alt: string;
    readonly inline?: string;
}
interface PdfLayoutRenderSource extends PdfElementRenderModel {
    readonly defaultLocale: string;
    readonly direction: 'ltr' | 'rtl';
    readonly functions: ReadonlyMap<string, ExprFunctionDef>;
    readonly assets: PdfRenderInput['assets'];
    readonly verificationUrl?: string;
    readonly tenantLogo?: PdfLayoutImage;
    readonly signal?: AbortSignal;
    readField(key: string, scope: EvaluationScope): {
        readonly label: string;
        readonly value: FieldPrintValue;
    } | undefined;
    readPublishedImage(id: string): PdfLayoutImage | undefined;
    readFieldImage(key: string, scope: EvaluationScope, use: 'image' | 'signature'): PdfLayoutImage | undefined;
    encodeQr(text: string): {
        readonly size: number;
        readonly modules: Uint8Array;
    } | undefined;
    renderElement(name: string, props: Record<string, unknown>, scope: EvaluationScope): string | Promise<string>;
}
interface PdfLayoutDef<Definition = unknown> {
    readonly name: string;
    readonly definitionSchema: VldSchema<Definition>;
    validatePublication?(definition: NoInfer<Definition>): boolean;
    prepareGeneration?(form: PdfLayoutEditorForm): {
        readonly schema: VldSchema<unknown>;
        toDefinition(input: unknown): NoInfer<Definition>;
    };
    plan(definition: NoInfer<Definition>): PdfLayoutAssets;
    render(definition: NoInfer<Definition>, source: PdfLayoutRenderSource): PdfRenderInput | Promise<PdfRenderInput>;
}
type PdfOverlayFontFamily = 'sans' | 'serif' | 'mono';
interface PdfOverlayField {
    readonly name: string;
    readonly kind: 'text' | 'checkbox' | 'choice' | 'unsupported';
    readonly readOnly: boolean;
    readonly options?: readonly string[];
    readonly suggestedKey?: string;
}
interface PdfOverlayCandidate {
    readonly key: string;
    readonly label?: string;
}
interface PdfOverlayInfo {
    readonly pages: readonly {
        readonly index: number;
        readonly widthPt: number;
        readonly heightPt: number;
    }[];
    readonly fields: readonly PdfOverlayField[];
}
interface PdfOverlayPlan {
    readonly baseFileId: string;
    readonly fontFamily: PdfOverlayFontFamily;
    readonly verification: boolean;
}
interface PdfOverlayImage {
    readonly bytes: Uint8Array;
    readonly mime: 'image/png' | 'image/jpeg';
}
interface PdfOverlayRenderSource extends EvaluationScope {
    readonly source: Uint8Array;
    readonly fonts: Partial<Readonly<Record<PdfOverlayFontFamily, Uint8Array>>>;
    readonly locale: string;
    readonly functions: ReadonlyMap<string, ExprFunctionDef>;
    readonly verificationUrl?: string;
    readonly signal: AbortSignal;
    readonly display: (key: string) => string | null | undefined;
    readonly readImage: (key: string) => PdfOverlayImage | undefined | Promise<PdfOverlayImage | undefined>;
    readonly encodeQr: PdfLayoutRenderSource['encodeQr'];
}
interface PdfOverlayDef<Definition = unknown> {
    readonly name: string;
    readonly definitionSchema: VldSchema<Definition>;
    inspect(source: Uint8Array, candidates: readonly PdfOverlayCandidate[], signal: AbortSignal): Promise<PdfOverlayInfo>;
    preview(source: Uint8Array, page: number, signal: AbortSignal): Promise<Uint8Array>;
    plan(definition: NoInfer<Definition>): PdfOverlayPlan;
    validateSource?(definition: NoInfer<Definition>, source: Uint8Array, signal: AbortSignal): Promise<boolean>;
    render(definition: NoInfer<Definition>, source: PdfOverlayRenderSource): Promise<Uint8Array>;
}
interface KmsProviderDef<Config = unknown> {
    readonly name: string;
    readonly configSchema: VldSchema<Config>;
    wrap(dek: Uint8Array, config: NoInfer<Config>, keyRef: string): Promise<Uint8Array>;
    unwrap(wrapped: Uint8Array, config: NoInfer<Config>, keyRef: string): Promise<Uint8Array>;
}
interface PaymentIntentInput {
    readonly amountMinor: number;
    readonly currency: string;
    readonly description: string;
    readonly reference: string;
    readonly mode: 'capture' | 'authorize';
    readonly returnUrl?: string;
    /** Explicitly mapped, validated values from the published form. Available only during creation. */
    readonly checkoutData?: Readonly<Record<string, string>>;
    readonly customer?: {
        readonly email?: string;
        readonly name?: string;
    };
}
interface PaymentIntent {
    readonly intentId: string;
    readonly client: {
        readonly kind: 'secret';
        readonly value: string;
    } | {
        readonly kind: 'redirect';
        readonly url: string;
    };
    readonly expiresAt: string;
}
interface PaymentRefundInput {
    readonly reference: string;
    readonly amountMinor: number;
    readonly currency: string;
}
interface PaymentRefundResult {
    readonly refundId: string;
    readonly amountMinor: number;
    readonly currency: string;
    readonly status: 'pending' | 'succeeded' | 'failed';
}
interface PaymentRefunds {
    refundable(intentId: string, signal: AbortSignal): Promise<{
        readonly capturedMinor: number;
        readonly refundedMinor: number;
        readonly currency: string;
    } | null>;
    /** Defaults to true. Set false when create lacks an upstream idempotency guarantee. */
    readonly createIsIdempotent?: boolean;
    /** When idempotent, use input.reference as a provider idempotency key for at least 24 hours. */
    create(intentId: string, input: PaymentRefundInput, signal: AbortSignal): Promise<PaymentRefundResult>;
    read(intentId: string, refundId: string, signal: AbortSignal): Promise<PaymentRefundResult>;
    /** Read a confirmed single-attempt refund by its original create reference without sending another refund. */
    reconcile?(intentId: string, reference: string, signal: AbortSignal): Promise<(PaymentRefundResult & {
        readonly status: 'succeeded';
    }) | null>;
}
interface PaymentCheckoutAccount {
    /** Private, stable account and configuration generation identifier. */
    readonly binding: string;
    /** Defaults to true. Set false when create lacks an upstream idempotency guarantee. */
    readonly createIsIdempotent?: boolean;
    /** When idempotent, use input.reference as a provider idempotency key for at least 24 hours. */
    createIntent(input: PaymentIntentInput, signal: AbortSignal): Promise<PaymentIntent>;
    /** Return captured funds or the currently capturable authorization, in minor units. */
    getIntent(intentId: string, signal: AbortSignal): Promise<{
        readonly status: 'pending' | 'authorized' | 'captured' | 'failed' | 'cancelled';
        readonly amountMinor: number;
        readonly currency: string;
    }>;
    readonly refunds?: PaymentRefunds;
}
type PaymentProviderWebhookResult = {
    readonly kind: 'invalid' | 'ignored';
} | {
    readonly kind: 'verified';
    readonly binding: string;
    readonly deliveryId: string;
    readonly paymentId: string;
    readonly providerIntentId: string;
    readonly status: 'captured' | 'failed' | 'refunded';
    readonly amountMinor: number;
    readonly originalAmountMinor: number;
    readonly currency: string;
};
interface PaymentProviderDef<Config = unknown> {
    readonly name: string;
    readonly configSchema: VldSchema<Config>;
    readonly currencies: readonly string[];
    /** Required checkout data keys. Forms map each key to a sensitive field ID. */
    readonly checkoutDataKeys?: readonly string[];
    /** Validate projected checkout data before the host reserves a payment. */
    readonly checkoutDataSchema?: VldSchema<unknown>;
    /** Bind operations to the same local configuration and credential snapshot before upstream I/O. */
    checkoutAccount(config: NoInfer<Config>, signal: AbortSignal): Promise<PaymentCheckoutAccount>;
    handleWebhook?(request: Request, config: NoInfer<Config>, now: Date): Promise<PaymentProviderWebhookResult>;
    readonly runtimeComponent: string;
}
interface PdfRect {
    readonly xPt: number;
    readonly yPt: number;
    readonly wPt: number;
    readonly hPt: number;
}
interface SigningProviderDef<Config = unknown> {
    readonly name: string;
    readonly configSchema: VldSchema<Config>;
    sign(pdf: Uint8Array, input: {
        readonly reason: string;
        readonly location?: string;
        readonly signerName?: string;
        readonly visible?: {
            readonly page: number;
            readonly rect: PdfRect;
        };
    }, config: NoInfer<Config>, signal: AbortSignal): Promise<Uint8Array>;
}
declare class SigningIdentityUnavailableError extends Error {
    readonly name = "SigningIdentityUnavailableError";
}
interface MapProviderDef<Config = unknown> {
    readonly name: string;
    readonly configSchema: VldSchema<Config>;
    /** Credit that stays visible on the map. */
    attribution(config: NoInfer<Config>): MapAttribution;
    maxZoom(config: NoInfer<Config>): number;
    /**
     * Address of one PNG, JPEG or WebP tile. The server sends the request itself, so the provider needs no network
     * permission. Every address of a provider must stay on the HTTPS host that its configuration selects.
     */
    tileUrl(tile: MapTile, config: NoInfer<Config>): string;
    /** Leaves out the place search when the configuration has no search service. */
    search?(config: NoInfer<Config>): MapSearchDef | undefined;
}
interface MapSearchDef {
    /** Shortest time between two requests of one server process. */
    readonly minIntervalMs: number;
    url(query: {
        readonly text: string;
        readonly locale: string;
        readonly limit: number;
    }): string;
    /** Reads the JSON answer. The server drops places outside the coordinate range. */
    places(body: unknown): readonly MapPlace[];
}

interface PdfLayoutEditorForm {
    readonly title: string;
    readonly schema: FormSchema;
    readonly locale: string;
}
interface PdfElementInspectorProps<Props = Record<string, unknown>> {
    readonly value: Props;
    readonly locale: string;
    readonly onChange: (value: Props) => void;
}
interface PdfLayoutElementEditor {
    readonly name: `${string}/${string}`;
    readonly label: Text;
    readonly defaultProps: Record<string, unknown>;
    readonly inspector?: ClientComponent<PdfElementInspectorProps>;
    readonly normalizeProps?: (value: Record<string, unknown>) => Record<string, unknown> | undefined;
}
interface PdfLayoutEditorProps extends PdfLayoutEditorForm {
    readonly definition: Record<string, unknown>;
    readonly contentLocale?: string;
    readonly elements?: readonly PdfLayoutElementEditor[];
    readonly listImages?: (signal: AbortSignal) => Promise<readonly {
        readonly id: string;
        readonly label: string;
    }[]>;
    readonly onChange: (definition: Record<string, unknown>) => void;
}
interface PdfLayoutEditorDef {
    readonly name: string;
    readonly create: (form: PdfLayoutEditorForm) => Record<string, unknown>;
    readonly component: ClientComponent<PdfLayoutEditorProps>;
}
interface PdfOverlayRect {
    readonly xPt: number;
    readonly yPt: number;
    readonly widthPt: number;
    readonly heightPt: number;
}
type PdfOverlayBinding = {
    readonly kind: 'field';
    readonly key: string;
    readonly format?: string;
} | {
    readonly kind: 'expr';
    readonly expr: string;
} | {
    readonly kind: 'check';
    readonly key: string;
    readonly equals: string | boolean;
    readonly mark: 'x' | 'check' | 'fill';
} | {
    readonly kind: 'image';
    readonly key: string;
} | {
    readonly kind: 'qr';
    readonly content: string;
};
type PdfOverlayCharacterBoxes = {
    readonly kind: 'count';
    readonly count: number;
} | {
    readonly kind: 'pitch';
    readonly pitchPt: number;
};
interface PdfOverlayPlacementStyle {
    readonly align: 'left' | 'center' | 'right';
    readonly fit: 'shrink' | 'wrap' | 'clip';
    readonly fontSizePt?: number;
    readonly boxes?: PdfOverlayCharacterBoxes;
}
declare function overlayCharacterPitch(rect: Pick<PdfOverlayRect, 'widthPt'>, boxes?: PdfOverlayCharacterBoxes): number | undefined;
type PdfOverlayAcroBinding = Extract<PdfOverlayBinding, {
    kind: 'field' | 'expr' | 'check';
}>;
interface PdfOverlayAcroFormEditorProps {
    readonly fields: PdfOverlayInfo['fields'];
    readonly schema?: FormSchema;
    readonly locale: string;
    readonly bindings: ReadonlyMap<string, PdfOverlayAcroBinding>;
    readonly onChange: (field: string, binding: PdfOverlayAcroBinding | undefined) => void;
}
interface PdfOverlayPlacementInspectorProps {
    readonly schema?: FormSchema;
    readonly locale: string;
    readonly rect: PdfOverlayRect;
    readonly binding?: PdfOverlayBinding;
    readonly style?: PdfOverlayPlacementStyle;
    readonly onChange: (binding: PdfOverlayBinding | undefined) => void;
    readonly onStyleChange: (style: PdfOverlayPlacementStyle) => void;
}
declare function printableFieldNodes(schema: FormSchema): readonly FieldNode[];
interface PdfOverlayPlacementFrame {
    readonly id: string;
    readonly rect: PdfOverlayRect;
    readonly binding?: PdfOverlayBinding;
    readonly style?: PdfOverlayPlacementStyle;
}
interface PdfOverlayDraft {
    readonly baseFileId: string;
    readonly pages: PdfOverlayInfo['pages'];
    readonly placements: readonly (PdfOverlayPlacementFrame & {
        readonly page: number;
    })[];
    readonly mappings: ReadonlyMap<string, PdfOverlayAcroBinding>;
    readonly font: {
        readonly family: PdfOverlayFontFamily;
        readonly sizePt: number;
        readonly color: string;
    };
}
type PdfOverlayTemplateSerializer = (draft: PdfOverlayDraft) => Record<string, unknown> | undefined;
type PdfOverlayTemplateDeserializer = (definition: unknown) => PdfOverlayDraft | undefined;
interface PdfOverlayCanvasProps {
    readonly page: PdfOverlayInfo['pages'][number];
    readonly preview: Blob;
    readonly label: string;
    readonly locale: string;
    readonly placements: readonly PdfOverlayPlacementFrame[];
    readonly selected: string | null;
    readonly canAdd: boolean;
    readonly onSelect: (id: string | null) => void;
    readonly onAdd: (rect: PdfOverlayRect) => void;
    readonly onChange: (id: string, rect: PdfOverlayRect) => void;
    readonly onRemove: (id: string) => void;
}
interface WorkflowInspectorOption {
    readonly value: string;
    readonly label: string;
}
interface WorkflowInspectorProps {
    readonly config: Readonly<Record<string, unknown>>;
    readonly locale: string;
    readonly steps: readonly WorkflowInspectorOption[];
    readonly fields: readonly WorkflowInspectorOption[];
    readonly summaryFields?: readonly WorkflowInspectorOption[];
    readonly webhooks?: readonly WorkflowInspectorOption[];
    readonly slackAvailable?: boolean;
    readonly statuses?: readonly WorkflowInspectorOption[];
    readonly roles?: readonly WorkflowInspectorOption[];
    readonly members?: readonly WorkflowInspectorOption[];
    readonly findMembers?: (query: string, selected: string, signal: AbortSignal) => Promise<readonly WorkflowInspectorOption[]>;
    onChange(config: Readonly<Record<string, unknown>>): void;
}
interface BuilderContext {
    readonly fields: FormContributionRegistries['fields'] & {
        registerInspector<Props>(name: string, component: ClientComponent<Props>): void;
    };
    readonly palette: {
        add(entry: {
            readonly type: string;
            readonly group: string;
            readonly keywords?: readonly string[];
        }): void;
    };
    readonly builderPanels: {
        register<Props = BuilderPanelProps>(definition: BuilderPanelDef<Props>): void;
    };
    readonly builderLints: {
        register(definition: BuilderLintDef): void;
    };
    readonly pdfLayouts: {
        registerEditor(definition: PdfLayoutEditorDef): void;
    };
    readonly pdfOverlays: {
        registerCanvas(component: ClientComponent<PdfOverlayCanvasProps>): void;
        registerPlacementInspector(component: ClientComponent<PdfOverlayPlacementInspectorProps>): void;
        registerAcroFormEditor(component: ClientComponent<PdfOverlayAcroFormEditorProps>): void;
        registerTemplateSerializer(serializer: PdfOverlayTemplateSerializer, deserializer?: PdfOverlayTemplateDeserializer): void;
    };
    readonly pdfElements: {
        register<Props>(definition: PdfElementMetadata<Props>): void;
        registerInspector<Props>(name: string, component: ClientComponent<PdfElementInspectorProps<Props>>): void;
    };
    readonly authProviders: NamedComponentRegistry;
    readonly workflowSteps: {
        register(definition: {
            readonly name: string;
            readonly component: ClientComponent<WorkflowInspectorProps>;
        }): void;
    };
    readonly adminPages: {
        register<Props = AdminPageProps>(definition: {
            readonly id: string;
            readonly component: ClientComponent<Props>;
        }): void;
    };
    readonly inboxActions: NamedComponentRegistry;
    readonly dashboardWidgets: {
        register<Config, Result>(definition: {
            readonly name: string;
            readonly component: ClientComponent<DashboardWidgetProps<Config, Result>>;
            readonly inspector?: ClientComponent<DashboardWidgetInspectorProps<Config>>;
        }): void;
    };
    readonly locales: LocaleRegistry;
}
declare function defineBuilder<Setup extends PluginSetup<BuilderContext>>(setup: Setup): Setup;

interface PrintContext {
    readonly fields: FormContributionRegistries['fields'] & {
        registerPrinter<Props>(name: string, component: ClientComponent<Props>): void;
    };
    readonly pdfElements: {
        register<Props>(definition: PdfElementMetadata<Props>): void;
        registerRenderer<Props>(name: string, component: ClientComponent<{
            readonly props: Props;
            readonly model: PdfElementRenderModel;
        }>): void;
    };
}
declare function definePrint<Setup extends PluginSetup<PrintContext>>(setup: Setup): Setup;

export { SigningIdentityUnavailableError as cn, defineBlock as d3, defineBuilder as d4, defineDataSource as d5, defineFieldType as d6, defineFunction as d7, definePrint as d8, defineRemoteValidator as d9, defineRuntime as da, defineServer as db, defineValidator as dc, overlayCharacterPitch as dd, printableFieldNodes as de, AiProviderHttpError as k };
export type { FieldPrintContext as $, AddressChoices as A, BlockDef as B, ClamAvScan as C, DashboardWidgetDef as D, DashboardWidgetProps as E, DashboardWidgetReport as F, DataSourceContext as G, HookName as H, DataSourceDef as I, DisplayRendererProps as J, DocumentsFacade as K, EnqueueJobOptions as L, EventData as M, EventEnvelope as N, EventHandler as O, EventHandlerContext as P, EventSubject as Q, ExportColumn as R, ExportDeflate as S, ExportFile as T, ExportFormatDef as U, VldSchema as V, ExportRow as W, ExportTable as X, ExportWriteInput as Y, FieldCheckIssue as Z, FieldPreset as _, AddressFormatDef as a, PaymentIntentInput as a$, FieldReceipt as a0, FieldRendererProps as a1, FieldTypeDef as a2, FieldValidateContext as a3, FileInfo as a4, FileOwner as a5, FilesFacade as a6, FormContributionRegistries as a7, FormSummary as a8, FormTemplateDef as a9, MapSearchDef as aA, MapTile as aB, Margins as aC, NamedComponentRegistry as aD, NamedContribution as aE, NotifyChannelDef as aF, NotifyContext as aG, NotifyFacade as aH, NotifyMessage as aI, NotifyResult as aJ, OidcClientConfiguration as aK, OidcProof as aL, OidcProvider as aM, OidcTransport as aN, OllamaTransport as aO, PageOptions as aP, PaperOrientation as aQ, PaperSize as aR, PasskeyCredential as aS, PasskeyProvider as aT, PasskeyRegistration as aU, PasskeyScope as aV, PasskeyVerification as aW, PasswordCredentials as aX, PasswordVerifier as aY, PaymentCheckoutAccount as aZ, PaymentIntent as a_, FormsFacade as aa, HookActor as ab, HookContext as ac, HookHandler as ad, HookInput as ae, HookInvocation as af, HookIssue as ag, HookMap as ah, HookOptions as ai, HookOutput as aj, HttpMethod as ak, InboxActionDef as al, JobContext as am, JobDefinitionOptions as an, JobHandler as ao, KmsProviderDef as ap, LocaleRegistry as aq, MagicLinkDestination as ar, MagicLinkIdentity as as, MagicLinkOrigin as at, MagicLinkProvider as au, MagicLinkSession as av, MapApi as aw, MapAttribution as ax, MapPlace as ay, MapProviderDef as az, AdminPageDef as b, RemoteValidatorDef as b$, PaymentProviderDef as b0, PaymentProviderWebhookResult as b1, PaymentRefundInput as b2, PaymentRefundResult as b3, PaymentRefunds as b4, PdfElementDef as b5, PdfElementInspectorProps as b6, PdfElementMetadata as b7, PdfElementRenderModel as b8, PdfLayoutAssets as b9, PdfOverlayTemplateSerializer as bA, PdfRasterOptions as bB, PdfRasterPage as bC, PdfRect as bD, PdfRenderInput as bE, PdfRendererDef as bF, PdfRendererTransport as bG, PhoneMetaDef as bH, PluginAuditContext as bI, PluginConfigContext as bJ, PluginDbContext as bK, PluginEventContext as bL, PluginHttpContext as bM, PluginJobContext as bN, PluginKvContext as bO, PluginLogger as bP, PluginNetContext as bQ, PluginRouteContext as bR, PluginRouteOptions as bS, PluginSecretContext as bT, PluginSetup as bU, PluginWebhookSender as bV, PluginWebhookTransport as bW, PrintContext as bX, PrintModel as bY, PublishedFormVersion as bZ, RemoteValidatorContext as b_, PdfLayoutDef as ba, PdfLayoutEditorDef as bb, PdfLayoutEditorForm as bc, PdfLayoutEditorProps as bd, PdfLayoutElementEditor as be, PdfLayoutImage as bf, PdfLayoutRenderSource as bg, PdfOverlayAcroBinding as bh, PdfOverlayAcroFormEditorProps as bi, PdfOverlayBinding as bj, PdfOverlayCandidate as bk, PdfOverlayCanvasProps as bl, PdfOverlayCharacterBoxes as bm, PdfOverlayDef as bn, PdfOverlayDraft as bo, PdfOverlayField as bp, PdfOverlayFontFamily as bq, PdfOverlayImage as br, PdfOverlayInfo as bs, PdfOverlayPlacementFrame as bt, PdfOverlayPlacementInspectorProps as bu, PdfOverlayPlacementStyle as bv, PdfOverlayPlan as bw, PdfOverlayRect as bx, PdfOverlayRenderSource as by, PdfOverlayTemplateDeserializer as bz, AdminPageProps as c, WorkflowStep as c$, ResultPage as c0, RouteHandler as c1, RunOutcome as c2, RuntimeContext as c3, SamlClientConfiguration as c4, SamlProvider as c5, SamlServiceProvider as c6, ScannerDef as c7, ScimDiscovery as c8, ScimDiscoveryCollection as c9, SubmissionPatch as cA, SubmissionQuery as cB, SubmissionQueryField as cC, SubmissionSummary as cD, SubmissionsFacade as cE, TaskRecord as cF, TaskSpec as cG, TenantSecretValidator as cH, TotpConfirmation as cI, TotpEnrollment as cJ, TotpProvider as cK, TotpSessionProof as cL, UploadApi as cM, ValidateContext as cN, ValidatorDef as cO, VerifiedOidcIdentity as cP, VerifiedSamlIdentity as cQ, WebhookPost as cR, WebhookPostResult as cS, WebhookSend as cT, WidgetQueryContext as cU, WorkflowActions as cV, WorkflowDefinition as cW, WorkflowInspectorOption as cX, WorkflowInspectorProps as cY, WorkflowOutcomeContext as cZ, WorkflowRecipient as c_, ScimGroupChange as ca, ScimGroupInput as cb, ScimGroupProtocol as cc, ScimGroupRecord as cd, ScimInput as ce, ScimInputError as cf, ScimPageQuery as cg, ScimResource as ch, ScimUserChange as ci, ScimUserInput as cj, ScimUserProtocol as ck, ScimUserRecord as cl, ServerContext as cm, SigningProviderDef as co, SqlRow as cp, SqlTag as cq, SqlValue as cr, StepContext as cs, StepId as ct, StepResult as cu, StorageAdapterDef as cv, StorageDriver as cw, SubmissionCondition as cx, SubmissionDetail as cy, SubmissionListItem as cz, AiChatRequest as d, WorkflowStepDef as d0, WorkflowTransition as d1, WorkflowTriggerDef as d2, AiChunk as e, AiContentPart as f, AiFacade as g, AiMessage as h, AiModelInfo as i, AiProviderDef as j, AiResponseData as l, AiToolCall as m, AiToolContext as n, AiToolDef as o, AiToolSpec as p, AssigneeSpec as q, AuthProviderDef as r, AuthRouteRegistrar as s, BuilderContext as t, BuilderLintContext as u, BuilderLintDef as v, BuilderPanelDef as w, BuilderPanelProps as x, ClientComponent as y, DashboardWidgetInspectorProps as z };
```

# Plugin SDK public API

Bu dosya `pnpm sdk:api` ile üretilir.

## `@wrongform/plugin-sdk`

```ts
import { H as HookName, V as VldSchema } from './client-CIZB4U59.js';
export { A as AddressChoices, a as AddressFormatDef, b as AdminPageDef, c as AdminPageProps, d as AiChatRequest, e as AiChunk, f as AiContentPart, g as AiFacade, h as AiMessage, i as AiModelInfo, j as AiProviderDef, k as AiProviderHttpError, l as AiResponseData, m as AiToolCall, n as AiToolContext, o as AiToolDef, p as AiToolSpec, q as AssigneeSpec, r as AuthProviderDef, s as AuthRouteRegistrar, B as BlockDef, t as BuilderContext, u as BuilderLintContext, v as BuilderLintDef, w as BuilderPanelDef, x as BuilderPanelProps, C as ClamAvScan, y as ClientComponent, D as DashboardWidgetDef, z as DashboardWidgetInspectorProps, E as DashboardWidgetProps, F as DashboardWidgetReport, G as DataSourceContext, I as DataSourceDef, J as DisplayRendererProps, K as DocumentsFacade, L as EnqueueJobOptions, M as EventData, N as EventEnvelope, O as EventHandler, P as EventHandlerContext, Q as EventSubject, R as ExportColumn, S as ExportDeflate, T as ExportFile, U as ExportFormatDef, W as ExportRow, X as ExportTable, Y as ExportWriteInput, Z as FieldCheckIssue, _ as FieldPrintContext, $ as FieldRendererProps, a0 as FieldTypeDef, a1 as FieldValidateContext, a2 as FileInfo, a3 as FileOwner, a4 as FilesFacade, a5 as FormContributionRegistries, a6 as FormSummary, a7 as FormTemplateDef, a8 as FormsFacade, a9 as HookActor, aa as HookContext, ab as HookHandler, ac as HookInput, ad as HookInvocation, ae as HookIssue, af as HookMap, ag as HookOptions, ah as HookOutput, ai as HttpMethod, aj as InboxActionDef, ak as JobContext, al as JobDefinitionOptions, am as JobHandler, an as KmsProviderDef, ao as LocaleRegistry, ap as MagicLinkDestination, aq as MagicLinkIdentity, ar as MagicLinkOrigin, as as MagicLinkProvider, at as MagicLinkSession, au as Margins, av as NamedComponentRegistry, aw as NamedContribution, ax as NotifyChannelDef, ay as NotifyContext, az as NotifyFacade, aA as NotifyMessage, aB as NotifyResult, aC as OidcClientConfiguration, aD as OidcProof, aE as OidcProvider, aF as OidcTransport, aG as OllamaTransport, aH as PageOptions, aI as PaperOrientation, aJ as PaperSize, aK as PasskeyCredential, aL as PasskeyProvider, aM as PasskeyRegistration, aN as PasskeyScope, aO as PasskeyVerification, aP as PasswordCredentials, aQ as PasswordVerifier, aR as PaymentCheckoutAccount, aS as PaymentIntent, aT as PaymentIntentInput, aU as PaymentProviderDef, aV as PaymentProviderWebhookResult, aW as PaymentRefundInput, aX as PaymentRefundResult, aY as PaymentRefunds, aZ as PdfElementDef, a_ as PdfElementInspectorProps, a$ as PdfElementMetadata, b0 as PdfElementRenderModel, b1 as PdfLayoutAssets, b2 as PdfLayoutDef, b3 as PdfLayoutEditorDef, b4 as PdfLayoutEditorForm, b5 as PdfLayoutEditorProps, b6 as PdfLayoutElementEditor, b7 as PdfLayoutImage, b8 as PdfLayoutRenderSource, b9 as PdfOverlayAcroBinding, ba as PdfOverlayAcroFormEditorProps, bb as PdfOverlayBinding, bc as PdfOverlayCandidate, bd as PdfOverlayCanvasProps, be as PdfOverlayCharacterBoxes, bf as PdfOverlayDef, bg as PdfOverlayDraft, bh as PdfOverlayField, bi as PdfOverlayFontFamily, bj as PdfOverlayImage, bk as PdfOverlayInfo, bl as PdfOverlayPlacementFrame, bm as PdfOverlayPlacementInspectorProps, bn as PdfOverlayPlacementStyle, bo as PdfOverlayPlan, bp as PdfOverlayRect, bq as PdfOverlayRenderSource, br as PdfOverlayTemplateDeserializer, bs as PdfOverlayTemplateSerializer, bt as PdfRasterOptions, bu as PdfRasterPage, bv as PdfRect, bw as PdfRenderInput, bx as PdfRendererDef, by as PdfRendererTransport, bz as PhoneMetaDef, bA as PluginAuditContext, bB as PluginConfigContext, bC as PluginDbContext, bD as PluginEventContext, bE as PluginHttpContext, bF as PluginJobContext, bG as PluginKvContext, bH as PluginLogger, bI as PluginNetContext, bJ as PluginRouteContext, bK as PluginRouteOptions, bL as PluginSecretContext, bM as PluginSetup, bN as PluginWebhookSender, bO as PluginWebhookTransport, bP as PrintContext, bQ as PrintModel, bR as PublishedFormVersion, bS as RemoteValidatorContext, bT as RemoteValidatorDef, bU as ResultPage, bV as RouteHandler, bW as RunOutcome, bX as RuntimeContext, bY as SamlClientConfiguration, bZ as SamlProvider, b_ as SamlServiceProvider, b$ as ScannerDef, c0 as ScimDiscovery, c1 as ScimDiscoveryCollection, c2 as ScimGroupChange, c3 as ScimGroupInput, c4 as ScimGroupProtocol, c5 as ScimGroupRecord, c6 as ScimInput, c7 as ScimInputError, c8 as ScimPageQuery, c9 as ScimResource, ca as ScimUserChange, cb as ScimUserInput, cc as ScimUserProtocol, cd as ScimUserRecord, ce as ServerContext, cf as SigningProviderDef, cg as SqlRow, ch as SqlTag, ci as SqlValue, cj as StepContext, ck as StepId, cl as StepResult, cm as StorageAdapterDef, cn as StorageDriver, co as SubmissionCondition, cp as SubmissionDetail, cq as SubmissionListItem, cr as SubmissionPatch, cs as SubmissionQuery, ct as SubmissionQueryField, cu as SubmissionSummary, cv as SubmissionsFacade, cw as TaskRecord, cx as TaskSpec, cy as TotpConfirmation, cz as TotpEnrollment, cA as TotpProvider, cB as TotpSessionProof, cC as UploadApi, cD as ValidateContext, cE as ValidatorDef, cF as VerifiedOidcIdentity, cG as VerifiedSamlIdentity, cH as WebhookPost, cI as WebhookPostResult, cJ as WebhookSend, cK as WidgetQueryContext, cL as WorkflowActions, cM as WorkflowDefinition, cN as WorkflowInspectorOption, cO as WorkflowInspectorProps, cP as WorkflowOutcomeContext, cQ as WorkflowRecipient, cR as WorkflowStep, cS as WorkflowStepDef, cT as WorkflowTransition, cU as WorkflowTriggerDef, cV as defineBlock, cW as defineBuilder, cX as defineDataSource, cY as defineFieldType, cZ as defineFunction, c_ as definePrint, c$ as defineRemoteValidator, d0 as defineRuntime, d1 as defineServer, d2 as defineValidator, d3 as overlayCharacterPitch, d4 as printableFieldNodes } from './client-CIZB4U59.js';
import { Text, FormSchemaDiff, FormSchema, FormValues, WorkflowTaskFilters, WorkflowTaskDecision, AggregateQuery } from '@wrongform/schema';
export { Address, AiFeature, BlockFragment, DisplayPrintBlock, FieldNode, FieldPrintChecklist, FieldPrintTable, FieldPrintValue, FileRef, FormSchema, FormValues, LocaleFieldData, Money, Option, RegisteredAddressMetadata, RegisteredPhoneMetadata, SlaSpec, Text, Value, addressMetadata, addressSchema, calendarDateFormatter, choiceSourceSchema, currencyFractionDigits, dashboardAskConfigSchema, dashboardDistributionConfigSchema, dashboardFormConfigSchema, dashboardMetricConfigSchema, dashboardSavedViewConfigSchema, dashboardWorkflowConfigSchema, dataKeySchema, durationMilliseconds, exprSchema, fileRefSchema, formattingLocale, localeFieldData, maxEmailPdfBytes, aggregateQuerySchema as mcpSubmissionAggregateSchema, workflowTaskDecisionSchema as mcpTaskDecisionSchema, workflowTaskFiltersSchema as mcpTaskFiltersSchema, workflowTaskIdSchema as mcpTaskIdSchema, moneySchema, normalizeJsonSchema, optionSchema, parseInterpolation, paymentFieldPropsSchema, phoneMetadata, printSettingsSchema, repeatPropsSchema, resolveText, sectionPropsSchema, selectPublishedAnalyticsEvents, textSchema, valueSchema, workflowActionSummaryKeysSchema, workflowAssigneeSchema, dataKeySchema as workflowDataKeySchema, workflowDurationSchema, formValuesSchema as workflowFormValuesSchema, workflowSlaSchema, workflowStepIdSchema, textSchema as workflowTextSchema } from '@wrongform/schema';
export { ContributionIssue, EvaluationBudget, EvaluationScope, ExprCallContext, ExprFunctionDef, ExprFunctionSignature, ExprRecord, ExprType, ExprValue, Expression, FieldData, FieldValidationContext, NodeState, evaluateExpression, expressionChildren, matchSafePattern, parseExpression, standardFunctions } from '@wrongform/engine';
import { SubmissionListItem, SubmissionsPage, PatchSubmissionMetadata, SubmissionMetadata, SubmissionNoteReceipt, SubmissionSummary } from '@wrongform/schema/inbox';
export { documentTemplateIdSchema as mcpDocumentTemplateIdSchema, patchSubmissionMetadataSchema as mcpSubmissionMetadataSchema, createSubmissionNoteSchema as mcpSubmissionNoteSchema } from '@wrongform/schema/inbox';
import { Query } from '@wrongform/schema/query';
export { querySchema as mcpSubmissionQuerySchema } from '@wrongform/schema/query';
import '@oxog/vld';

type PluginTrust = 'core' | 'platform';
type PluginEntry = 'server' | 'runtime' | 'builder' | 'print';
type PluginConfigScope = 'platform' | 'tenant' | 'both';
type PluginContribution = 'fields' | 'validators' | 'functions' | 'dataSources' | 'remoteValidators' | 'blocks' | 'templates' | 'storage' | 'antivirus' | 'pdfRenderers' | 'pdfLayouts' | 'pdfOverlays' | 'pdfElements' | 'exports' | 'notifyChannels' | 'aiProviders' | 'aiTools' | 'authProviders' | 'kmsProviders' | 'workflowSteps' | 'workflowTriggers' | 'paymentProviders' | 'signingProviders' | 'locales' | 'adminPages' | 'inboxActions' | 'dashboardWidgets' | 'builderPanels' | 'builderLints' | 'httpRoutes' | 'jobs';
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
export type { FormProofChallenge, FormProofFactory, FormProofScope, FormProofSolution, FormSubmissionGuard, McpApplyFormChangesInput, McpDocumentGenerationInput, McpDocumentQueued, McpFormChanges, McpFormChangesApplied, McpFormCreated, McpFormCreationInput, McpFormList, McpFormListInput, McpFormListItem, McpFormListResult, McpFormProposal, McpFormProposalInput, McpFormPublicationInput, McpFormPublished, McpFormSnapshot, McpFormSnapshotInput, McpFormWorkspaceList, McpRequestServices, McpSubmissionAggregate, McpSubmissionAggregateInput, McpSubmissionPage, McpSubmissionQueryInput, McpSubmissionRecord, McpSubmissionUpdateInput, McpSubmissionUpdateResult, McpToolOutcome, McpTransport, McpWorkflowTaskCompleted, McpWorkflowTaskDecision, McpWorkflowTaskList, PluginConfigScope, PluginContribution, PluginEntry, PluginManifest, PluginPermission, PluginSecretDefinition, PluginTrust, ServerEvent };
```

## `@wrongform/plugin-sdk/client`

```ts
export { ContributionIssue, EvaluationBudget, EvaluationScope, ExprCallContext, ExprFunctionDef, ExprFunctionSignature, ExprRecord, ExprType, ExprValue, Expression, FieldData, FieldValidationContext, NodeState, evaluateExpression, expressionChildren, matchSafePattern, parseExpression, standardFunctions } from '@wrongform/engine';
export { Address, BlockFragment, DisplayPrintBlock, FieldNode, FieldPrintChecklist, FieldPrintTable, FieldPrintValue, FileRef, FormSchema, FormValues, LocaleFieldData, Money, Option, RegisteredAddressMetadata, RegisteredPhoneMetadata, Text, Value, addressMetadata, addressSchema, calendarDateFormatter, choiceSourceSchema, currencyFractionDigits, dataKeySchema, exprSchema, fileRefSchema, formattingLocale, localeFieldData, moneySchema, optionSchema, parseInterpolation, paymentFieldPropsSchema, phoneMetadata, printSettingsSchema, repeatPropsSchema, resolveText, sectionPropsSchema, textSchema, valueSchema } from '@wrongform/schema';
export { A as AddressChoices, a as AddressFormatDef, c as AdminPageProps, B as BlockDef, t as BuilderContext, u as BuilderLintContext, v as BuilderLintDef, w as BuilderPanelDef, x as BuilderPanelProps, y as ClientComponent, z as DashboardWidgetInspectorProps, E as DashboardWidgetProps, G as DataSourceContext, I as DataSourceDef, J as DisplayRendererProps, Z as FieldCheckIssue, _ as FieldPrintContext, $ as FieldRendererProps, a0 as FieldTypeDef, a1 as FieldValidateContext, a5 as FormContributionRegistries, ao as LocaleRegistry, av as NamedComponentRegistry, aw as NamedContribution, aS as PaymentIntent, a_ as PdfElementInspectorProps, a$ as PdfElementMetadata, b0 as PdfElementRenderModel, b3 as PdfLayoutEditorDef, b4 as PdfLayoutEditorForm, b5 as PdfLayoutEditorProps, b6 as PdfLayoutElementEditor, b9 as PdfOverlayAcroBinding, ba as PdfOverlayAcroFormEditorProps, bb as PdfOverlayBinding, bd as PdfOverlayCanvasProps, be as PdfOverlayCharacterBoxes, bg as PdfOverlayDraft, bl as PdfOverlayPlacementFrame, bm as PdfOverlayPlacementInspectorProps, bn as PdfOverlayPlacementStyle, bp as PdfOverlayRect, br as PdfOverlayTemplateDeserializer, bs as PdfOverlayTemplateSerializer, bz as PhoneMetaDef, bM as PluginSetup, bP as PrintContext, bQ as PrintModel, bS as RemoteValidatorContext, bT as RemoteValidatorDef, bX as RuntimeContext, cC as UploadApi, cD as ValidateContext, cE as ValidatorDef, V as VldSchema, cN as WorkflowInspectorOption, cO as WorkflowInspectorProps, cV as defineBlock, cW as defineBuilder, cX as defineDataSource, cY as defineFieldType, cZ as defineFunction, c_ as definePrint, c$ as defineRemoteValidator, d0 as defineRuntime, d2 as defineValidator, d3 as overlayCharacterPitch, d4 as printableFieldNodes } from './client-CIZB4U59.js';
import '@oxog/vld';
```

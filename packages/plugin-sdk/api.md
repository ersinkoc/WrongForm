# Plugin SDK public API

Bu dosya `pnpm sdk:api` ile üretilir.

## `@wrongform/plugin-sdk`

```ts
import { H as HookName, V as VldSchema } from './client-m0rj1P_w.js';
export { A as AddressChoices, a as AddressFormatDef, b as AdminPageDef, c as AiChatRequest, d as AiChunk, e as AiContentPart, f as AiFacade, g as AiMessage, h as AiModelInfo, i as AiProviderDef, j as AiProviderHttpError, k as AiResponseData, l as AiToolCall, m as AiToolContext, n as AiToolDef, o as AiToolSpec, p as AssigneeSpec, q as AuthProviderDef, r as AuthRouteRegistrar, B as BlockDef, s as BuilderContext, t as BuilderLintContext, u as BuilderLintDef, v as BuilderPanelDef, w as BuilderPanelProps, C as ClamAvScan, x as ClientComponent, D as DashboardWidgetDef, y as DataSourceContext, z as DataSourceDef, E as DisplayRendererProps, F as DocumentsFacade, G as EnqueueJobOptions, I as EventData, J as EventEnvelope, K as EventHandler, L as EventHandlerContext, M as EventSubject, N as ExportColumn, O as ExportDeflate, P as ExportFile, Q as ExportFormatDef, R as ExportRow, S as ExportTable, T as ExportWriteInput, U as FieldCheckIssue, W as FieldPrintContext, X as FieldRendererProps, Y as FieldTypeDef, Z as FieldValidateContext, _ as FileInfo, $ as FileOwner, a0 as FilesFacade, a1 as FormContributionRegistries, a2 as FormSummary, a3 as FormTemplateDef, a4 as FormsFacade, a5 as HookActor, a6 as HookContext, a7 as HookHandler, a8 as HookInput, a9 as HookInvocation, aa as HookIssue, ab as HookMap, ac as HookOptions, ad as HookOutput, ae as HttpMethod, af as InboxActionDef, ag as JobContext, ah as JobDefinitionOptions, ai as JobHandler, aj as KmsProviderDef, ak as LocaleRegistry, al as MagicLinkDestination, am as MagicLinkIdentity, an as MagicLinkOrigin, ao as MagicLinkProvider, ap as MagicLinkSession, aq as Margins, ar as NamedComponentRegistry, as as NamedContribution, at as NotifyChannelDef, au as NotifyContext, av as NotifyFacade, aw as NotifyMessage, ax as NotifyResult, ay as OidcClientConfiguration, az as OidcProof, aA as OidcProvider, aB as OidcTransport, aC as OllamaTransport, aD as PageOptions, aE as PaperOrientation, aF as PaperSize, aG as PasskeyCredential, aH as PasskeyProvider, aI as PasskeyRegistration, aJ as PasskeyScope, aK as PasskeyVerification, aL as PasswordCredentials, aM as PasswordVerifier, aN as PaymentCheckoutAccount, aO as PaymentIntent, aP as PaymentIntentInput, aQ as PaymentProviderDef, aR as PaymentProviderWebhookResult, aS as PaymentRefundInput, aT as PaymentRefundResult, aU as PaymentRefunds, aV as PdfElementDef, aW as PdfElementInspectorProps, aX as PdfElementMetadata, aY as PdfElementRenderModel, aZ as PdfLayoutAssets, a_ as PdfLayoutDef, a$ as PdfLayoutEditorDef, b0 as PdfLayoutEditorForm, b1 as PdfLayoutEditorProps, b2 as PdfLayoutElementEditor, b3 as PdfLayoutImage, b4 as PdfLayoutRenderSource, b5 as PdfOverlayAcroBinding, b6 as PdfOverlayAcroFormEditorProps, b7 as PdfOverlayBinding, b8 as PdfOverlayCandidate, b9 as PdfOverlayCanvasProps, ba as PdfOverlayCharacterBoxes, bb as PdfOverlayDef, bc as PdfOverlayDraft, bd as PdfOverlayField, be as PdfOverlayFontFamily, bf as PdfOverlayImage, bg as PdfOverlayInfo, bh as PdfOverlayPlacementFrame, bi as PdfOverlayPlacementInspectorProps, bj as PdfOverlayPlacementStyle, bk as PdfOverlayPlan, bl as PdfOverlayRect, bm as PdfOverlayRenderSource, bn as PdfOverlayTemplateDeserializer, bo as PdfOverlayTemplateSerializer, bp as PdfRasterOptions, bq as PdfRasterPage, br as PdfRect, bs as PdfRenderInput, bt as PdfRendererDef, bu as PdfRendererTransport, bv as PhoneMetaDef, bw as PluginAuditContext, bx as PluginConfigContext, by as PluginDbContext, bz as PluginEventContext, bA as PluginHttpContext, bB as PluginJobContext, bC as PluginKvContext, bD as PluginLogger, bE as PluginNetContext, bF as PluginRouteContext, bG as PluginRouteOptions, bH as PluginSecretContext, bI as PluginSetup, bJ as PluginWebhookSender, bK as PluginWebhookTransport, bL as PrintContext, bM as PrintModel, bN as PublishedFormVersion, bO as RemoteValidatorContext, bP as RemoteValidatorDef, bQ as ResultPage, bR as RouteHandler, bS as RunOutcome, bT as RuntimeContext, bU as SamlClientConfiguration, bV as SamlProvider, bW as SamlServiceProvider, bX as ScannerDef, bY as ScimDiscovery, bZ as ScimDiscoveryCollection, b_ as ScimGroupChange, b$ as ScimGroupInput, c0 as ScimGroupProtocol, c1 as ScimGroupRecord, c2 as ScimInput, c3 as ScimInputError, c4 as ScimPageQuery, c5 as ScimResource, c6 as ScimUserChange, c7 as ScimUserInput, c8 as ScimUserProtocol, c9 as ScimUserRecord, ca as ServerContext, cb as SigningProviderDef, cc as SqlRow, cd as SqlTag, ce as SqlValue, cf as StepContext, cg as StepId, ch as StepResult, ci as StorageAdapterDef, cj as StorageDriver, ck as SubmissionCondition, cl as SubmissionDetail, cm as SubmissionListItem, cn as SubmissionPatch, co as SubmissionQuery, cp as SubmissionQueryField, cq as SubmissionSummary, cr as SubmissionsFacade, cs as TaskRecord, ct as TaskSpec, cu as TotpConfirmation, cv as TotpEnrollment, cw as TotpProvider, cx as TotpSessionProof, cy as UploadApi, cz as ValidateContext, cA as ValidatorDef, cB as VerifiedOidcIdentity, cC as VerifiedSamlIdentity, cD as WebhookPost, cE as WebhookPostResult, cF as WebhookSend, cG as WidgetQueryContext, cH as WorkflowActions, cI as WorkflowDefinition, cJ as WorkflowInspectorOption, cK as WorkflowInspectorProps, cL as WorkflowOutcomeContext, cM as WorkflowRecipient, cN as WorkflowStep, cO as WorkflowStepDef, cP as WorkflowTransition, cQ as WorkflowTriggerDef, cR as defineBlock, cS as defineBuilder, cT as defineDataSource, cU as defineFieldType, cV as defineFunction, cW as definePrint, cX as defineRemoteValidator, cY as defineRuntime, cZ as defineServer, c_ as defineValidator, c$ as overlayCharacterPitch, d0 as printableFieldNodes } from './client-m0rj1P_w.js';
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
export { A as AddressChoices, a as AddressFormatDef, B as BlockDef, s as BuilderContext, t as BuilderLintContext, u as BuilderLintDef, v as BuilderPanelDef, w as BuilderPanelProps, x as ClientComponent, y as DataSourceContext, z as DataSourceDef, E as DisplayRendererProps, U as FieldCheckIssue, W as FieldPrintContext, X as FieldRendererProps, Y as FieldTypeDef, Z as FieldValidateContext, a1 as FormContributionRegistries, ak as LocaleRegistry, ar as NamedComponentRegistry, as as NamedContribution, aO as PaymentIntent, aW as PdfElementInspectorProps, aX as PdfElementMetadata, aY as PdfElementRenderModel, a$ as PdfLayoutEditorDef, b0 as PdfLayoutEditorForm, b1 as PdfLayoutEditorProps, b2 as PdfLayoutElementEditor, b5 as PdfOverlayAcroBinding, b6 as PdfOverlayAcroFormEditorProps, b7 as PdfOverlayBinding, b9 as PdfOverlayCanvasProps, ba as PdfOverlayCharacterBoxes, bc as PdfOverlayDraft, bh as PdfOverlayPlacementFrame, bi as PdfOverlayPlacementInspectorProps, bj as PdfOverlayPlacementStyle, bl as PdfOverlayRect, bn as PdfOverlayTemplateDeserializer, bo as PdfOverlayTemplateSerializer, bv as PhoneMetaDef, bI as PluginSetup, bL as PrintContext, bM as PrintModel, bO as RemoteValidatorContext, bP as RemoteValidatorDef, bT as RuntimeContext, cy as UploadApi, cz as ValidateContext, cA as ValidatorDef, V as VldSchema, cJ as WorkflowInspectorOption, cK as WorkflowInspectorProps, cR as defineBlock, cS as defineBuilder, cT as defineDataSource, cU as defineFieldType, cV as defineFunction, cW as definePrint, cX as defineRemoteValidator, cY as defineRuntime, c_ as defineValidator, c$ as overlayCharacterPitch, d0 as printableFieldNodes } from './client-m0rj1P_w.js';
import '@oxog/vld';
```

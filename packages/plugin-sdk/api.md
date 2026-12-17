# Plugin SDK public API

Bu dosya `pnpm sdk:api` ile üretilir.

## `@wrongform/plugin-sdk`

```ts
import { H as HookName, V as VldSchema } from './client-BNRhNPHT.js';
export { A as AddressChoices, a as AddressFormatDef, b as AdminPageDef, c as AdminPageProps, d as AiChatRequest, e as AiChunk, f as AiContentPart, g as AiFacade, h as AiMessage, i as AiModelInfo, j as AiProviderDef, k as AiProviderHttpError, l as AiResponseData, m as AiToolCall, n as AiToolContext, o as AiToolDef, p as AiToolSpec, q as AssigneeSpec, r as AuthProviderDef, s as AuthRouteRegistrar, B as BlockDef, t as BuilderContext, u as BuilderLintContext, v as BuilderLintDef, w as BuilderPanelDef, x as BuilderPanelProps, C as ClamAvScan, y as ClientComponent, D as DashboardWidgetDef, z as DataSourceContext, E as DataSourceDef, F as DisplayRendererProps, G as DocumentsFacade, I as EnqueueJobOptions, J as EventData, K as EventEnvelope, L as EventHandler, M as EventHandlerContext, N as EventSubject, O as ExportColumn, P as ExportDeflate, Q as ExportFile, R as ExportFormatDef, S as ExportRow, T as ExportTable, U as ExportWriteInput, W as FieldCheckIssue, X as FieldPrintContext, Y as FieldRendererProps, Z as FieldTypeDef, _ as FieldValidateContext, $ as FileInfo, a0 as FileOwner, a1 as FilesFacade, a2 as FormContributionRegistries, a3 as FormSummary, a4 as FormTemplateDef, a5 as FormsFacade, a6 as HookActor, a7 as HookContext, a8 as HookHandler, a9 as HookInput, aa as HookInvocation, ab as HookIssue, ac as HookMap, ad as HookOptions, ae as HookOutput, af as HttpMethod, ag as InboxActionDef, ah as JobContext, ai as JobDefinitionOptions, aj as JobHandler, ak as KmsProviderDef, al as LocaleRegistry, am as MagicLinkDestination, an as MagicLinkIdentity, ao as MagicLinkOrigin, ap as MagicLinkProvider, aq as MagicLinkSession, ar as Margins, as as NamedComponentRegistry, at as NamedContribution, au as NotifyChannelDef, av as NotifyContext, aw as NotifyFacade, ax as NotifyMessage, ay as NotifyResult, az as OidcClientConfiguration, aA as OidcProof, aB as OidcProvider, aC as OidcTransport, aD as OllamaTransport, aE as PageOptions, aF as PaperOrientation, aG as PaperSize, aH as PasskeyCredential, aI as PasskeyProvider, aJ as PasskeyRegistration, aK as PasskeyScope, aL as PasskeyVerification, aM as PasswordCredentials, aN as PasswordVerifier, aO as PaymentCheckoutAccount, aP as PaymentIntent, aQ as PaymentIntentInput, aR as PaymentProviderDef, aS as PaymentProviderWebhookResult, aT as PaymentRefundInput, aU as PaymentRefundResult, aV as PaymentRefunds, aW as PdfElementDef, aX as PdfElementInspectorProps, aY as PdfElementMetadata, aZ as PdfElementRenderModel, a_ as PdfLayoutAssets, a$ as PdfLayoutDef, b0 as PdfLayoutEditorDef, b1 as PdfLayoutEditorForm, b2 as PdfLayoutEditorProps, b3 as PdfLayoutElementEditor, b4 as PdfLayoutImage, b5 as PdfLayoutRenderSource, b6 as PdfOverlayAcroBinding, b7 as PdfOverlayAcroFormEditorProps, b8 as PdfOverlayBinding, b9 as PdfOverlayCandidate, ba as PdfOverlayCanvasProps, bb as PdfOverlayCharacterBoxes, bc as PdfOverlayDef, bd as PdfOverlayDraft, be as PdfOverlayField, bf as PdfOverlayFontFamily, bg as PdfOverlayImage, bh as PdfOverlayInfo, bi as PdfOverlayPlacementFrame, bj as PdfOverlayPlacementInspectorProps, bk as PdfOverlayPlacementStyle, bl as PdfOverlayPlan, bm as PdfOverlayRect, bn as PdfOverlayRenderSource, bo as PdfOverlayTemplateDeserializer, bp as PdfOverlayTemplateSerializer, bq as PdfRasterOptions, br as PdfRasterPage, bs as PdfRect, bt as PdfRenderInput, bu as PdfRendererDef, bv as PdfRendererTransport, bw as PhoneMetaDef, bx as PluginAuditContext, by as PluginConfigContext, bz as PluginDbContext, bA as PluginEventContext, bB as PluginHttpContext, bC as PluginJobContext, bD as PluginKvContext, bE as PluginLogger, bF as PluginNetContext, bG as PluginRouteContext, bH as PluginRouteOptions, bI as PluginSecretContext, bJ as PluginSetup, bK as PluginWebhookSender, bL as PluginWebhookTransport, bM as PrintContext, bN as PrintModel, bO as PublishedFormVersion, bP as RemoteValidatorContext, bQ as RemoteValidatorDef, bR as ResultPage, bS as RouteHandler, bT as RunOutcome, bU as RuntimeContext, bV as SamlClientConfiguration, bW as SamlProvider, bX as SamlServiceProvider, bY as ScannerDef, bZ as ScimDiscovery, b_ as ScimDiscoveryCollection, b$ as ScimGroupChange, c0 as ScimGroupInput, c1 as ScimGroupProtocol, c2 as ScimGroupRecord, c3 as ScimInput, c4 as ScimInputError, c5 as ScimPageQuery, c6 as ScimResource, c7 as ScimUserChange, c8 as ScimUserInput, c9 as ScimUserProtocol, ca as ScimUserRecord, cb as ServerContext, cc as SigningProviderDef, cd as SqlRow, ce as SqlTag, cf as SqlValue, cg as StepContext, ch as StepId, ci as StepResult, cj as StorageAdapterDef, ck as StorageDriver, cl as SubmissionCondition, cm as SubmissionDetail, cn as SubmissionListItem, co as SubmissionPatch, cp as SubmissionQuery, cq as SubmissionQueryField, cr as SubmissionSummary, cs as SubmissionsFacade, ct as TaskRecord, cu as TaskSpec, cv as TotpConfirmation, cw as TotpEnrollment, cx as TotpProvider, cy as TotpSessionProof, cz as UploadApi, cA as ValidateContext, cB as ValidatorDef, cC as VerifiedOidcIdentity, cD as VerifiedSamlIdentity, cE as WebhookPost, cF as WebhookPostResult, cG as WebhookSend, cH as WidgetQueryContext, cI as WorkflowActions, cJ as WorkflowDefinition, cK as WorkflowInspectorOption, cL as WorkflowInspectorProps, cM as WorkflowOutcomeContext, cN as WorkflowRecipient, cO as WorkflowStep, cP as WorkflowStepDef, cQ as WorkflowTransition, cR as WorkflowTriggerDef, cS as defineBlock, cT as defineBuilder, cU as defineDataSource, cV as defineFieldType, cW as defineFunction, cX as definePrint, cY as defineRemoteValidator, cZ as defineRuntime, c_ as defineServer, c$ as defineValidator, d0 as overlayCharacterPitch, d1 as printableFieldNodes } from './client-BNRhNPHT.js';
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
export { A as AddressChoices, a as AddressFormatDef, c as AdminPageProps, B as BlockDef, t as BuilderContext, u as BuilderLintContext, v as BuilderLintDef, w as BuilderPanelDef, x as BuilderPanelProps, y as ClientComponent, z as DataSourceContext, E as DataSourceDef, F as DisplayRendererProps, W as FieldCheckIssue, X as FieldPrintContext, Y as FieldRendererProps, Z as FieldTypeDef, _ as FieldValidateContext, a2 as FormContributionRegistries, al as LocaleRegistry, as as NamedComponentRegistry, at as NamedContribution, aP as PaymentIntent, aX as PdfElementInspectorProps, aY as PdfElementMetadata, aZ as PdfElementRenderModel, b0 as PdfLayoutEditorDef, b1 as PdfLayoutEditorForm, b2 as PdfLayoutEditorProps, b3 as PdfLayoutElementEditor, b6 as PdfOverlayAcroBinding, b7 as PdfOverlayAcroFormEditorProps, b8 as PdfOverlayBinding, ba as PdfOverlayCanvasProps, bb as PdfOverlayCharacterBoxes, bd as PdfOverlayDraft, bi as PdfOverlayPlacementFrame, bj as PdfOverlayPlacementInspectorProps, bk as PdfOverlayPlacementStyle, bm as PdfOverlayRect, bo as PdfOverlayTemplateDeserializer, bp as PdfOverlayTemplateSerializer, bw as PhoneMetaDef, bJ as PluginSetup, bM as PrintContext, bN as PrintModel, bP as RemoteValidatorContext, bQ as RemoteValidatorDef, bU as RuntimeContext, cz as UploadApi, cA as ValidateContext, cB as ValidatorDef, V as VldSchema, cK as WorkflowInspectorOption, cL as WorkflowInspectorProps, cS as defineBlock, cT as defineBuilder, cU as defineDataSource, cV as defineFieldType, cW as defineFunction, cX as definePrint, cY as defineRemoteValidator, cZ as defineRuntime, c$ as defineValidator, d0 as overlayCharacterPitch, d1 as printableFieldNodes } from './client-BNRhNPHT.js';
import '@oxog/vld';
```

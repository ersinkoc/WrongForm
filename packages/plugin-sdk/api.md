# Plugin SDK public API

Bu dosya `pnpm sdk:api` ile üretilir.

## `@wrongform/plugin-sdk`

```ts
import { H as HookName, V as VldSchema } from './client-CrAc7oeG.js';
export { A as AddressChoices, a as AddressFormatDef, b as AdminPageDef, c as AiChatRequest, d as AiChunk, e as AiContentPart, f as AiFacade, g as AiMessage, h as AiModelInfo, i as AiProviderDef, j as AiProviderHttpError, k as AiResponseData, l as AiToolCall, m as AiToolContext, n as AiToolDef, o as AiToolSpec, p as AssigneeSpec, q as AuthProviderDef, r as AuthRouteRegistrar, B as BlockDef, s as BuilderContext, t as BuilderLintContext, u as BuilderLintDef, v as BuilderPanelDef, C as ClamAvScan, w as ClientComponent, D as DashboardWidgetDef, x as DataSourceContext, y as DataSourceDef, z as DisplayRendererProps, E as DocumentsFacade, F as EnqueueJobOptions, G as EventData, I as EventEnvelope, J as EventHandler, K as EventHandlerContext, L as EventSubject, M as ExportColumn, N as ExportDeflate, O as ExportFile, P as ExportFormatDef, Q as ExportRow, R as ExportTable, S as ExportWriteInput, T as FieldCheckIssue, U as FieldPrintContext, W as FieldRendererProps, X as FieldTypeDef, Y as FieldValidateContext, Z as FileInfo, _ as FileOwner, $ as FilesFacade, a0 as FormContributionRegistries, a1 as FormSummary, a2 as FormTemplateDef, a3 as FormsFacade, a4 as HookActor, a5 as HookContext, a6 as HookHandler, a7 as HookInput, a8 as HookInvocation, a9 as HookIssue, aa as HookMap, ab as HookOptions, ac as HookOutput, ad as HttpMethod, ae as InboxActionDef, af as JobContext, ag as JobDefinitionOptions, ah as JobHandler, ai as KmsProviderDef, aj as LocaleRegistry, ak as MagicLinkDestination, al as MagicLinkIdentity, am as MagicLinkOrigin, an as MagicLinkProvider, ao as MagicLinkSession, ap as Margins, aq as NamedComponentRegistry, ar as NamedContribution, as as NotifyChannelDef, at as NotifyContext, au as NotifyFacade, av as NotifyMessage, aw as NotifyResult, ax as OidcClientConfiguration, ay as OidcProof, az as OidcProvider, aA as OidcTransport, aB as OllamaTransport, aC as PageOptions, aD as PaperOrientation, aE as PaperSize, aF as PasskeyCredential, aG as PasskeyProvider, aH as PasskeyRegistration, aI as PasskeyScope, aJ as PasskeyVerification, aK as PasswordCredentials, aL as PasswordVerifier, aM as PaymentCheckoutAccount, aN as PaymentIntent, aO as PaymentIntentInput, aP as PaymentProviderDef, aQ as PaymentProviderWebhookResult, aR as PdfElementDef, aS as PdfElementInspectorProps, aT as PdfElementMetadata, aU as PdfElementRenderModel, aV as PdfLayoutAssets, aW as PdfLayoutDef, aX as PdfLayoutEditorDef, aY as PdfLayoutEditorForm, aZ as PdfLayoutEditorProps, a_ as PdfLayoutElementEditor, a$ as PdfLayoutImage, b0 as PdfLayoutRenderSource, b1 as PdfOverlayAcroBinding, b2 as PdfOverlayAcroFormEditorProps, b3 as PdfOverlayBinding, b4 as PdfOverlayCandidate, b5 as PdfOverlayCanvasProps, b6 as PdfOverlayCharacterBoxes, b7 as PdfOverlayDef, b8 as PdfOverlayDraft, b9 as PdfOverlayField, ba as PdfOverlayFontFamily, bb as PdfOverlayImage, bc as PdfOverlayInfo, bd as PdfOverlayPlacementFrame, be as PdfOverlayPlacementInspectorProps, bf as PdfOverlayPlacementStyle, bg as PdfOverlayPlan, bh as PdfOverlayRect, bi as PdfOverlayRenderSource, bj as PdfOverlayTemplateDeserializer, bk as PdfOverlayTemplateSerializer, bl as PdfRasterOptions, bm as PdfRasterPage, bn as PdfRect, bo as PdfRenderInput, bp as PdfRendererDef, bq as PdfRendererTransport, br as PhoneMetaDef, bs as PluginAuditContext, bt as PluginConfigContext, bu as PluginDbContext, bv as PluginEventContext, bw as PluginHttpContext, bx as PluginJobContext, by as PluginKvContext, bz as PluginLogger, bA as PluginNetContext, bB as PluginRouteContext, bC as PluginRouteOptions, bD as PluginSecretContext, bE as PluginSetup, bF as PluginWebhookSender, bG as PluginWebhookTransport, bH as PrintContext, bI as PrintModel, bJ as PublishedFormVersion, bK as RemoteValidatorContext, bL as RemoteValidatorDef, bM as ResultPage, bN as RouteHandler, bO as RunOutcome, bP as RuntimeContext, bQ as SamlClientConfiguration, bR as SamlProvider, bS as SamlServiceProvider, bT as ScannerDef, bU as ScimDiscovery, bV as ScimDiscoveryCollection, bW as ScimGroupChange, bX as ScimGroupInput, bY as ScimGroupProtocol, bZ as ScimGroupRecord, b_ as ScimInput, b$ as ScimInputError, c0 as ScimPageQuery, c1 as ScimResource, c2 as ScimUserChange, c3 as ScimUserInput, c4 as ScimUserProtocol, c5 as ScimUserRecord, c6 as ServerContext, c7 as SigningProviderDef, c8 as SqlRow, c9 as SqlTag, ca as SqlValue, cb as StepContext, cc as StepId, cd as StepResult, ce as StorageAdapterDef, cf as StorageDriver, cg as SubmissionCondition, ch as SubmissionDetail, ci as SubmissionListItem, cj as SubmissionPatch, ck as SubmissionQuery, cl as SubmissionQueryField, cm as SubmissionSummary, cn as SubmissionsFacade, co as TaskRecord, cp as TaskSpec, cq as TotpConfirmation, cr as TotpEnrollment, cs as TotpProvider, ct as TotpSessionProof, cu as UploadApi, cv as ValidateContext, cw as ValidatorDef, cx as VerifiedOidcIdentity, cy as VerifiedSamlIdentity, cz as WebhookPost, cA as WebhookPostResult, cB as WebhookSend, cC as WidgetQueryContext, cD as WorkflowActions, cE as WorkflowDefinition, cF as WorkflowInspectorOption, cG as WorkflowInspectorProps, cH as WorkflowOutcomeContext, cI as WorkflowRecipient, cJ as WorkflowStep, cK as WorkflowStepDef, cL as WorkflowTransition, cM as WorkflowTriggerDef, cN as defineBlock, cO as defineBuilder, cP as defineDataSource, cQ as defineFieldType, cR as defineFunction, cS as definePrint, cT as defineRemoteValidator, cU as defineRuntime, cV as defineServer, cW as defineValidator, cX as overlayCharacterPitch, cY as printableFieldNodes } from './client-CrAc7oeG.js';
import { Text, FormSchemaDiff, FormSchema, FormValues, WorkflowTaskFilters, WorkflowTaskDecision, AggregateQuery } from '@wrongform/schema';
export { Address, AiFeature, BlockFragment, DisplayPrintBlock, FieldNode, FieldPrintChecklist, FieldPrintTable, FieldPrintValue, FileRef, FormSchema, FormValues, LocaleFieldData, Money, Option, RegisteredAddressMetadata, RegisteredPhoneMetadata, SlaSpec, Text, Value, addressMetadata, addressSchema, calendarDateFormatter, choiceSourceSchema, currencyFractionDigits, dataKeySchema, durationMilliseconds, exprSchema, fileRefSchema, formattingLocale, localeFieldData, maxEmailPdfBytes, aggregateQuerySchema as mcpSubmissionAggregateSchema, workflowTaskDecisionSchema as mcpTaskDecisionSchema, workflowTaskFiltersSchema as mcpTaskFiltersSchema, workflowTaskIdSchema as mcpTaskIdSchema, moneySchema, normalizeJsonSchema, optionSchema, parseInterpolation, paymentFieldPropsSchema, phoneMetadata, printSettingsSchema, repeatPropsSchema, resolveText, sectionPropsSchema, selectPublishedAnalyticsEvents, textSchema, valueSchema, workflowActionSummaryKeysSchema, workflowAssigneeSchema, dataKeySchema as workflowDataKeySchema, workflowDurationSchema, formValuesSchema as workflowFormValuesSchema, workflowSlaSchema, workflowStepIdSchema, textSchema as workflowTextSchema } from '@wrongform/schema';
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
export { A as AddressChoices, a as AddressFormatDef, B as BlockDef, s as BuilderContext, t as BuilderLintContext, u as BuilderLintDef, v as BuilderPanelDef, w as ClientComponent, x as DataSourceContext, y as DataSourceDef, z as DisplayRendererProps, T as FieldCheckIssue, U as FieldPrintContext, W as FieldRendererProps, X as FieldTypeDef, Y as FieldValidateContext, a0 as FormContributionRegistries, aj as LocaleRegistry, aq as NamedComponentRegistry, ar as NamedContribution, aN as PaymentIntent, aS as PdfElementInspectorProps, aT as PdfElementMetadata, aU as PdfElementRenderModel, aX as PdfLayoutEditorDef, aY as PdfLayoutEditorForm, aZ as PdfLayoutEditorProps, a_ as PdfLayoutElementEditor, b1 as PdfOverlayAcroBinding, b2 as PdfOverlayAcroFormEditorProps, b3 as PdfOverlayBinding, b5 as PdfOverlayCanvasProps, b6 as PdfOverlayCharacterBoxes, b8 as PdfOverlayDraft, bd as PdfOverlayPlacementFrame, be as PdfOverlayPlacementInspectorProps, bf as PdfOverlayPlacementStyle, bh as PdfOverlayRect, bj as PdfOverlayTemplateDeserializer, bk as PdfOverlayTemplateSerializer, br as PhoneMetaDef, bE as PluginSetup, bH as PrintContext, bI as PrintModel, bK as RemoteValidatorContext, bL as RemoteValidatorDef, bP as RuntimeContext, cu as UploadApi, cv as ValidateContext, cw as ValidatorDef, V as VldSchema, cF as WorkflowInspectorOption, cG as WorkflowInspectorProps, cN as defineBlock, cO as defineBuilder, cP as defineDataSource, cQ as defineFieldType, cR as defineFunction, cS as definePrint, cT as defineRemoteValidator, cU as defineRuntime, cW as defineValidator, cX as overlayCharacterPitch, cY as printableFieldNodes } from './client-CrAc7oeG.js';
import '@oxog/vld';
```

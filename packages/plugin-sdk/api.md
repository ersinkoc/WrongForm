# Plugin SDK public API

Bu dosya `pnpm sdk:api` ile üretilir.

## `@wrongform/plugin-sdk`

```ts
import { H as HookName, V as VldSchema } from './client-CWyxQsCt.js';
export { A as AddressChoices, a as AddressFormatDef, b as AdminPageDef, c as AiChatRequest, d as AiChunk, e as AiContentPart, f as AiFacade, g as AiFeature, h as AiMessage, i as AiModelInfo, j as AiProviderDef, k as AiToolCall, l as AiToolContext, m as AiToolDef, n as AiToolSpec, o as AssigneeSpec, p as AuthProviderDef, q as AuthRouteRegistrar, B as BlockDef, r as BuilderContext, s as BuilderLintDef, t as BuilderPanelDef, C as ClamAvScan, u as ClientComponent, D as DashboardWidgetDef, v as DataSourceContext, w as DataSourceDef, x as DisplayRendererProps, y as DocumentsFacade, E as EnqueueJobOptions, z as EventData, F as EventEnvelope, G as EventHandler, I as EventHandlerContext, J as EventSubject, K as ExportColumn, L as ExportDeflate, M as ExportFile, N as ExportFormatDef, O as ExportRow, P as ExportTable, Q as ExportWriteInput, R as FieldCheckIssue, S as FieldPrintContext, T as FieldRendererProps, U as FieldTypeDef, W as FieldValidateContext, X as FileInfo, Y as FileOwner, Z as FilesFacade, _ as FormContributionRegistries, $ as FormSummary, a0 as FormTemplateDef, a1 as FormsFacade, a2 as HookActor, a3 as HookContext, a4 as HookHandler, a5 as HookInput, a6 as HookInvocation, a7 as HookIssue, a8 as HookMap, a9 as HookOptions, aa as HookOutput, ab as HttpMethod, ac as InboxActionDef, ad as JobContext, ae as JobDefinitionOptions, af as JobHandler, ag as KmsProviderDef, ah as LocaleRegistry, ai as MagicLinkIdentity, aj as MagicLinkOrigin, ak as MagicLinkProvider, al as MagicLinkSession, am as Margins, an as NamedComponentRegistry, ao as NamedContribution, ap as NotifyChannelDef, aq as NotifyContext, ar as NotifyFacade, as as NotifyMessage, at as NotifyResult, au as PageOptions, av as PaperOrientation, aw as PaperSize, ax as PasswordCredentials, ay as PasswordVerifier, az as PaymentIntent, aA as PaymentIntentInput, aB as PaymentProviderDef, aC as PdfElementDef, aD as PdfElementInspectorProps, aE as PdfElementMetadata, aF as PdfElementRenderModel, aG as PdfLayoutAssets, aH as PdfLayoutDef, aI as PdfLayoutEditorDef, aJ as PdfLayoutEditorForm, aK as PdfLayoutEditorProps, aL as PdfLayoutElementEditor, aM as PdfLayoutImage, aN as PdfLayoutRenderSource, aO as PdfOverlayBinding, aP as PdfOverlayCandidate, aQ as PdfOverlayCanvasProps, aR as PdfOverlayDef, aS as PdfOverlayField, aT as PdfOverlayFontFamily, aU as PdfOverlayImage, aV as PdfOverlayInfo, aW as PdfOverlayPlacementFrame, aX as PdfOverlayPlacementInspectorProps, aY as PdfOverlayPlan, aZ as PdfOverlayRect, a_ as PdfOverlayRenderSource, a$ as PdfRasterOptions, b0 as PdfRasterPage, b1 as PdfRect, b2 as PdfRenderInput, b3 as PdfRendererDef, b4 as PdfRendererTransport, b5 as PhoneMetaDef, b6 as PluginAuditContext, b7 as PluginConfigContext, b8 as PluginDbContext, b9 as PluginEventContext, ba as PluginHttpContext, bb as PluginJobContext, bc as PluginKvContext, bd as PluginLogger, be as PluginNetContext, bf as PluginRouteContext, bg as PluginRouteOptions, bh as PluginSecretContext, bi as PluginSetup, bj as PluginWebhookSender, bk as PluginWebhookTransport, bl as PrintContext, bm as PrintModel, bn as PublishedFormVersion, bo as RemoteValidatorContext, bp as RemoteValidatorDef, bq as ResultPage, br as RouteHandler, bs as RunOutcome, bt as RuntimeContext, bu as ScannerDef, bv as ServerContext, bw as SigningProviderDef, bx as SqlRow, by as SqlTag, bz as SqlValue, bA as StepContext, bB as StepId, bC as StepResult, bD as StorageAdapterDef, bE as StorageDriver, bF as SubmissionCondition, bG as SubmissionDetail, bH as SubmissionListItem, bI as SubmissionPatch, bJ as SubmissionQuery, bK as SubmissionQueryField, bL as SubmissionSummary, bM as SubmissionsFacade, bN as TaskRecord, bO as TaskSpec, bP as TotpConfirmation, bQ as TotpEnrollment, bR as TotpProvider, bS as TotpSessionProof, bT as UploadApi, bU as ValidateContext, bV as ValidatorDef, bW as WebhookPost, bX as WebhookPostResult, bY as WebhookSend, bZ as WidgetQueryContext, b_ as WorkflowDefinition, b$ as WorkflowStep, c0 as WorkflowStepDef, c1 as WorkflowTransition, c2 as WorkflowTriggerDef, c3 as defineBlock, c4 as defineBuilder, c5 as defineDataSource, c6 as defineFieldType, c7 as defineFunction, c8 as definePrint, c9 as defineRemoteValidator, ca as defineRuntime, cb as defineServer, cc as defineValidator, cd as printableFieldNodes } from './client-CWyxQsCt.js';
import { Text } from '@wrongform/schema';
export { Address, BlockFragment, DisplayPrintBlock, FieldNode, FieldPrintChecklist, FieldPrintTable, FieldPrintValue, FileRef, FormSchema, FormValues, LocaleFieldData, Money, Option, RegisteredAddressMetadata, RegisteredPhoneMetadata, Text, Value, addressMetadata, addressSchema, calendarDateFormatter, choiceSourceSchema, currencyFractionDigits, dataKeySchema, exprSchema, fileRefSchema, formattingLocale, localeFieldData, moneySchema, optionSchema, parseInterpolation, phoneMetadata, printSettingsSchema, repeatPropsSchema, resolveText, sectionPropsSchema, textSchema, valueSchema } from '@wrongform/schema';
export { ContributionIssue, EvaluationBudget, EvaluationScope, ExprCallContext, ExprFunctionDef, ExprFunctionSignature, ExprRecord, ExprType, ExprValue, Expression, FieldData, FieldValidationContext, NodeState, evaluateExpression, matchSafePattern, parseExpression, standardFunctions } from '@wrongform/engine';
import '@oxog/vld';

type PluginTrust = 'core' | 'platform';
type PluginEntry = 'server' | 'runtime' | 'builder' | 'print';
type PluginConfigScope = 'platform' | 'tenant' | 'both';
type PluginContribution = 'fields' | 'validators' | 'functions' | 'dataSources' | 'remoteValidators' | 'blocks' | 'templates' | 'storage' | 'antivirus' | 'pdfRenderers' | 'pdfLayouts' | 'pdfOverlays' | 'pdfElements' | 'exports' | 'notifyChannels' | 'aiProviders' | 'aiTools' | 'authProviders' | 'kmsProviders' | 'workflowSteps' | 'workflowTriggers' | 'paymentProviders' | 'signingProviders' | 'locales' | 'adminPages' | 'inboxActions' | 'dashboardWidgets' | 'builderPanels' | 'builderLints' | 'httpRoutes' | 'jobs';
type PluginPermission = `hooks:${HookName}` | `events:subscribe:${string}` | `network:${string}` | 'storage:own' | 'forms:read' | 'submissions:read' | 'submissions:write' | 'files:read' | 'files:write' | 'documents:generate' | 'notify:send' | 'ai:invoke' | 'http:routes' | 'jobs' | 'secrets' | 'tenants:iterate' | 'audit:capture' | 'webhooks:deliver' | 'identity:passwords' | 'identity:totp' | 'identity:magic-links';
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

export { HookName, VldSchema, definePlugin, readServerEvents, readStorageParts };
export type { FormProofChallenge, FormProofFactory, FormProofScope, FormProofSolution, FormSubmissionGuard, PluginConfigScope, PluginContribution, PluginEntry, PluginManifest, PluginPermission, PluginSecretDefinition, PluginTrust, ServerEvent };
```

## `@wrongform/plugin-sdk/client`

```ts
export { ContributionIssue, EvaluationBudget, EvaluationScope, ExprCallContext, ExprFunctionDef, ExprFunctionSignature, ExprRecord, ExprType, ExprValue, Expression, FieldData, FieldValidationContext, NodeState, evaluateExpression, matchSafePattern, parseExpression, standardFunctions } from '@wrongform/engine';
export { Address, BlockFragment, DisplayPrintBlock, FieldNode, FieldPrintChecklist, FieldPrintTable, FieldPrintValue, FileRef, FormSchema, FormValues, LocaleFieldData, Money, Option, RegisteredAddressMetadata, RegisteredPhoneMetadata, Text, Value, addressMetadata, addressSchema, calendarDateFormatter, choiceSourceSchema, currencyFractionDigits, dataKeySchema, exprSchema, fileRefSchema, formattingLocale, localeFieldData, moneySchema, optionSchema, parseInterpolation, phoneMetadata, printSettingsSchema, repeatPropsSchema, resolveText, sectionPropsSchema, textSchema, valueSchema } from '@wrongform/schema';
export { A as AddressChoices, a as AddressFormatDef, B as BlockDef, r as BuilderContext, s as BuilderLintDef, t as BuilderPanelDef, u as ClientComponent, v as DataSourceContext, w as DataSourceDef, x as DisplayRendererProps, R as FieldCheckIssue, S as FieldPrintContext, T as FieldRendererProps, U as FieldTypeDef, W as FieldValidateContext, _ as FormContributionRegistries, ah as LocaleRegistry, an as NamedComponentRegistry, ao as NamedContribution, az as PaymentIntent, aD as PdfElementInspectorProps, aE as PdfElementMetadata, aF as PdfElementRenderModel, aI as PdfLayoutEditorDef, aJ as PdfLayoutEditorForm, aK as PdfLayoutEditorProps, aL as PdfLayoutElementEditor, aO as PdfOverlayBinding, aQ as PdfOverlayCanvasProps, aW as PdfOverlayPlacementFrame, aX as PdfOverlayPlacementInspectorProps, aZ as PdfOverlayRect, b5 as PhoneMetaDef, bi as PluginSetup, bl as PrintContext, bm as PrintModel, bo as RemoteValidatorContext, bp as RemoteValidatorDef, bt as RuntimeContext, bT as UploadApi, bU as ValidateContext, bV as ValidatorDef, V as VldSchema, c3 as defineBlock, c4 as defineBuilder, c5 as defineDataSource, c6 as defineFieldType, c7 as defineFunction, c8 as definePrint, c9 as defineRemoteValidator, ca as defineRuntime, cc as defineValidator, cd as printableFieldNodes } from './client-CWyxQsCt.js';
import '@oxog/vld';
```

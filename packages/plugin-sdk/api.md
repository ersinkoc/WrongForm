# Plugin SDK public API

Bu dosya `pnpm sdk:api` ile üretilir.

## `@wrongform/plugin-sdk`

```ts
import { H as HookName, V as VldSchema } from './client-C1xsvXuk.js';
export { A as AddressChoices, a as AddressFormatDef, b as AdminPageDef, c as AiChatRequest, d as AiChunk, e as AiContentPart, f as AiFacade, g as AiFeature, h as AiMessage, i as AiModelInfo, j as AiProviderDef, k as AiToolCall, l as AiToolContext, m as AiToolDef, n as AiToolSpec, o as AssigneeSpec, p as AuthProviderDef, q as AuthRouteRegistrar, B as BlockDef, r as BuilderContext, s as BuilderLintDef, t as BuilderPanelDef, C as ClamAvScan, u as ClientComponent, D as DashboardWidgetDef, v as DataSourceContext, w as DataSourceDef, x as DisplayRendererProps, y as DocumentsFacade, E as EnqueueJobOptions, z as EventData, F as EventEnvelope, G as EventHandler, I as EventHandlerContext, J as EventSubject, K as ExportColumn, L as ExportDeflate, M as ExportFile, N as ExportFormatDef, O as ExportRow, P as ExportTable, Q as ExportWriteInput, R as FieldCheckIssue, S as FieldPrintContext, T as FieldRendererProps, U as FieldTypeDef, W as FieldValidateContext, X as FileInfo, Y as FileOwner, Z as FilesFacade, _ as FormContributionRegistries, $ as FormSummary, a0 as FormTemplateDef, a1 as FormsFacade, a2 as HookActor, a3 as HookContext, a4 as HookHandler, a5 as HookInput, a6 as HookInvocation, a7 as HookIssue, a8 as HookMap, a9 as HookOptions, aa as HookOutput, ab as HttpMethod, ac as InboxActionDef, ad as JobContext, ae as JobDefinitionOptions, af as JobHandler, ag as KmsProviderDef, ah as LocaleRegistry, ai as MagicLinkIdentity, aj as MagicLinkOrigin, ak as MagicLinkProvider, al as MagicLinkSession, am as Margins, an as NamedComponentRegistry, ao as NamedContribution, ap as NotifyChannelDef, aq as NotifyContext, ar as NotifyFacade, as as NotifyMessage, at as NotifyResult, au as PageOptions, av as PaperOrientation, aw as PaperSize, ax as PasswordCredentials, ay as PasswordVerifier, az as PaymentIntent, aA as PaymentIntentInput, aB as PaymentProviderDef, aC as PdfElementDef, aD as PdfElementInspectorProps, aE as PdfElementMetadata, aF as PdfElementRenderModel, aG as PdfLayoutAssets, aH as PdfLayoutDef, aI as PdfLayoutEditorDef, aJ as PdfLayoutEditorForm, aK as PdfLayoutEditorProps, aL as PdfLayoutElementEditor, aM as PdfLayoutImage, aN as PdfLayoutRenderSource, aO as PdfOverlayAcroBinding, aP as PdfOverlayAcroFormEditorProps, aQ as PdfOverlayBinding, aR as PdfOverlayCandidate, aS as PdfOverlayCanvasProps, aT as PdfOverlayCharacterBoxes, aU as PdfOverlayDef, aV as PdfOverlayField, aW as PdfOverlayFontFamily, aX as PdfOverlayImage, aY as PdfOverlayInfo, aZ as PdfOverlayPlacementFrame, a_ as PdfOverlayPlacementInspectorProps, a$ as PdfOverlayPlacementStyle, b0 as PdfOverlayPlan, b1 as PdfOverlayRect, b2 as PdfOverlayRenderSource, b3 as PdfRasterOptions, b4 as PdfRasterPage, b5 as PdfRect, b6 as PdfRenderInput, b7 as PdfRendererDef, b8 as PdfRendererTransport, b9 as PhoneMetaDef, ba as PluginAuditContext, bb as PluginConfigContext, bc as PluginDbContext, bd as PluginEventContext, be as PluginHttpContext, bf as PluginJobContext, bg as PluginKvContext, bh as PluginLogger, bi as PluginNetContext, bj as PluginRouteContext, bk as PluginRouteOptions, bl as PluginSecretContext, bm as PluginSetup, bn as PluginWebhookSender, bo as PluginWebhookTransport, bp as PrintContext, bq as PrintModel, br as PublishedFormVersion, bs as RemoteValidatorContext, bt as RemoteValidatorDef, bu as ResultPage, bv as RouteHandler, bw as RunOutcome, bx as RuntimeContext, by as ScannerDef, bz as ServerContext, bA as SigningProviderDef, bB as SqlRow, bC as SqlTag, bD as SqlValue, bE as StepContext, bF as StepId, bG as StepResult, bH as StorageAdapterDef, bI as StorageDriver, bJ as SubmissionCondition, bK as SubmissionDetail, bL as SubmissionListItem, bM as SubmissionPatch, bN as SubmissionQuery, bO as SubmissionQueryField, bP as SubmissionSummary, bQ as SubmissionsFacade, bR as TaskRecord, bS as TaskSpec, bT as TotpConfirmation, bU as TotpEnrollment, bV as TotpProvider, bW as TotpSessionProof, bX as UploadApi, bY as ValidateContext, bZ as ValidatorDef, b_ as WebhookPost, b$ as WebhookPostResult, c0 as WebhookSend, c1 as WidgetQueryContext, c2 as WorkflowDefinition, c3 as WorkflowStep, c4 as WorkflowStepDef, c5 as WorkflowTransition, c6 as WorkflowTriggerDef, c7 as defineBlock, c8 as defineBuilder, c9 as defineDataSource, ca as defineFieldType, cb as defineFunction, cc as definePrint, cd as defineRemoteValidator, ce as defineRuntime, cf as defineServer, cg as defineValidator, ch as overlayCharacterPitch, ci as printableFieldNodes } from './client-C1xsvXuk.js';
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
export { A as AddressChoices, a as AddressFormatDef, B as BlockDef, r as BuilderContext, s as BuilderLintDef, t as BuilderPanelDef, u as ClientComponent, v as DataSourceContext, w as DataSourceDef, x as DisplayRendererProps, R as FieldCheckIssue, S as FieldPrintContext, T as FieldRendererProps, U as FieldTypeDef, W as FieldValidateContext, _ as FormContributionRegistries, ah as LocaleRegistry, an as NamedComponentRegistry, ao as NamedContribution, az as PaymentIntent, aD as PdfElementInspectorProps, aE as PdfElementMetadata, aF as PdfElementRenderModel, aI as PdfLayoutEditorDef, aJ as PdfLayoutEditorForm, aK as PdfLayoutEditorProps, aL as PdfLayoutElementEditor, aO as PdfOverlayAcroBinding, aP as PdfOverlayAcroFormEditorProps, aQ as PdfOverlayBinding, aS as PdfOverlayCanvasProps, aT as PdfOverlayCharacterBoxes, aZ as PdfOverlayPlacementFrame, a_ as PdfOverlayPlacementInspectorProps, a$ as PdfOverlayPlacementStyle, b1 as PdfOverlayRect, b9 as PhoneMetaDef, bm as PluginSetup, bp as PrintContext, bq as PrintModel, bs as RemoteValidatorContext, bt as RemoteValidatorDef, bx as RuntimeContext, bX as UploadApi, bY as ValidateContext, bZ as ValidatorDef, V as VldSchema, c7 as defineBlock, c8 as defineBuilder, c9 as defineDataSource, ca as defineFieldType, cb as defineFunction, cc as definePrint, cd as defineRemoteValidator, ce as defineRuntime, cg as defineValidator, ch as overlayCharacterPitch, ci as printableFieldNodes } from './client-C1xsvXuk.js';
import '@oxog/vld';
```

# Plugin SDK public API

Bu dosya `pnpm sdk:api` ile üretilir.

## `@wrongform/plugin-sdk`

```ts
import { H as HookName, V as VldSchema } from './client-DkAA4fPx.js';
export { A as AddressChoices, a as AddressFormatDef, b as AdminPageDef, c as AiChatRequest, d as AiChunk, e as AiContentPart, f as AiFacade, g as AiFeature, h as AiMessage, i as AiModelInfo, j as AiProviderDef, k as AiToolCall, l as AiToolContext, m as AiToolDef, n as AiToolSpec, o as AssigneeSpec, p as AuthProviderDef, q as AuthRouteRegistrar, B as BlockDef, r as BuilderContext, s as BuilderLintDef, t as BuilderPanelDef, C as ClamAvScan, u as ClientComponent, D as DashboardWidgetDef, v as DataSourceContext, w as DataSourceDef, x as DisplayRendererProps, y as DocumentsFacade, E as EnqueueJobOptions, z as EventData, F as EventEnvelope, G as EventHandler, I as EventHandlerContext, J as EventSubject, K as ExportColumn, L as ExportDeflate, M as ExportFile, N as ExportFormatDef, O as ExportRow, P as ExportTable, Q as ExportWriteInput, R as FieldCheckIssue, S as FieldPrintContext, T as FieldRendererProps, U as FieldTypeDef, W as FieldValidateContext, X as FileInfo, Y as FileOwner, Z as FilesFacade, _ as FormContributionRegistries, $ as FormSummary, a0 as FormTemplateDef, a1 as FormsFacade, a2 as HookActor, a3 as HookContext, a4 as HookHandler, a5 as HookInput, a6 as HookInvocation, a7 as HookIssue, a8 as HookMap, a9 as HookOptions, aa as HookOutput, ab as HttpMethod, ac as InboxActionDef, ad as JobContext, ae as JobDefinitionOptions, af as JobHandler, ag as KmsProviderDef, ah as LocaleRegistry, ai as MagicLinkIdentity, aj as MagicLinkOrigin, ak as MagicLinkProvider, al as MagicLinkSession, am as Margins, an as NamedComponentRegistry, ao as NamedContribution, ap as NotifyChannelDef, aq as NotifyContext, ar as NotifyFacade, as as NotifyMessage, at as NotifyResult, au as PageOptions, av as PaperOrientation, aw as PaperSize, ax as PasswordCredentials, ay as PasswordVerifier, az as PaymentIntent, aA as PaymentIntentInput, aB as PaymentProviderDef, aC as PdfElementDef, aD as PdfElementInspectorProps, aE as PdfElementMetadata, aF as PdfElementRenderModel, aG as PdfLayoutAssets, aH as PdfLayoutDef, aI as PdfLayoutEditorDef, aJ as PdfLayoutEditorForm, aK as PdfLayoutEditorProps, aL as PdfLayoutElementEditor, aM as PdfLayoutImage, aN as PdfLayoutRenderSource, aO as PdfOverlayAcroBinding, aP as PdfOverlayAcroFormEditorProps, aQ as PdfOverlayBinding, aR as PdfOverlayCandidate, aS as PdfOverlayCanvasProps, aT as PdfOverlayCharacterBoxes, aU as PdfOverlayDef, aV as PdfOverlayDraft, aW as PdfOverlayField, aX as PdfOverlayFontFamily, aY as PdfOverlayImage, aZ as PdfOverlayInfo, a_ as PdfOverlayPlacementFrame, a$ as PdfOverlayPlacementInspectorProps, b0 as PdfOverlayPlacementStyle, b1 as PdfOverlayPlan, b2 as PdfOverlayRect, b3 as PdfOverlayRenderSource, b4 as PdfOverlayTemplateSerializer, b5 as PdfRasterOptions, b6 as PdfRasterPage, b7 as PdfRect, b8 as PdfRenderInput, b9 as PdfRendererDef, ba as PdfRendererTransport, bb as PhoneMetaDef, bc as PluginAuditContext, bd as PluginConfigContext, be as PluginDbContext, bf as PluginEventContext, bg as PluginHttpContext, bh as PluginJobContext, bi as PluginKvContext, bj as PluginLogger, bk as PluginNetContext, bl as PluginRouteContext, bm as PluginRouteOptions, bn as PluginSecretContext, bo as PluginSetup, bp as PluginWebhookSender, bq as PluginWebhookTransport, br as PrintContext, bs as PrintModel, bt as PublishedFormVersion, bu as RemoteValidatorContext, bv as RemoteValidatorDef, bw as ResultPage, bx as RouteHandler, by as RunOutcome, bz as RuntimeContext, bA as ScannerDef, bB as ServerContext, bC as SigningProviderDef, bD as SqlRow, bE as SqlTag, bF as SqlValue, bG as StepContext, bH as StepId, bI as StepResult, bJ as StorageAdapterDef, bK as StorageDriver, bL as SubmissionCondition, bM as SubmissionDetail, bN as SubmissionListItem, bO as SubmissionPatch, bP as SubmissionQuery, bQ as SubmissionQueryField, bR as SubmissionSummary, bS as SubmissionsFacade, bT as TaskRecord, bU as TaskSpec, bV as TotpConfirmation, bW as TotpEnrollment, bX as TotpProvider, bY as TotpSessionProof, bZ as UploadApi, b_ as ValidateContext, b$ as ValidatorDef, c0 as WebhookPost, c1 as WebhookPostResult, c2 as WebhookSend, c3 as WidgetQueryContext, c4 as WorkflowDefinition, c5 as WorkflowStep, c6 as WorkflowStepDef, c7 as WorkflowTransition, c8 as WorkflowTriggerDef, c9 as defineBlock, ca as defineBuilder, cb as defineDataSource, cc as defineFieldType, cd as defineFunction, ce as definePrint, cf as defineRemoteValidator, cg as defineRuntime, ch as defineServer, ci as defineValidator, cj as overlayCharacterPitch, ck as printableFieldNodes } from './client-DkAA4fPx.js';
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
export { A as AddressChoices, a as AddressFormatDef, B as BlockDef, r as BuilderContext, s as BuilderLintDef, t as BuilderPanelDef, u as ClientComponent, v as DataSourceContext, w as DataSourceDef, x as DisplayRendererProps, R as FieldCheckIssue, S as FieldPrintContext, T as FieldRendererProps, U as FieldTypeDef, W as FieldValidateContext, _ as FormContributionRegistries, ah as LocaleRegistry, an as NamedComponentRegistry, ao as NamedContribution, az as PaymentIntent, aD as PdfElementInspectorProps, aE as PdfElementMetadata, aF as PdfElementRenderModel, aI as PdfLayoutEditorDef, aJ as PdfLayoutEditorForm, aK as PdfLayoutEditorProps, aL as PdfLayoutElementEditor, aO as PdfOverlayAcroBinding, aP as PdfOverlayAcroFormEditorProps, aQ as PdfOverlayBinding, aS as PdfOverlayCanvasProps, aT as PdfOverlayCharacterBoxes, aV as PdfOverlayDraft, a_ as PdfOverlayPlacementFrame, a$ as PdfOverlayPlacementInspectorProps, b0 as PdfOverlayPlacementStyle, b2 as PdfOverlayRect, b4 as PdfOverlayTemplateSerializer, bb as PhoneMetaDef, bo as PluginSetup, br as PrintContext, bs as PrintModel, bu as RemoteValidatorContext, bv as RemoteValidatorDef, bz as RuntimeContext, bZ as UploadApi, b_ as ValidateContext, b$ as ValidatorDef, V as VldSchema, c9 as defineBlock, ca as defineBuilder, cb as defineDataSource, cc as defineFieldType, cd as defineFunction, ce as definePrint, cf as defineRemoteValidator, cg as defineRuntime, ci as defineValidator, cj as overlayCharacterPitch, ck as printableFieldNodes } from './client-DkAA4fPx.js';
import '@oxog/vld';
```

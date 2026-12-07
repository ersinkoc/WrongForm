# Plugin SDK public API

Bu dosya `pnpm sdk:api` ile üretilir.

## `@wrongform/plugin-sdk`

```ts
import { H as HookName, V as VldSchema } from './client-B2FyqTJj.js';
export { A as AddressChoices, a as AddressFormatDef, b as AdminPageDef, c as AiChatRequest, d as AiChunk, e as AiContentPart, f as AiFacade, g as AiMessage, h as AiModelInfo, i as AiProviderDef, j as AiProviderHttpError, k as AiToolCall, l as AiToolContext, m as AiToolDef, n as AiToolSpec, o as AssigneeSpec, p as AuthProviderDef, q as AuthRouteRegistrar, B as BlockDef, r as BuilderContext, s as BuilderLintDef, t as BuilderPanelDef, C as ClamAvScan, u as ClientComponent, D as DashboardWidgetDef, v as DataSourceContext, w as DataSourceDef, x as DisplayRendererProps, y as DocumentsFacade, E as EnqueueJobOptions, z as EventData, F as EventEnvelope, G as EventHandler, I as EventHandlerContext, J as EventSubject, K as ExportColumn, L as ExportDeflate, M as ExportFile, N as ExportFormatDef, O as ExportRow, P as ExportTable, Q as ExportWriteInput, R as FieldCheckIssue, S as FieldPrintContext, T as FieldRendererProps, U as FieldTypeDef, W as FieldValidateContext, X as FileInfo, Y as FileOwner, Z as FilesFacade, _ as FormContributionRegistries, $ as FormSummary, a0 as FormTemplateDef, a1 as FormsFacade, a2 as HookActor, a3 as HookContext, a4 as HookHandler, a5 as HookInput, a6 as HookInvocation, a7 as HookIssue, a8 as HookMap, a9 as HookOptions, aa as HookOutput, ab as HttpMethod, ac as InboxActionDef, ad as JobContext, ae as JobDefinitionOptions, af as JobHandler, ag as KmsProviderDef, ah as LocaleRegistry, ai as MagicLinkIdentity, aj as MagicLinkOrigin, ak as MagicLinkProvider, al as MagicLinkSession, am as Margins, an as NamedComponentRegistry, ao as NamedContribution, ap as NotifyChannelDef, aq as NotifyContext, ar as NotifyFacade, as as NotifyMessage, at as NotifyResult, au as PageOptions, av as PaperOrientation, aw as PaperSize, ax as PasswordCredentials, ay as PasswordVerifier, az as PaymentIntent, aA as PaymentIntentInput, aB as PaymentProviderDef, aC as PdfElementDef, aD as PdfElementInspectorProps, aE as PdfElementMetadata, aF as PdfElementRenderModel, aG as PdfLayoutAssets, aH as PdfLayoutDef, aI as PdfLayoutEditorDef, aJ as PdfLayoutEditorForm, aK as PdfLayoutEditorProps, aL as PdfLayoutElementEditor, aM as PdfLayoutImage, aN as PdfLayoutRenderSource, aO as PdfOverlayAcroBinding, aP as PdfOverlayAcroFormEditorProps, aQ as PdfOverlayBinding, aR as PdfOverlayCandidate, aS as PdfOverlayCanvasProps, aT as PdfOverlayCharacterBoxes, aU as PdfOverlayDef, aV as PdfOverlayDraft, aW as PdfOverlayField, aX as PdfOverlayFontFamily, aY as PdfOverlayImage, aZ as PdfOverlayInfo, a_ as PdfOverlayPlacementFrame, a$ as PdfOverlayPlacementInspectorProps, b0 as PdfOverlayPlacementStyle, b1 as PdfOverlayPlan, b2 as PdfOverlayRect, b3 as PdfOverlayRenderSource, b4 as PdfOverlayTemplateDeserializer, b5 as PdfOverlayTemplateSerializer, b6 as PdfRasterOptions, b7 as PdfRasterPage, b8 as PdfRect, b9 as PdfRenderInput, ba as PdfRendererDef, bb as PdfRendererTransport, bc as PhoneMetaDef, bd as PluginAuditContext, be as PluginConfigContext, bf as PluginDbContext, bg as PluginEventContext, bh as PluginHttpContext, bi as PluginJobContext, bj as PluginKvContext, bk as PluginLogger, bl as PluginNetContext, bm as PluginRouteContext, bn as PluginRouteOptions, bo as PluginSecretContext, bp as PluginSetup, bq as PluginWebhookSender, br as PluginWebhookTransport, bs as PrintContext, bt as PrintModel, bu as PublishedFormVersion, bv as RemoteValidatorContext, bw as RemoteValidatorDef, bx as ResultPage, by as RouteHandler, bz as RunOutcome, bA as RuntimeContext, bB as ScannerDef, bC as ServerContext, bD as SigningProviderDef, bE as SqlRow, bF as SqlTag, bG as SqlValue, bH as StepContext, bI as StepId, bJ as StepResult, bK as StorageAdapterDef, bL as StorageDriver, bM as SubmissionCondition, bN as SubmissionDetail, bO as SubmissionListItem, bP as SubmissionPatch, bQ as SubmissionQuery, bR as SubmissionQueryField, bS as SubmissionSummary, bT as SubmissionsFacade, bU as TaskRecord, bV as TaskSpec, bW as TotpConfirmation, bX as TotpEnrollment, bY as TotpProvider, bZ as TotpSessionProof, b_ as UploadApi, b$ as ValidateContext, c0 as ValidatorDef, c1 as WebhookPost, c2 as WebhookPostResult, c3 as WebhookSend, c4 as WidgetQueryContext, c5 as WorkflowDefinition, c6 as WorkflowStep, c7 as WorkflowStepDef, c8 as WorkflowTransition, c9 as WorkflowTriggerDef, ca as defineBlock, cb as defineBuilder, cc as defineDataSource, cd as defineFieldType, ce as defineFunction, cf as definePrint, cg as defineRemoteValidator, ch as defineRuntime, ci as defineServer, cj as defineValidator, ck as overlayCharacterPitch, cl as printableFieldNodes } from './client-B2FyqTJj.js';
import { Text } from '@wrongform/schema';
export { Address, AiFeature, BlockFragment, DisplayPrintBlock, FieldNode, FieldPrintChecklist, FieldPrintTable, FieldPrintValue, FileRef, FormSchema, FormValues, LocaleFieldData, Money, Option, RegisteredAddressMetadata, RegisteredPhoneMetadata, Text, Value, addressMetadata, addressSchema, calendarDateFormatter, choiceSourceSchema, currencyFractionDigits, dataKeySchema, exprSchema, fileRefSchema, formattingLocale, localeFieldData, maxEmailPdfBytes, moneySchema, optionSchema, parseInterpolation, phoneMetadata, printSettingsSchema, repeatPropsSchema, resolveText, sectionPropsSchema, textSchema, valueSchema } from '@wrongform/schema';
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
export { A as AddressChoices, a as AddressFormatDef, B as BlockDef, r as BuilderContext, s as BuilderLintDef, t as BuilderPanelDef, u as ClientComponent, v as DataSourceContext, w as DataSourceDef, x as DisplayRendererProps, R as FieldCheckIssue, S as FieldPrintContext, T as FieldRendererProps, U as FieldTypeDef, W as FieldValidateContext, _ as FormContributionRegistries, ah as LocaleRegistry, an as NamedComponentRegistry, ao as NamedContribution, az as PaymentIntent, aD as PdfElementInspectorProps, aE as PdfElementMetadata, aF as PdfElementRenderModel, aI as PdfLayoutEditorDef, aJ as PdfLayoutEditorForm, aK as PdfLayoutEditorProps, aL as PdfLayoutElementEditor, aO as PdfOverlayAcroBinding, aP as PdfOverlayAcroFormEditorProps, aQ as PdfOverlayBinding, aS as PdfOverlayCanvasProps, aT as PdfOverlayCharacterBoxes, aV as PdfOverlayDraft, a_ as PdfOverlayPlacementFrame, a$ as PdfOverlayPlacementInspectorProps, b0 as PdfOverlayPlacementStyle, b2 as PdfOverlayRect, b4 as PdfOverlayTemplateDeserializer, b5 as PdfOverlayTemplateSerializer, bc as PhoneMetaDef, bp as PluginSetup, bs as PrintContext, bt as PrintModel, bv as RemoteValidatorContext, bw as RemoteValidatorDef, bA as RuntimeContext, b_ as UploadApi, b$ as ValidateContext, c0 as ValidatorDef, V as VldSchema, ca as defineBlock, cb as defineBuilder, cc as defineDataSource, cd as defineFieldType, ce as defineFunction, cf as definePrint, cg as defineRemoteValidator, ch as defineRuntime, cj as defineValidator, ck as overlayCharacterPitch, cl as printableFieldNodes } from './client-B2FyqTJj.js';
import '@oxog/vld';
```

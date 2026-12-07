# Plugin SDK public API

Bu dosya `pnpm sdk:api` ile üretilir.

## `@wrongform/plugin-sdk`

```ts
import { H as HookName, V as VldSchema } from './client-BPUcKQbb.js';
export { A as AddressChoices, a as AddressFormatDef, b as AdminPageDef, c as AiChatRequest, d as AiChunk, e as AiContentPart, f as AiFacade, g as AiMessage, h as AiModelInfo, i as AiProviderDef, j as AiProviderHttpError, k as AiToolCall, l as AiToolContext, m as AiToolDef, n as AiToolSpec, o as AssigneeSpec, p as AuthProviderDef, q as AuthRouteRegistrar, B as BlockDef, r as BuilderContext, s as BuilderLintDef, t as BuilderPanelDef, C as ClamAvScan, u as ClientComponent, D as DashboardWidgetDef, v as DataSourceContext, w as DataSourceDef, x as DisplayRendererProps, y as DocumentsFacade, E as EnqueueJobOptions, z as EventData, F as EventEnvelope, G as EventHandler, I as EventHandlerContext, J as EventSubject, K as ExportColumn, L as ExportDeflate, M as ExportFile, N as ExportFormatDef, O as ExportRow, P as ExportTable, Q as ExportWriteInput, R as FieldCheckIssue, S as FieldPrintContext, T as FieldRendererProps, U as FieldTypeDef, W as FieldValidateContext, X as FileInfo, Y as FileOwner, Z as FilesFacade, _ as FormContributionRegistries, $ as FormSummary, a0 as FormTemplateDef, a1 as FormsFacade, a2 as HookActor, a3 as HookContext, a4 as HookHandler, a5 as HookInput, a6 as HookInvocation, a7 as HookIssue, a8 as HookMap, a9 as HookOptions, aa as HookOutput, ab as HttpMethod, ac as InboxActionDef, ad as JobContext, ae as JobDefinitionOptions, af as JobHandler, ag as KmsProviderDef, ah as LocaleRegistry, ai as MagicLinkIdentity, aj as MagicLinkOrigin, ak as MagicLinkProvider, al as MagicLinkSession, am as Margins, an as NamedComponentRegistry, ao as NamedContribution, ap as NotifyChannelDef, aq as NotifyContext, ar as NotifyFacade, as as NotifyMessage, at as NotifyResult, au as OllamaTransport, av as PageOptions, aw as PaperOrientation, ax as PaperSize, ay as PasswordCredentials, az as PasswordVerifier, aA as PaymentIntent, aB as PaymentIntentInput, aC as PaymentProviderDef, aD as PdfElementDef, aE as PdfElementInspectorProps, aF as PdfElementMetadata, aG as PdfElementRenderModel, aH as PdfLayoutAssets, aI as PdfLayoutDef, aJ as PdfLayoutEditorDef, aK as PdfLayoutEditorForm, aL as PdfLayoutEditorProps, aM as PdfLayoutElementEditor, aN as PdfLayoutImage, aO as PdfLayoutRenderSource, aP as PdfOverlayAcroBinding, aQ as PdfOverlayAcroFormEditorProps, aR as PdfOverlayBinding, aS as PdfOverlayCandidate, aT as PdfOverlayCanvasProps, aU as PdfOverlayCharacterBoxes, aV as PdfOverlayDef, aW as PdfOverlayDraft, aX as PdfOverlayField, aY as PdfOverlayFontFamily, aZ as PdfOverlayImage, a_ as PdfOverlayInfo, a$ as PdfOverlayPlacementFrame, b0 as PdfOverlayPlacementInspectorProps, b1 as PdfOverlayPlacementStyle, b2 as PdfOverlayPlan, b3 as PdfOverlayRect, b4 as PdfOverlayRenderSource, b5 as PdfOverlayTemplateDeserializer, b6 as PdfOverlayTemplateSerializer, b7 as PdfRasterOptions, b8 as PdfRasterPage, b9 as PdfRect, ba as PdfRenderInput, bb as PdfRendererDef, bc as PdfRendererTransport, bd as PhoneMetaDef, be as PluginAuditContext, bf as PluginConfigContext, bg as PluginDbContext, bh as PluginEventContext, bi as PluginHttpContext, bj as PluginJobContext, bk as PluginKvContext, bl as PluginLogger, bm as PluginNetContext, bn as PluginRouteContext, bo as PluginRouteOptions, bp as PluginSecretContext, bq as PluginSetup, br as PluginWebhookSender, bs as PluginWebhookTransport, bt as PrintContext, bu as PrintModel, bv as PublishedFormVersion, bw as RemoteValidatorContext, bx as RemoteValidatorDef, by as ResultPage, bz as RouteHandler, bA as RunOutcome, bB as RuntimeContext, bC as ScannerDef, bD as ServerContext, bE as SigningProviderDef, bF as SqlRow, bG as SqlTag, bH as SqlValue, bI as StepContext, bJ as StepId, bK as StepResult, bL as StorageAdapterDef, bM as StorageDriver, bN as SubmissionCondition, bO as SubmissionDetail, bP as SubmissionListItem, bQ as SubmissionPatch, bR as SubmissionQuery, bS as SubmissionQueryField, bT as SubmissionSummary, bU as SubmissionsFacade, bV as TaskRecord, bW as TaskSpec, bX as TotpConfirmation, bY as TotpEnrollment, bZ as TotpProvider, b_ as TotpSessionProof, b$ as UploadApi, c0 as ValidateContext, c1 as ValidatorDef, c2 as WebhookPost, c3 as WebhookPostResult, c4 as WebhookSend, c5 as WidgetQueryContext, c6 as WorkflowDefinition, c7 as WorkflowStep, c8 as WorkflowStepDef, c9 as WorkflowTransition, ca as WorkflowTriggerDef, cb as defineBlock, cc as defineBuilder, cd as defineDataSource, ce as defineFieldType, cf as defineFunction, cg as definePrint, ch as defineRemoteValidator, ci as defineRuntime, cj as defineServer, ck as defineValidator, cl as overlayCharacterPitch, cm as printableFieldNodes } from './client-BPUcKQbb.js';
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
export { A as AddressChoices, a as AddressFormatDef, B as BlockDef, r as BuilderContext, s as BuilderLintDef, t as BuilderPanelDef, u as ClientComponent, v as DataSourceContext, w as DataSourceDef, x as DisplayRendererProps, R as FieldCheckIssue, S as FieldPrintContext, T as FieldRendererProps, U as FieldTypeDef, W as FieldValidateContext, _ as FormContributionRegistries, ah as LocaleRegistry, an as NamedComponentRegistry, ao as NamedContribution, aA as PaymentIntent, aE as PdfElementInspectorProps, aF as PdfElementMetadata, aG as PdfElementRenderModel, aJ as PdfLayoutEditorDef, aK as PdfLayoutEditorForm, aL as PdfLayoutEditorProps, aM as PdfLayoutElementEditor, aP as PdfOverlayAcroBinding, aQ as PdfOverlayAcroFormEditorProps, aR as PdfOverlayBinding, aT as PdfOverlayCanvasProps, aU as PdfOverlayCharacterBoxes, aW as PdfOverlayDraft, a$ as PdfOverlayPlacementFrame, b0 as PdfOverlayPlacementInspectorProps, b1 as PdfOverlayPlacementStyle, b3 as PdfOverlayRect, b5 as PdfOverlayTemplateDeserializer, b6 as PdfOverlayTemplateSerializer, bd as PhoneMetaDef, bq as PluginSetup, bt as PrintContext, bu as PrintModel, bw as RemoteValidatorContext, bx as RemoteValidatorDef, bB as RuntimeContext, b$ as UploadApi, c0 as ValidateContext, c1 as ValidatorDef, V as VldSchema, cb as defineBlock, cc as defineBuilder, cd as defineDataSource, ce as defineFieldType, cf as defineFunction, cg as definePrint, ch as defineRemoteValidator, ci as defineRuntime, ck as defineValidator, cl as overlayCharacterPitch, cm as printableFieldNodes } from './client-BPUcKQbb.js';
import '@oxog/vld';
```

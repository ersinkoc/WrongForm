# Plugin SDK public API

Bu dosya `pnpm sdk:api` ile üretilir.

## `@wrongform/plugin-sdk`

```ts
import { H as HookName, V as VldSchema } from './client-DIzf55X6.js';
export { A as AddressChoices, a as AddressFormatDef, b as AdminPageDef, c as AiChatRequest, d as AiChunk, e as AiContentPart, f as AiFacade, g as AiMessage, h as AiModelInfo, i as AiProviderDef, j as AiToolCall, k as AiToolContext, l as AiToolDef, m as AiToolSpec, n as AssigneeSpec, o as AuthProviderDef, p as AuthRouteRegistrar, B as BlockDef, q as BuilderContext, r as BuilderLintDef, s as BuilderPanelDef, C as ClamAvScan, t as ClientComponent, D as DashboardWidgetDef, u as DataSourceContext, v as DataSourceDef, w as DisplayRendererProps, x as DocumentsFacade, E as EnqueueJobOptions, y as EventData, z as EventEnvelope, F as EventHandler, G as EventHandlerContext, I as EventSubject, J as ExportColumn, K as ExportDeflate, L as ExportFile, M as ExportFormatDef, N as ExportRow, O as ExportTable, P as ExportWriteInput, Q as FieldCheckIssue, R as FieldPrintContext, S as FieldRendererProps, T as FieldTypeDef, U as FieldValidateContext, W as FileInfo, X as FileOwner, Y as FilesFacade, Z as FormContributionRegistries, _ as FormSummary, $ as FormTemplateDef, a0 as FormsFacade, a1 as HookActor, a2 as HookContext, a3 as HookHandler, a4 as HookInput, a5 as HookInvocation, a6 as HookIssue, a7 as HookMap, a8 as HookOptions, a9 as HookOutput, aa as HttpMethod, ab as InboxActionDef, ac as JobContext, ad as JobDefinitionOptions, ae as JobHandler, af as KmsProviderDef, ag as LocaleRegistry, ah as MagicLinkIdentity, ai as MagicLinkOrigin, aj as MagicLinkProvider, ak as MagicLinkSession, al as Margins, am as NamedComponentRegistry, an as NamedContribution, ao as NotifyChannelDef, ap as NotifyContext, aq as NotifyFacade, ar as NotifyMessage, as as NotifyResult, at as PageOptions, au as PaperOrientation, av as PaperSize, aw as PasswordCredentials, ax as PasswordVerifier, ay as PaymentIntent, az as PaymentIntentInput, aA as PaymentProviderDef, aB as PdfElementDef, aC as PdfElementInspectorProps, aD as PdfElementMetadata, aE as PdfElementRenderModel, aF as PdfLayoutAssets, aG as PdfLayoutDef, aH as PdfLayoutEditorDef, aI as PdfLayoutEditorForm, aJ as PdfLayoutEditorProps, aK as PdfLayoutElementEditor, aL as PdfLayoutImage, aM as PdfLayoutRenderSource, aN as PdfOverlayAcroBinding, aO as PdfOverlayAcroFormEditorProps, aP as PdfOverlayBinding, aQ as PdfOverlayCandidate, aR as PdfOverlayCanvasProps, aS as PdfOverlayCharacterBoxes, aT as PdfOverlayDef, aU as PdfOverlayDraft, aV as PdfOverlayField, aW as PdfOverlayFontFamily, aX as PdfOverlayImage, aY as PdfOverlayInfo, aZ as PdfOverlayPlacementFrame, a_ as PdfOverlayPlacementInspectorProps, a$ as PdfOverlayPlacementStyle, b0 as PdfOverlayPlan, b1 as PdfOverlayRect, b2 as PdfOverlayRenderSource, b3 as PdfOverlayTemplateDeserializer, b4 as PdfOverlayTemplateSerializer, b5 as PdfRasterOptions, b6 as PdfRasterPage, b7 as PdfRect, b8 as PdfRenderInput, b9 as PdfRendererDef, ba as PdfRendererTransport, bb as PhoneMetaDef, bc as PluginAuditContext, bd as PluginConfigContext, be as PluginDbContext, bf as PluginEventContext, bg as PluginHttpContext, bh as PluginJobContext, bi as PluginKvContext, bj as PluginLogger, bk as PluginNetContext, bl as PluginRouteContext, bm as PluginRouteOptions, bn as PluginSecretContext, bo as PluginSetup, bp as PluginWebhookSender, bq as PluginWebhookTransport, br as PrintContext, bs as PrintModel, bt as PublishedFormVersion, bu as RemoteValidatorContext, bv as RemoteValidatorDef, bw as ResultPage, bx as RouteHandler, by as RunOutcome, bz as RuntimeContext, bA as ScannerDef, bB as ServerContext, bC as SigningProviderDef, bD as SqlRow, bE as SqlTag, bF as SqlValue, bG as StepContext, bH as StepId, bI as StepResult, bJ as StorageAdapterDef, bK as StorageDriver, bL as SubmissionCondition, bM as SubmissionDetail, bN as SubmissionListItem, bO as SubmissionPatch, bP as SubmissionQuery, bQ as SubmissionQueryField, bR as SubmissionSummary, bS as SubmissionsFacade, bT as TaskRecord, bU as TaskSpec, bV as TotpConfirmation, bW as TotpEnrollment, bX as TotpProvider, bY as TotpSessionProof, bZ as UploadApi, b_ as ValidateContext, b$ as ValidatorDef, c0 as WebhookPost, c1 as WebhookPostResult, c2 as WebhookSend, c3 as WidgetQueryContext, c4 as WorkflowDefinition, c5 as WorkflowStep, c6 as WorkflowStepDef, c7 as WorkflowTransition, c8 as WorkflowTriggerDef, c9 as defineBlock, ca as defineBuilder, cb as defineDataSource, cc as defineFieldType, cd as defineFunction, ce as definePrint, cf as defineRemoteValidator, cg as defineRuntime, ch as defineServer, ci as defineValidator, cj as overlayCharacterPitch, ck as printableFieldNodes } from './client-DIzf55X6.js';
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
export { A as AddressChoices, a as AddressFormatDef, B as BlockDef, q as BuilderContext, r as BuilderLintDef, s as BuilderPanelDef, t as ClientComponent, u as DataSourceContext, v as DataSourceDef, w as DisplayRendererProps, Q as FieldCheckIssue, R as FieldPrintContext, S as FieldRendererProps, T as FieldTypeDef, U as FieldValidateContext, Z as FormContributionRegistries, ag as LocaleRegistry, am as NamedComponentRegistry, an as NamedContribution, ay as PaymentIntent, aC as PdfElementInspectorProps, aD as PdfElementMetadata, aE as PdfElementRenderModel, aH as PdfLayoutEditorDef, aI as PdfLayoutEditorForm, aJ as PdfLayoutEditorProps, aK as PdfLayoutElementEditor, aN as PdfOverlayAcroBinding, aO as PdfOverlayAcroFormEditorProps, aP as PdfOverlayBinding, aR as PdfOverlayCanvasProps, aS as PdfOverlayCharacterBoxes, aU as PdfOverlayDraft, aZ as PdfOverlayPlacementFrame, a_ as PdfOverlayPlacementInspectorProps, a$ as PdfOverlayPlacementStyle, b1 as PdfOverlayRect, b3 as PdfOverlayTemplateDeserializer, b4 as PdfOverlayTemplateSerializer, bb as PhoneMetaDef, bo as PluginSetup, br as PrintContext, bs as PrintModel, bu as RemoteValidatorContext, bv as RemoteValidatorDef, bz as RuntimeContext, bZ as UploadApi, b_ as ValidateContext, b$ as ValidatorDef, V as VldSchema, c9 as defineBlock, ca as defineBuilder, cb as defineDataSource, cc as defineFieldType, cd as defineFunction, ce as definePrint, cf as defineRemoteValidator, cg as defineRuntime, ci as defineValidator, cj as overlayCharacterPitch, ck as printableFieldNodes } from './client-DIzf55X6.js';
import '@oxog/vld';
```

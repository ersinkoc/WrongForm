# Plugin SDK public API

Bu dosya `pnpm sdk:api` ile üretilir.

## `@wrongform/plugin-sdk`

```ts
import { H as HookName, V as VldSchema } from './client-CqJO7H8t.js';
export { A as AddressChoices, a as AddressFormatDef, b as AdminPageDef, c as AiChatRequest, d as AiChunk, e as AiContentPart, f as AiFacade, g as AiMessage, h as AiModelInfo, i as AiProviderDef, j as AiProviderHttpError, k as AiResponseData, l as AiToolCall, m as AiToolContext, n as AiToolDef, o as AiToolSpec, p as AssigneeSpec, q as AuthProviderDef, r as AuthRouteRegistrar, B as BlockDef, s as BuilderContext, t as BuilderLintDef, u as BuilderPanelDef, C as ClamAvScan, v as ClientComponent, D as DashboardWidgetDef, w as DataSourceContext, x as DataSourceDef, y as DisplayRendererProps, z as DocumentsFacade, E as EnqueueJobOptions, F as EventData, G as EventEnvelope, I as EventHandler, J as EventHandlerContext, K as EventSubject, L as ExportColumn, M as ExportDeflate, N as ExportFile, O as ExportFormatDef, P as ExportRow, Q as ExportTable, R as ExportWriteInput, S as FieldCheckIssue, T as FieldPrintContext, U as FieldRendererProps, W as FieldTypeDef, X as FieldValidateContext, Y as FileInfo, Z as FileOwner, _ as FilesFacade, $ as FormContributionRegistries, a0 as FormSummary, a1 as FormTemplateDef, a2 as FormsFacade, a3 as HookActor, a4 as HookContext, a5 as HookHandler, a6 as HookInput, a7 as HookInvocation, a8 as HookIssue, a9 as HookMap, aa as HookOptions, ab as HookOutput, ac as HttpMethod, ad as InboxActionDef, ae as JobContext, af as JobDefinitionOptions, ag as JobHandler, ah as KmsProviderDef, ai as LocaleRegistry, aj as MagicLinkIdentity, ak as MagicLinkOrigin, al as MagicLinkProvider, am as MagicLinkSession, an as Margins, ao as NamedComponentRegistry, ap as NamedContribution, aq as NotifyChannelDef, ar as NotifyContext, as as NotifyFacade, at as NotifyMessage, au as NotifyResult, av as OllamaTransport, aw as PageOptions, ax as PaperOrientation, ay as PaperSize, az as PasswordCredentials, aA as PasswordVerifier, aB as PaymentIntent, aC as PaymentIntentInput, aD as PaymentProviderDef, aE as PdfElementDef, aF as PdfElementInspectorProps, aG as PdfElementMetadata, aH as PdfElementRenderModel, aI as PdfLayoutAssets, aJ as PdfLayoutDef, aK as PdfLayoutEditorDef, aL as PdfLayoutEditorForm, aM as PdfLayoutEditorProps, aN as PdfLayoutElementEditor, aO as PdfLayoutImage, aP as PdfLayoutRenderSource, aQ as PdfOverlayAcroBinding, aR as PdfOverlayAcroFormEditorProps, aS as PdfOverlayBinding, aT as PdfOverlayCandidate, aU as PdfOverlayCanvasProps, aV as PdfOverlayCharacterBoxes, aW as PdfOverlayDef, aX as PdfOverlayDraft, aY as PdfOverlayField, aZ as PdfOverlayFontFamily, a_ as PdfOverlayImage, a$ as PdfOverlayInfo, b0 as PdfOverlayPlacementFrame, b1 as PdfOverlayPlacementInspectorProps, b2 as PdfOverlayPlacementStyle, b3 as PdfOverlayPlan, b4 as PdfOverlayRect, b5 as PdfOverlayRenderSource, b6 as PdfOverlayTemplateDeserializer, b7 as PdfOverlayTemplateSerializer, b8 as PdfRasterOptions, b9 as PdfRasterPage, ba as PdfRect, bb as PdfRenderInput, bc as PdfRendererDef, bd as PdfRendererTransport, be as PhoneMetaDef, bf as PluginAuditContext, bg as PluginConfigContext, bh as PluginDbContext, bi as PluginEventContext, bj as PluginHttpContext, bk as PluginJobContext, bl as PluginKvContext, bm as PluginLogger, bn as PluginNetContext, bo as PluginRouteContext, bp as PluginRouteOptions, bq as PluginSecretContext, br as PluginSetup, bs as PluginWebhookSender, bt as PluginWebhookTransport, bu as PrintContext, bv as PrintModel, bw as PublishedFormVersion, bx as RemoteValidatorContext, by as RemoteValidatorDef, bz as ResultPage, bA as RouteHandler, bB as RunOutcome, bC as RuntimeContext, bD as ScannerDef, bE as ServerContext, bF as SigningProviderDef, bG as SqlRow, bH as SqlTag, bI as SqlValue, bJ as StepContext, bK as StepId, bL as StepResult, bM as StorageAdapterDef, bN as StorageDriver, bO as SubmissionCondition, bP as SubmissionDetail, bQ as SubmissionListItem, bR as SubmissionPatch, bS as SubmissionQuery, bT as SubmissionQueryField, bU as SubmissionSummary, bV as SubmissionsFacade, bW as TaskRecord, bX as TaskSpec, bY as TotpConfirmation, bZ as TotpEnrollment, b_ as TotpProvider, b$ as TotpSessionProof, c0 as UploadApi, c1 as ValidateContext, c2 as ValidatorDef, c3 as WebhookPost, c4 as WebhookPostResult, c5 as WebhookSend, c6 as WidgetQueryContext, c7 as WorkflowDefinition, c8 as WorkflowStep, c9 as WorkflowStepDef, ca as WorkflowTransition, cb as WorkflowTriggerDef, cc as defineBlock, cd as defineBuilder, ce as defineDataSource, cf as defineFieldType, cg as defineFunction, ch as definePrint, ci as defineRemoteValidator, cj as defineRuntime, ck as defineServer, cl as defineValidator, cm as overlayCharacterPitch, cn as printableFieldNodes } from './client-CqJO7H8t.js';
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
export { A as AddressChoices, a as AddressFormatDef, B as BlockDef, s as BuilderContext, t as BuilderLintDef, u as BuilderPanelDef, v as ClientComponent, w as DataSourceContext, x as DataSourceDef, y as DisplayRendererProps, S as FieldCheckIssue, T as FieldPrintContext, U as FieldRendererProps, W as FieldTypeDef, X as FieldValidateContext, $ as FormContributionRegistries, ai as LocaleRegistry, ao as NamedComponentRegistry, ap as NamedContribution, aB as PaymentIntent, aF as PdfElementInspectorProps, aG as PdfElementMetadata, aH as PdfElementRenderModel, aK as PdfLayoutEditorDef, aL as PdfLayoutEditorForm, aM as PdfLayoutEditorProps, aN as PdfLayoutElementEditor, aQ as PdfOverlayAcroBinding, aR as PdfOverlayAcroFormEditorProps, aS as PdfOverlayBinding, aU as PdfOverlayCanvasProps, aV as PdfOverlayCharacterBoxes, aX as PdfOverlayDraft, b0 as PdfOverlayPlacementFrame, b1 as PdfOverlayPlacementInspectorProps, b2 as PdfOverlayPlacementStyle, b4 as PdfOverlayRect, b6 as PdfOverlayTemplateDeserializer, b7 as PdfOverlayTemplateSerializer, be as PhoneMetaDef, br as PluginSetup, bu as PrintContext, bv as PrintModel, bx as RemoteValidatorContext, by as RemoteValidatorDef, bC as RuntimeContext, c0 as UploadApi, c1 as ValidateContext, c2 as ValidatorDef, V as VldSchema, cc as defineBlock, cd as defineBuilder, ce as defineDataSource, cf as defineFieldType, cg as defineFunction, ch as definePrint, ci as defineRemoteValidator, cj as defineRuntime, cl as defineValidator, cm as overlayCharacterPitch, cn as printableFieldNodes } from './client-CqJO7H8t.js';
import '@oxog/vld';
```

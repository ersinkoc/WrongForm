# Plugin SDK public API

Bu dosya `pnpm sdk:api` ile üretilir.

## `@wrongform/plugin-sdk`

```ts
import { H as HookName, V as VldSchema } from './client-CmrT1--N.js';
export { A as AddressChoices, a as AddressFormatDef, b as AdminPageDef, c as AiChatRequest, d as AiChunk, e as AiContentPart, f as AiFacade, g as AiMessage, h as AiModelInfo, i as AiProviderDef, j as AiProviderHttpError, k as AiResponseData, l as AiToolCall, m as AiToolContext, n as AiToolDef, o as AiToolSpec, p as AssigneeSpec, q as AuthProviderDef, r as AuthRouteRegistrar, B as BlockDef, s as BuilderContext, t as BuilderLintContext, u as BuilderLintDef, v as BuilderPanelDef, C as ClamAvScan, w as ClientComponent, D as DashboardWidgetDef, x as DataSourceContext, y as DataSourceDef, z as DisplayRendererProps, E as DocumentsFacade, F as EnqueueJobOptions, G as EventData, I as EventEnvelope, J as EventHandler, K as EventHandlerContext, L as EventSubject, M as ExportColumn, N as ExportDeflate, O as ExportFile, P as ExportFormatDef, Q as ExportRow, R as ExportTable, S as ExportWriteInput, T as FieldCheckIssue, U as FieldPrintContext, W as FieldRendererProps, X as FieldTypeDef, Y as FieldValidateContext, Z as FileInfo, _ as FileOwner, $ as FilesFacade, a0 as FormContributionRegistries, a1 as FormSummary, a2 as FormTemplateDef, a3 as FormsFacade, a4 as HookActor, a5 as HookContext, a6 as HookHandler, a7 as HookInput, a8 as HookInvocation, a9 as HookIssue, aa as HookMap, ab as HookOptions, ac as HookOutput, ad as HttpMethod, ae as InboxActionDef, af as JobContext, ag as JobDefinitionOptions, ah as JobHandler, ai as KmsProviderDef, aj as LocaleRegistry, ak as MagicLinkIdentity, al as MagicLinkOrigin, am as MagicLinkProvider, an as MagicLinkSession, ao as Margins, ap as NamedComponentRegistry, aq as NamedContribution, ar as NotifyChannelDef, as as NotifyContext, at as NotifyFacade, au as NotifyMessage, av as NotifyResult, aw as OllamaTransport, ax as PageOptions, ay as PaperOrientation, az as PaperSize, aA as PasswordCredentials, aB as PasswordVerifier, aC as PaymentIntent, aD as PaymentIntentInput, aE as PaymentProviderDef, aF as PdfElementDef, aG as PdfElementInspectorProps, aH as PdfElementMetadata, aI as PdfElementRenderModel, aJ as PdfLayoutAssets, aK as PdfLayoutDef, aL as PdfLayoutEditorDef, aM as PdfLayoutEditorForm, aN as PdfLayoutEditorProps, aO as PdfLayoutElementEditor, aP as PdfLayoutImage, aQ as PdfLayoutRenderSource, aR as PdfOverlayAcroBinding, aS as PdfOverlayAcroFormEditorProps, aT as PdfOverlayBinding, aU as PdfOverlayCandidate, aV as PdfOverlayCanvasProps, aW as PdfOverlayCharacterBoxes, aX as PdfOverlayDef, aY as PdfOverlayDraft, aZ as PdfOverlayField, a_ as PdfOverlayFontFamily, a$ as PdfOverlayImage, b0 as PdfOverlayInfo, b1 as PdfOverlayPlacementFrame, b2 as PdfOverlayPlacementInspectorProps, b3 as PdfOverlayPlacementStyle, b4 as PdfOverlayPlan, b5 as PdfOverlayRect, b6 as PdfOverlayRenderSource, b7 as PdfOverlayTemplateDeserializer, b8 as PdfOverlayTemplateSerializer, b9 as PdfRasterOptions, ba as PdfRasterPage, bb as PdfRect, bc as PdfRenderInput, bd as PdfRendererDef, be as PdfRendererTransport, bf as PhoneMetaDef, bg as PluginAuditContext, bh as PluginConfigContext, bi as PluginDbContext, bj as PluginEventContext, bk as PluginHttpContext, bl as PluginJobContext, bm as PluginKvContext, bn as PluginLogger, bo as PluginNetContext, bp as PluginRouteContext, bq as PluginRouteOptions, br as PluginSecretContext, bs as PluginSetup, bt as PluginWebhookSender, bu as PluginWebhookTransport, bv as PrintContext, bw as PrintModel, bx as PublishedFormVersion, by as RemoteValidatorContext, bz as RemoteValidatorDef, bA as ResultPage, bB as RouteHandler, bC as RunOutcome, bD as RuntimeContext, bE as ScannerDef, bF as ServerContext, bG as SigningProviderDef, bH as SqlRow, bI as SqlTag, bJ as SqlValue, bK as StepContext, bL as StepId, bM as StepResult, bN as StorageAdapterDef, bO as StorageDriver, bP as SubmissionCondition, bQ as SubmissionDetail, bR as SubmissionListItem, bS as SubmissionPatch, bT as SubmissionQuery, bU as SubmissionQueryField, bV as SubmissionSummary, bW as SubmissionsFacade, bX as TaskRecord, bY as TaskSpec, bZ as TotpConfirmation, b_ as TotpEnrollment, b$ as TotpProvider, c0 as TotpSessionProof, c1 as UploadApi, c2 as ValidateContext, c3 as ValidatorDef, c4 as WebhookPost, c5 as WebhookPostResult, c6 as WebhookSend, c7 as WidgetQueryContext, c8 as WorkflowActions, c9 as WorkflowDefinition, ca as WorkflowInspectorOption, cb as WorkflowInspectorProps, cc as WorkflowOutcomeContext, cd as WorkflowRecipient, ce as WorkflowStep, cf as WorkflowStepDef, cg as WorkflowTransition, ch as WorkflowTriggerDef, ci as defineBlock, cj as defineBuilder, ck as defineDataSource, cl as defineFieldType, cm as defineFunction, cn as definePrint, co as defineRemoteValidator, cp as defineRuntime, cq as defineServer, cr as defineValidator, cs as overlayCharacterPitch, ct as printableFieldNodes } from './client-CmrT1--N.js';
import { Text } from '@wrongform/schema';
export { Address, AiFeature, BlockFragment, DisplayPrintBlock, FieldNode, FieldPrintChecklist, FieldPrintTable, FieldPrintValue, FileRef, FormSchema, FormValues, LocaleFieldData, Money, Option, RegisteredAddressMetadata, RegisteredPhoneMetadata, SlaSpec, Text, Value, addressMetadata, addressSchema, calendarDateFormatter, choiceSourceSchema, currencyFractionDigits, dataKeySchema, durationMilliseconds, exprSchema, fileRefSchema, formattingLocale, localeFieldData, maxEmailPdfBytes, moneySchema, optionSchema, parseInterpolation, phoneMetadata, printSettingsSchema, repeatPropsSchema, resolveText, sectionPropsSchema, textSchema, valueSchema, workflowAssigneeSchema, dataKeySchema as workflowDataKeySchema, workflowDurationSchema, formValuesSchema as workflowFormValuesSchema, workflowSlaSchema, workflowStepIdSchema, textSchema as workflowTextSchema } from '@wrongform/schema';
export { ContributionIssue, EvaluationBudget, EvaluationScope, ExprCallContext, ExprFunctionDef, ExprFunctionSignature, ExprRecord, ExprType, ExprValue, Expression, FieldData, FieldValidationContext, NodeState, evaluateExpression, expressionChildren, matchSafePattern, parseExpression, standardFunctions } from '@wrongform/engine';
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
export { ContributionIssue, EvaluationBudget, EvaluationScope, ExprCallContext, ExprFunctionDef, ExprFunctionSignature, ExprRecord, ExprType, ExprValue, Expression, FieldData, FieldValidationContext, NodeState, evaluateExpression, expressionChildren, matchSafePattern, parseExpression, standardFunctions } from '@wrongform/engine';
export { Address, BlockFragment, DisplayPrintBlock, FieldNode, FieldPrintChecklist, FieldPrintTable, FieldPrintValue, FileRef, FormSchema, FormValues, LocaleFieldData, Money, Option, RegisteredAddressMetadata, RegisteredPhoneMetadata, Text, Value, addressMetadata, addressSchema, calendarDateFormatter, choiceSourceSchema, currencyFractionDigits, dataKeySchema, exprSchema, fileRefSchema, formattingLocale, localeFieldData, moneySchema, optionSchema, parseInterpolation, phoneMetadata, printSettingsSchema, repeatPropsSchema, resolveText, sectionPropsSchema, textSchema, valueSchema } from '@wrongform/schema';
export { A as AddressChoices, a as AddressFormatDef, B as BlockDef, s as BuilderContext, t as BuilderLintContext, u as BuilderLintDef, v as BuilderPanelDef, w as ClientComponent, x as DataSourceContext, y as DataSourceDef, z as DisplayRendererProps, T as FieldCheckIssue, U as FieldPrintContext, W as FieldRendererProps, X as FieldTypeDef, Y as FieldValidateContext, a0 as FormContributionRegistries, aj as LocaleRegistry, ap as NamedComponentRegistry, aq as NamedContribution, aC as PaymentIntent, aG as PdfElementInspectorProps, aH as PdfElementMetadata, aI as PdfElementRenderModel, aL as PdfLayoutEditorDef, aM as PdfLayoutEditorForm, aN as PdfLayoutEditorProps, aO as PdfLayoutElementEditor, aR as PdfOverlayAcroBinding, aS as PdfOverlayAcroFormEditorProps, aT as PdfOverlayBinding, aV as PdfOverlayCanvasProps, aW as PdfOverlayCharacterBoxes, aY as PdfOverlayDraft, b1 as PdfOverlayPlacementFrame, b2 as PdfOverlayPlacementInspectorProps, b3 as PdfOverlayPlacementStyle, b5 as PdfOverlayRect, b7 as PdfOverlayTemplateDeserializer, b8 as PdfOverlayTemplateSerializer, bf as PhoneMetaDef, bs as PluginSetup, bv as PrintContext, bw as PrintModel, by as RemoteValidatorContext, bz as RemoteValidatorDef, bD as RuntimeContext, c1 as UploadApi, c2 as ValidateContext, c3 as ValidatorDef, V as VldSchema, ca as WorkflowInspectorOption, cb as WorkflowInspectorProps, ci as defineBlock, cj as defineBuilder, ck as defineDataSource, cl as defineFieldType, cm as defineFunction, cn as definePrint, co as defineRemoteValidator, cp as defineRuntime, cr as defineValidator, cs as overlayCharacterPitch, ct as printableFieldNodes } from './client-CmrT1--N.js';
import '@oxog/vld';
```

# Plugin SDK public API

Bu dosya `pnpm sdk:api` ile üretilir.

## `@wrongform/plugin-sdk`

```ts
import { H as HookName, V as VldSchema } from './client-CURBDZnV.js';
export { A as AddressChoices, a as AddressFormatDef, b as AdminPageDef, c as AiChatRequest, d as AiChunk, e as AiContentPart, f as AiFacade, g as AiMessage, h as AiModelInfo, i as AiProviderDef, j as AiProviderHttpError, k as AiResponseData, l as AiToolCall, m as AiToolContext, n as AiToolDef, o as AiToolSpec, p as AssigneeSpec, q as AuthProviderDef, r as AuthRouteRegistrar, B as BlockDef, s as BuilderContext, t as BuilderLintContext, u as BuilderLintDef, v as BuilderPanelDef, C as ClamAvScan, w as ClientComponent, D as DashboardWidgetDef, x as DataSourceContext, y as DataSourceDef, z as DisplayRendererProps, E as DocumentsFacade, F as EnqueueJobOptions, G as EventData, I as EventEnvelope, J as EventHandler, K as EventHandlerContext, L as EventSubject, M as ExportColumn, N as ExportDeflate, O as ExportFile, P as ExportFormatDef, Q as ExportRow, R as ExportTable, S as ExportWriteInput, T as FieldCheckIssue, U as FieldPrintContext, W as FieldRendererProps, X as FieldTypeDef, Y as FieldValidateContext, Z as FileInfo, _ as FileOwner, $ as FilesFacade, a0 as FormContributionRegistries, a1 as FormSummary, a2 as FormTemplateDef, a3 as FormsFacade, a4 as HookActor, a5 as HookContext, a6 as HookHandler, a7 as HookInput, a8 as HookInvocation, a9 as HookIssue, aa as HookMap, ab as HookOptions, ac as HookOutput, ad as HttpMethod, ae as InboxActionDef, af as JobContext, ag as JobDefinitionOptions, ah as JobHandler, ai as KmsProviderDef, aj as LocaleRegistry, ak as MagicLinkIdentity, al as MagicLinkOrigin, am as MagicLinkProvider, an as MagicLinkSession, ao as Margins, ap as NamedComponentRegistry, aq as NamedContribution, ar as NotifyChannelDef, as as NotifyContext, at as NotifyFacade, au as NotifyMessage, av as NotifyResult, aw as OllamaTransport, ax as PageOptions, ay as PaperOrientation, az as PaperSize, aA as PasskeyCredential, aB as PasskeyProvider, aC as PasskeyRegistration, aD as PasskeyScope, aE as PasskeyVerification, aF as PasswordCredentials, aG as PasswordVerifier, aH as PaymentIntent, aI as PaymentIntentInput, aJ as PaymentProviderDef, aK as PdfElementDef, aL as PdfElementInspectorProps, aM as PdfElementMetadata, aN as PdfElementRenderModel, aO as PdfLayoutAssets, aP as PdfLayoutDef, aQ as PdfLayoutEditorDef, aR as PdfLayoutEditorForm, aS as PdfLayoutEditorProps, aT as PdfLayoutElementEditor, aU as PdfLayoutImage, aV as PdfLayoutRenderSource, aW as PdfOverlayAcroBinding, aX as PdfOverlayAcroFormEditorProps, aY as PdfOverlayBinding, aZ as PdfOverlayCandidate, a_ as PdfOverlayCanvasProps, a$ as PdfOverlayCharacterBoxes, b0 as PdfOverlayDef, b1 as PdfOverlayDraft, b2 as PdfOverlayField, b3 as PdfOverlayFontFamily, b4 as PdfOverlayImage, b5 as PdfOverlayInfo, b6 as PdfOverlayPlacementFrame, b7 as PdfOverlayPlacementInspectorProps, b8 as PdfOverlayPlacementStyle, b9 as PdfOverlayPlan, ba as PdfOverlayRect, bb as PdfOverlayRenderSource, bc as PdfOverlayTemplateDeserializer, bd as PdfOverlayTemplateSerializer, be as PdfRasterOptions, bf as PdfRasterPage, bg as PdfRect, bh as PdfRenderInput, bi as PdfRendererDef, bj as PdfRendererTransport, bk as PhoneMetaDef, bl as PluginAuditContext, bm as PluginConfigContext, bn as PluginDbContext, bo as PluginEventContext, bp as PluginHttpContext, bq as PluginJobContext, br as PluginKvContext, bs as PluginLogger, bt as PluginNetContext, bu as PluginRouteContext, bv as PluginRouteOptions, bw as PluginSecretContext, bx as PluginSetup, by as PluginWebhookSender, bz as PluginWebhookTransport, bA as PrintContext, bB as PrintModel, bC as PublishedFormVersion, bD as RemoteValidatorContext, bE as RemoteValidatorDef, bF as ResultPage, bG as RouteHandler, bH as RunOutcome, bI as RuntimeContext, bJ as ScannerDef, bK as ServerContext, bL as SigningProviderDef, bM as SqlRow, bN as SqlTag, bO as SqlValue, bP as StepContext, bQ as StepId, bR as StepResult, bS as StorageAdapterDef, bT as StorageDriver, bU as SubmissionCondition, bV as SubmissionDetail, bW as SubmissionListItem, bX as SubmissionPatch, bY as SubmissionQuery, bZ as SubmissionQueryField, b_ as SubmissionSummary, b$ as SubmissionsFacade, c0 as TaskRecord, c1 as TaskSpec, c2 as TotpConfirmation, c3 as TotpEnrollment, c4 as TotpProvider, c5 as TotpSessionProof, c6 as UploadApi, c7 as ValidateContext, c8 as ValidatorDef, c9 as WebhookPost, ca as WebhookPostResult, cb as WebhookSend, cc as WidgetQueryContext, cd as WorkflowActions, ce as WorkflowDefinition, cf as WorkflowInspectorOption, cg as WorkflowInspectorProps, ch as WorkflowOutcomeContext, ci as WorkflowRecipient, cj as WorkflowStep, ck as WorkflowStepDef, cl as WorkflowTransition, cm as WorkflowTriggerDef, cn as defineBlock, co as defineBuilder, cp as defineDataSource, cq as defineFieldType, cr as defineFunction, cs as definePrint, ct as defineRemoteValidator, cu as defineRuntime, cv as defineServer, cw as defineValidator, cx as overlayCharacterPitch, cy as printableFieldNodes } from './client-CURBDZnV.js';
import { Text } from '@wrongform/schema';
export { Address, AiFeature, BlockFragment, DisplayPrintBlock, FieldNode, FieldPrintChecklist, FieldPrintTable, FieldPrintValue, FileRef, FormSchema, FormValues, LocaleFieldData, Money, Option, RegisteredAddressMetadata, RegisteredPhoneMetadata, SlaSpec, Text, Value, addressMetadata, addressSchema, calendarDateFormatter, choiceSourceSchema, currencyFractionDigits, dataKeySchema, durationMilliseconds, exprSchema, fileRefSchema, formattingLocale, localeFieldData, maxEmailPdfBytes, moneySchema, optionSchema, parseInterpolation, phoneMetadata, printSettingsSchema, repeatPropsSchema, resolveText, sectionPropsSchema, textSchema, valueSchema, workflowActionSummaryKeysSchema, workflowAssigneeSchema, dataKeySchema as workflowDataKeySchema, workflowDurationSchema, formValuesSchema as workflowFormValuesSchema, workflowSlaSchema, workflowStepIdSchema, textSchema as workflowTextSchema } from '@wrongform/schema';
export { ContributionIssue, EvaluationBudget, EvaluationScope, ExprCallContext, ExprFunctionDef, ExprFunctionSignature, ExprRecord, ExprType, ExprValue, Expression, FieldData, FieldValidationContext, NodeState, evaluateExpression, expressionChildren, matchSafePattern, parseExpression, standardFunctions } from '@wrongform/engine';
import '@oxog/vld';

type PluginTrust = 'core' | 'platform';
type PluginEntry = 'server' | 'runtime' | 'builder' | 'print';
type PluginConfigScope = 'platform' | 'tenant' | 'both';
type PluginContribution = 'fields' | 'validators' | 'functions' | 'dataSources' | 'remoteValidators' | 'blocks' | 'templates' | 'storage' | 'antivirus' | 'pdfRenderers' | 'pdfLayouts' | 'pdfOverlays' | 'pdfElements' | 'exports' | 'notifyChannels' | 'aiProviders' | 'aiTools' | 'authProviders' | 'kmsProviders' | 'workflowSteps' | 'workflowTriggers' | 'paymentProviders' | 'signingProviders' | 'locales' | 'adminPages' | 'inboxActions' | 'dashboardWidgets' | 'builderPanels' | 'builderLints' | 'httpRoutes' | 'jobs';
type PluginPermission = `hooks:${HookName}` | `events:subscribe:${string}` | `network:${string}` | 'storage:own' | 'forms:read' | 'submissions:read' | 'submissions:write' | 'files:read' | 'files:write' | 'documents:generate' | 'notify:send' | 'ai:invoke' | 'http:routes' | 'jobs' | 'secrets' | 'tenants:iterate' | 'audit:capture' | 'webhooks:deliver' | 'identity:passwords' | 'identity:totp' | 'identity:magic-links' | 'identity:passkeys';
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
export { A as AddressChoices, a as AddressFormatDef, B as BlockDef, s as BuilderContext, t as BuilderLintContext, u as BuilderLintDef, v as BuilderPanelDef, w as ClientComponent, x as DataSourceContext, y as DataSourceDef, z as DisplayRendererProps, T as FieldCheckIssue, U as FieldPrintContext, W as FieldRendererProps, X as FieldTypeDef, Y as FieldValidateContext, a0 as FormContributionRegistries, aj as LocaleRegistry, ap as NamedComponentRegistry, aq as NamedContribution, aH as PaymentIntent, aL as PdfElementInspectorProps, aM as PdfElementMetadata, aN as PdfElementRenderModel, aQ as PdfLayoutEditorDef, aR as PdfLayoutEditorForm, aS as PdfLayoutEditorProps, aT as PdfLayoutElementEditor, aW as PdfOverlayAcroBinding, aX as PdfOverlayAcroFormEditorProps, aY as PdfOverlayBinding, a_ as PdfOverlayCanvasProps, a$ as PdfOverlayCharacterBoxes, b1 as PdfOverlayDraft, b6 as PdfOverlayPlacementFrame, b7 as PdfOverlayPlacementInspectorProps, b8 as PdfOverlayPlacementStyle, ba as PdfOverlayRect, bc as PdfOverlayTemplateDeserializer, bd as PdfOverlayTemplateSerializer, bk as PhoneMetaDef, bx as PluginSetup, bA as PrintContext, bB as PrintModel, bD as RemoteValidatorContext, bE as RemoteValidatorDef, bI as RuntimeContext, c6 as UploadApi, c7 as ValidateContext, c8 as ValidatorDef, V as VldSchema, cf as WorkflowInspectorOption, cg as WorkflowInspectorProps, cn as defineBlock, co as defineBuilder, cp as defineDataSource, cq as defineFieldType, cr as defineFunction, cs as definePrint, ct as defineRemoteValidator, cu as defineRuntime, cw as defineValidator, cx as overlayCharacterPitch, cy as printableFieldNodes } from './client-CURBDZnV.js';
import '@oxog/vld';
```

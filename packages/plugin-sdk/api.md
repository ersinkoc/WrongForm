# Plugin SDK public API

Bu dosya `pnpm sdk:api` ile üretilir.

## `@wrongform/plugin-sdk`

```ts
import { H as HookName, V as VldSchema } from './client-rxsWBdc5.js';
export { A as AddressChoices, a as AddressFormatDef, b as AdminPageDef, c as AiChatRequest, d as AiChunk, e as AiContentPart, f as AiFacade, g as AiMessage, h as AiModelInfo, i as AiProviderDef, j as AiProviderHttpError, k as AiResponseData, l as AiToolCall, m as AiToolContext, n as AiToolDef, o as AiToolSpec, p as AssigneeSpec, q as AuthProviderDef, r as AuthRouteRegistrar, B as BlockDef, s as BuilderContext, t as BuilderLintContext, u as BuilderLintDef, v as BuilderPanelDef, C as ClamAvScan, w as ClientComponent, D as DashboardWidgetDef, x as DataSourceContext, y as DataSourceDef, z as DisplayRendererProps, E as DocumentsFacade, F as EnqueueJobOptions, G as EventData, I as EventEnvelope, J as EventHandler, K as EventHandlerContext, L as EventSubject, M as ExportColumn, N as ExportDeflate, O as ExportFile, P as ExportFormatDef, Q as ExportRow, R as ExportTable, S as ExportWriteInput, T as FieldCheckIssue, U as FieldPrintContext, W as FieldRendererProps, X as FieldTypeDef, Y as FieldValidateContext, Z as FileInfo, _ as FileOwner, $ as FilesFacade, a0 as FormContributionRegistries, a1 as FormSummary, a2 as FormTemplateDef, a3 as FormsFacade, a4 as HookActor, a5 as HookContext, a6 as HookHandler, a7 as HookInput, a8 as HookInvocation, a9 as HookIssue, aa as HookMap, ab as HookOptions, ac as HookOutput, ad as HttpMethod, ae as InboxActionDef, af as JobContext, ag as JobDefinitionOptions, ah as JobHandler, ai as KmsProviderDef, aj as LocaleRegistry, ak as MagicLinkIdentity, al as MagicLinkOrigin, am as MagicLinkProvider, an as MagicLinkSession, ao as Margins, ap as NamedComponentRegistry, aq as NamedContribution, ar as NotifyChannelDef, as as NotifyContext, at as NotifyFacade, au as NotifyMessage, av as NotifyResult, aw as OidcClientConfiguration, ax as OidcProof, ay as OidcProvider, az as OidcTransport, aA as OllamaTransport, aB as PageOptions, aC as PaperOrientation, aD as PaperSize, aE as PasskeyCredential, aF as PasskeyProvider, aG as PasskeyRegistration, aH as PasskeyScope, aI as PasskeyVerification, aJ as PasswordCredentials, aK as PasswordVerifier, aL as PaymentIntent, aM as PaymentIntentInput, aN as PaymentProviderDef, aO as PdfElementDef, aP as PdfElementInspectorProps, aQ as PdfElementMetadata, aR as PdfElementRenderModel, aS as PdfLayoutAssets, aT as PdfLayoutDef, aU as PdfLayoutEditorDef, aV as PdfLayoutEditorForm, aW as PdfLayoutEditorProps, aX as PdfLayoutElementEditor, aY as PdfLayoutImage, aZ as PdfLayoutRenderSource, a_ as PdfOverlayAcroBinding, a$ as PdfOverlayAcroFormEditorProps, b0 as PdfOverlayBinding, b1 as PdfOverlayCandidate, b2 as PdfOverlayCanvasProps, b3 as PdfOverlayCharacterBoxes, b4 as PdfOverlayDef, b5 as PdfOverlayDraft, b6 as PdfOverlayField, b7 as PdfOverlayFontFamily, b8 as PdfOverlayImage, b9 as PdfOverlayInfo, ba as PdfOverlayPlacementFrame, bb as PdfOverlayPlacementInspectorProps, bc as PdfOverlayPlacementStyle, bd as PdfOverlayPlan, be as PdfOverlayRect, bf as PdfOverlayRenderSource, bg as PdfOverlayTemplateDeserializer, bh as PdfOverlayTemplateSerializer, bi as PdfRasterOptions, bj as PdfRasterPage, bk as PdfRect, bl as PdfRenderInput, bm as PdfRendererDef, bn as PdfRendererTransport, bo as PhoneMetaDef, bp as PluginAuditContext, bq as PluginConfigContext, br as PluginDbContext, bs as PluginEventContext, bt as PluginHttpContext, bu as PluginJobContext, bv as PluginKvContext, bw as PluginLogger, bx as PluginNetContext, by as PluginRouteContext, bz as PluginRouteOptions, bA as PluginSecretContext, bB as PluginSetup, bC as PluginWebhookSender, bD as PluginWebhookTransport, bE as PrintContext, bF as PrintModel, bG as PublishedFormVersion, bH as RemoteValidatorContext, bI as RemoteValidatorDef, bJ as ResultPage, bK as RouteHandler, bL as RunOutcome, bM as RuntimeContext, bN as SamlClientConfiguration, bO as SamlProvider, bP as SamlServiceProvider, bQ as ScannerDef, bR as ScimDiscovery, bS as ScimDiscoveryCollection, bT as ScimGroupChange, bU as ScimGroupInput, bV as ScimGroupProtocol, bW as ScimGroupRecord, bX as ScimInput, bY as ScimInputError, bZ as ScimPageQuery, b_ as ScimResource, b$ as ScimUserChange, c0 as ScimUserInput, c1 as ScimUserProtocol, c2 as ScimUserRecord, c3 as ServerContext, c4 as SigningProviderDef, c5 as SqlRow, c6 as SqlTag, c7 as SqlValue, c8 as StepContext, c9 as StepId, ca as StepResult, cb as StorageAdapterDef, cc as StorageDriver, cd as SubmissionCondition, ce as SubmissionDetail, cf as SubmissionListItem, cg as SubmissionPatch, ch as SubmissionQuery, ci as SubmissionQueryField, cj as SubmissionSummary, ck as SubmissionsFacade, cl as TaskRecord, cm as TaskSpec, cn as TotpConfirmation, co as TotpEnrollment, cp as TotpProvider, cq as TotpSessionProof, cr as UploadApi, cs as ValidateContext, ct as ValidatorDef, cu as VerifiedOidcIdentity, cv as VerifiedSamlIdentity, cw as WebhookPost, cx as WebhookPostResult, cy as WebhookSend, cz as WidgetQueryContext, cA as WorkflowActions, cB as WorkflowDefinition, cC as WorkflowInspectorOption, cD as WorkflowInspectorProps, cE as WorkflowOutcomeContext, cF as WorkflowRecipient, cG as WorkflowStep, cH as WorkflowStepDef, cI as WorkflowTransition, cJ as WorkflowTriggerDef, cK as defineBlock, cL as defineBuilder, cM as defineDataSource, cN as defineFieldType, cO as defineFunction, cP as definePrint, cQ as defineRemoteValidator, cR as defineRuntime, cS as defineServer, cT as defineValidator, cU as overlayCharacterPitch, cV as printableFieldNodes } from './client-rxsWBdc5.js';
import { Text } from '@wrongform/schema';
export { Address, AiFeature, BlockFragment, DisplayPrintBlock, FieldNode, FieldPrintChecklist, FieldPrintTable, FieldPrintValue, FileRef, FormSchema, FormValues, LocaleFieldData, Money, Option, RegisteredAddressMetadata, RegisteredPhoneMetadata, SlaSpec, Text, Value, addressMetadata, addressSchema, calendarDateFormatter, choiceSourceSchema, currencyFractionDigits, dataKeySchema, durationMilliseconds, exprSchema, fileRefSchema, formattingLocale, localeFieldData, maxEmailPdfBytes, moneySchema, optionSchema, parseInterpolation, phoneMetadata, printSettingsSchema, repeatPropsSchema, resolveText, sectionPropsSchema, textSchema, valueSchema, workflowActionSummaryKeysSchema, workflowAssigneeSchema, dataKeySchema as workflowDataKeySchema, workflowDurationSchema, formValuesSchema as workflowFormValuesSchema, workflowSlaSchema, workflowStepIdSchema, textSchema as workflowTextSchema } from '@wrongform/schema';
export { ContributionIssue, EvaluationBudget, EvaluationScope, ExprCallContext, ExprFunctionDef, ExprFunctionSignature, ExprRecord, ExprType, ExprValue, Expression, FieldData, FieldValidationContext, NodeState, evaluateExpression, expressionChildren, matchSafePattern, parseExpression, standardFunctions } from '@wrongform/engine';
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

export { HookName, VldSchema, definePlugin, readServerEvents, readStorageParts };
export type { FormProofChallenge, FormProofFactory, FormProofScope, FormProofSolution, FormSubmissionGuard, PluginConfigScope, PluginContribution, PluginEntry, PluginManifest, PluginPermission, PluginSecretDefinition, PluginTrust, ServerEvent };
```

## `@wrongform/plugin-sdk/client`

```ts
export { ContributionIssue, EvaluationBudget, EvaluationScope, ExprCallContext, ExprFunctionDef, ExprFunctionSignature, ExprRecord, ExprType, ExprValue, Expression, FieldData, FieldValidationContext, NodeState, evaluateExpression, expressionChildren, matchSafePattern, parseExpression, standardFunctions } from '@wrongform/engine';
export { Address, BlockFragment, DisplayPrintBlock, FieldNode, FieldPrintChecklist, FieldPrintTable, FieldPrintValue, FileRef, FormSchema, FormValues, LocaleFieldData, Money, Option, RegisteredAddressMetadata, RegisteredPhoneMetadata, Text, Value, addressMetadata, addressSchema, calendarDateFormatter, choiceSourceSchema, currencyFractionDigits, dataKeySchema, exprSchema, fileRefSchema, formattingLocale, localeFieldData, moneySchema, optionSchema, parseInterpolation, phoneMetadata, printSettingsSchema, repeatPropsSchema, resolveText, sectionPropsSchema, textSchema, valueSchema } from '@wrongform/schema';
export { A as AddressChoices, a as AddressFormatDef, B as BlockDef, s as BuilderContext, t as BuilderLintContext, u as BuilderLintDef, v as BuilderPanelDef, w as ClientComponent, x as DataSourceContext, y as DataSourceDef, z as DisplayRendererProps, T as FieldCheckIssue, U as FieldPrintContext, W as FieldRendererProps, X as FieldTypeDef, Y as FieldValidateContext, a0 as FormContributionRegistries, aj as LocaleRegistry, ap as NamedComponentRegistry, aq as NamedContribution, aL as PaymentIntent, aP as PdfElementInspectorProps, aQ as PdfElementMetadata, aR as PdfElementRenderModel, aU as PdfLayoutEditorDef, aV as PdfLayoutEditorForm, aW as PdfLayoutEditorProps, aX as PdfLayoutElementEditor, a_ as PdfOverlayAcroBinding, a$ as PdfOverlayAcroFormEditorProps, b0 as PdfOverlayBinding, b2 as PdfOverlayCanvasProps, b3 as PdfOverlayCharacterBoxes, b5 as PdfOverlayDraft, ba as PdfOverlayPlacementFrame, bb as PdfOverlayPlacementInspectorProps, bc as PdfOverlayPlacementStyle, be as PdfOverlayRect, bg as PdfOverlayTemplateDeserializer, bh as PdfOverlayTemplateSerializer, bo as PhoneMetaDef, bB as PluginSetup, bE as PrintContext, bF as PrintModel, bH as RemoteValidatorContext, bI as RemoteValidatorDef, bM as RuntimeContext, cr as UploadApi, cs as ValidateContext, ct as ValidatorDef, V as VldSchema, cC as WorkflowInspectorOption, cD as WorkflowInspectorProps, cK as defineBlock, cL as defineBuilder, cM as defineDataSource, cN as defineFieldType, cO as defineFunction, cP as definePrint, cQ as defineRemoteValidator, cR as defineRuntime, cT as defineValidator, cU as overlayCharacterPitch, cV as printableFieldNodes } from './client-rxsWBdc5.js';
import '@oxog/vld';
```

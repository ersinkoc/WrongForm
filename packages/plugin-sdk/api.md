# Plugin SDK public API

Bu dosya `pnpm sdk:api` ile üretilir.

## `@wrongform/plugin-sdk`

```ts
import { H as HookName, V as VldSchema } from './client-HISmnd85.js';
export { A as AddressChoices, a as AddressFormatDef, b as AdminPageDef, c as AiChatRequest, d as AiChunk, e as AiContentPart, f as AiFacade, g as AiFeature, h as AiMessage, i as AiModelInfo, j as AiProviderDef, k as AiToolCall, l as AiToolContext, m as AiToolDef, n as AiToolSpec, o as AssigneeSpec, p as AuthProviderDef, q as AuthRouteRegistrar, B as BlockDef, r as BuilderContext, s as BuilderLintDef, t as BuilderPanelDef, C as ClamAvScan, u as ClientComponent, D as DashboardWidgetDef, v as DataSourceContext, w as DataSourceDef, x as DisplayRendererProps, y as DocumentsFacade, E as EnqueueJobOptions, z as EventData, F as EventEnvelope, G as EventHandler, I as EventHandlerContext, J as EventSubject, K as ExportColumn, L as ExportDeflate, M as ExportFile, N as ExportFormatDef, O as ExportRow, P as ExportTable, Q as ExportWriteInput, R as FieldCheckIssue, S as FieldPrintContext, T as FieldRendererProps, U as FieldTypeDef, W as FieldValidateContext, X as FileInfo, Y as FileOwner, Z as FilesFacade, _ as FormContributionRegistries, $ as FormSummary, a0 as FormTemplateDef, a1 as FormsFacade, a2 as HookActor, a3 as HookContext, a4 as HookHandler, a5 as HookInput, a6 as HookInvocation, a7 as HookIssue, a8 as HookMap, a9 as HookOptions, aa as HookOutput, ab as HttpMethod, ac as InboxActionDef, ad as JobContext, ae as JobDefinitionOptions, af as JobHandler, ag as KmsProviderDef, ah as LocaleRegistry, ai as MagicLinkIdentity, aj as MagicLinkOrigin, ak as MagicLinkProvider, al as MagicLinkSession, am as Margins, an as NamedComponentRegistry, ao as NamedContribution, ap as NotifyChannelDef, aq as NotifyContext, ar as NotifyFacade, as as NotifyMessage, at as NotifyResult, au as PageOptions, av as PaperOrientation, aw as PaperSize, ax as PasswordCredentials, ay as PasswordVerifier, az as PaymentIntent, aA as PaymentIntentInput, aB as PaymentProviderDef, aC as PdfElementDef, aD as PdfElementMetadata, aE as PdfRasterOptions, aF as PdfRasterPage, aG as PdfRect, aH as PdfRenderInput, aI as PdfRendererDef, aJ as PdfRendererTransport, aK as PhoneMetaDef, aL as PluginAuditContext, aM as PluginConfigContext, aN as PluginDbContext, aO as PluginEventContext, aP as PluginHttpContext, aQ as PluginJobContext, aR as PluginKvContext, aS as PluginLogger, aT as PluginNetContext, aU as PluginRouteContext, aV as PluginRouteOptions, aW as PluginSecretContext, aX as PluginSetup, aY as PluginWebhookSender, aZ as PluginWebhookTransport, a_ as PrintContext, a$ as PrintModel, b0 as PublishedFormVersion, b1 as RemoteValidatorContext, b2 as RemoteValidatorDef, b3 as ResultPage, b4 as RouteHandler, b5 as RunOutcome, b6 as RuntimeContext, b7 as ScannerDef, b8 as ServerContext, b9 as SigningProviderDef, ba as SqlRow, bb as SqlTag, bc as SqlValue, bd as StepContext, be as StepId, bf as StepResult, bg as StorageAdapterDef, bh as StorageDriver, bi as SubmissionCondition, bj as SubmissionDetail, bk as SubmissionListItem, bl as SubmissionPatch, bm as SubmissionQuery, bn as SubmissionQueryField, bo as SubmissionSummary, bp as SubmissionsFacade, bq as TaskRecord, br as TaskSpec, bs as TotpConfirmation, bt as TotpEnrollment, bu as TotpProvider, bv as TotpSessionProof, bw as UploadApi, bx as ValidateContext, by as ValidatorDef, bz as WebhookPost, bA as WebhookPostResult, bB as WebhookSend, bC as WidgetQueryContext, bD as WorkflowDefinition, bE as WorkflowStep, bF as WorkflowStepDef, bG as WorkflowTransition, bH as WorkflowTriggerDef, bI as defineBlock, bJ as defineBuilder, bK as defineDataSource, bL as defineFieldType, bM as defineFunction, bN as definePrint, bO as defineRemoteValidator, bP as defineRuntime, bQ as defineServer, bR as defineValidator } from './client-HISmnd85.js';
import { Text } from '@wrongform/schema';
export { Address, BlockFragment, DisplayPrintBlock, FieldNode, FieldPrintChecklist, FieldPrintTable, FieldPrintValue, FileRef, FormSchema, FormValues, LocaleFieldData, Money, Option, RegisteredAddressMetadata, RegisteredPhoneMetadata, Text, Value, addressMetadata, addressSchema, calendarDateFormatter, choiceSourceSchema, currencyFractionDigits, dataKeySchema, exprSchema, fileRefSchema, formattingLocale, localeFieldData, moneySchema, optionSchema, parseInterpolation, phoneMetadata, printSettingsSchema, repeatPropsSchema, resolveText, sectionPropsSchema, textSchema, valueSchema } from '@wrongform/schema';
export { ContributionIssue, EvaluationBudget, EvaluationScope, ExprCallContext, ExprFunctionDef, ExprFunctionSignature, ExprRecord, ExprType, ExprValue, Expression, FieldData, FieldValidationContext, NodeState, evaluateExpression, matchSafePattern, parseExpression, standardFunctions } from '@wrongform/engine';
import '@oxog/vld';

type PluginTrust = 'core' | 'platform';
type PluginEntry = 'server' | 'runtime' | 'builder' | 'print';
type PluginConfigScope = 'platform' | 'tenant' | 'both';
type PluginContribution = 'fields' | 'validators' | 'functions' | 'dataSources' | 'remoteValidators' | 'blocks' | 'templates' | 'storage' | 'antivirus' | 'pdfRenderers' | 'pdfElements' | 'exports' | 'notifyChannels' | 'aiProviders' | 'aiTools' | 'authProviders' | 'kmsProviders' | 'workflowSteps' | 'workflowTriggers' | 'paymentProviders' | 'signingProviders' | 'locales' | 'adminPages' | 'inboxActions' | 'dashboardWidgets' | 'builderPanels' | 'builderLints' | 'httpRoutes' | 'jobs';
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
export { A as AddressChoices, a as AddressFormatDef, B as BlockDef, r as BuilderContext, s as BuilderLintDef, t as BuilderPanelDef, u as ClientComponent, v as DataSourceContext, w as DataSourceDef, x as DisplayRendererProps, R as FieldCheckIssue, S as FieldPrintContext, T as FieldRendererProps, U as FieldTypeDef, W as FieldValidateContext, _ as FormContributionRegistries, ah as LocaleRegistry, an as NamedComponentRegistry, ao as NamedContribution, az as PaymentIntent, aD as PdfElementMetadata, aK as PhoneMetaDef, aX as PluginSetup, a_ as PrintContext, a$ as PrintModel, b1 as RemoteValidatorContext, b2 as RemoteValidatorDef, b6 as RuntimeContext, bw as UploadApi, bx as ValidateContext, by as ValidatorDef, V as VldSchema, bI as defineBlock, bJ as defineBuilder, bK as defineDataSource, bL as defineFieldType, bM as defineFunction, bN as definePrint, bO as defineRemoteValidator, bP as defineRuntime, bR as defineValidator } from './client-HISmnd85.js';
import '@oxog/vld';
```

# Plugin SDK public API

Bu dosya `pnpm sdk:api` ile üretilir.

## `@wrongform/plugin-sdk`

```ts
import { H as HookName, V as VldSchema } from './client-C5UBaSoD.js';
export { A as AddressChoices, a as AddressFormatDef, b as AdminPageDef, c as AiChatRequest, d as AiChunk, e as AiContentPart, f as AiFacade, g as AiFeature, h as AiMessage, i as AiModelInfo, j as AiProviderDef, k as AiToolCall, l as AiToolContext, m as AiToolDef, n as AiToolSpec, o as AssigneeSpec, p as AuthProviderDef, q as AuthRouteRegistrar, B as BlockDef, r as BuilderContext, s as BuilderLintDef, t as BuilderPanelDef, C as ClamAvScan, u as ClientComponent, D as DashboardWidgetDef, v as DataSourceContext, w as DataSourceDef, x as DisplayRendererProps, y as DocumentsFacade, E as EnqueueJobOptions, z as EventData, F as EventEnvelope, G as EventHandler, I as EventHandlerContext, J as EventSubject, K as ExportColumn, L as ExportDeflate, M as ExportFile, N as ExportFormatDef, O as ExportRow, P as ExportTable, Q as ExportWriteInput, R as FieldCheckIssue, S as FieldRendererProps, T as FieldTypeDef, U as FieldValidateContext, W as FileInfo, X as FileOwner, Y as FilesFacade, Z as FormContributionRegistries, _ as FormSummary, $ as FormTemplateDef, a0 as FormsFacade, a1 as HookActor, a2 as HookContext, a3 as HookHandler, a4 as HookInput, a5 as HookInvocation, a6 as HookIssue, a7 as HookMap, a8 as HookOptions, a9 as HookOutput, aa as HttpMethod, ab as InboxActionDef, ac as JobContext, ad as JobDefinitionOptions, ae as JobHandler, af as KmsProviderDef, ag as LocaleRegistry, ah as MagicLinkIdentity, ai as MagicLinkOrigin, aj as MagicLinkProvider, ak as MagicLinkSession, al as Margins, am as NamedComponentRegistry, an as NamedContribution, ao as NotifyChannelDef, ap as NotifyContext, aq as NotifyFacade, ar as NotifyMessage, as as NotifyResult, at as PageOptions, au as PaperOrientation, av as PaperSize, aw as PasswordCredentials, ax as PasswordVerifier, ay as PaymentIntent, az as PaymentIntentInput, aA as PaymentProviderDef, aB as PdfElementDef, aC as PdfElementMetadata, aD as PdfRasterOptions, aE as PdfRasterPage, aF as PdfRect, aG as PdfRenderInput, aH as PdfRendererDef, aI as PdfRendererTransport, aJ as PhoneMetaDef, aK as PluginAuditContext, aL as PluginConfigContext, aM as PluginDbContext, aN as PluginEventContext, aO as PluginHttpContext, aP as PluginJobContext, aQ as PluginKvContext, aR as PluginLogger, aS as PluginNetContext, aT as PluginRouteContext, aU as PluginRouteOptions, aV as PluginSecretContext, aW as PluginSetup, aX as PluginWebhookSender, aY as PluginWebhookTransport, aZ as PrintContext, a_ as PrintModel, a$ as PublishedFormVersion, b0 as RemoteValidatorContext, b1 as RemoteValidatorDef, b2 as ResultPage, b3 as RouteHandler, b4 as RunOutcome, b5 as RuntimeContext, b6 as ScannerDef, b7 as ServerContext, b8 as SigningProviderDef, b9 as SqlRow, ba as SqlTag, bb as SqlValue, bc as StepContext, bd as StepId, be as StepResult, bf as StorageAdapterDef, bg as StorageDriver, bh as SubmissionCondition, bi as SubmissionDetail, bj as SubmissionListItem, bk as SubmissionPatch, bl as SubmissionQuery, bm as SubmissionQueryField, bn as SubmissionSummary, bo as SubmissionsFacade, bp as TaskRecord, bq as TaskSpec, br as TotpConfirmation, bs as TotpEnrollment, bt as TotpProvider, bu as TotpSessionProof, bv as UploadApi, bw as ValidateContext, bx as ValidatorDef, by as WebhookPost, bz as WebhookPostResult, bA as WebhookSend, bB as WidgetQueryContext, bC as WorkflowDefinition, bD as WorkflowStep, bE as WorkflowStepDef, bF as WorkflowTransition, bG as WorkflowTriggerDef, bH as defineBlock, bI as defineBuilder, bJ as defineDataSource, bK as defineFieldType, bL as defineFunction, bM as definePrint, bN as defineRemoteValidator, bO as defineRuntime, bP as defineServer, bQ as defineValidator } from './client-C5UBaSoD.js';
import { Text } from '@wrongform/schema';
export { Address, BlockFragment, DisplayPrintBlock, FieldNode, FileRef, FormSchema, FormValues, LocaleFieldData, Money, Option, RegisteredAddressMetadata, RegisteredPhoneMetadata, Text, Value, addressMetadata, addressSchema, choiceSourceSchema, currencyFractionDigits, fileRefSchema, localeFieldData, moneySchema, optionSchema, parseInterpolation, phoneMetadata, repeatPropsSchema, resolveText, sectionPropsSchema, textSchema, valueSchema } from '@wrongform/schema';
export { ContributionIssue, ExprCallContext, ExprFunctionDef, ExprFunctionSignature, ExprType, ExprValue, FieldData, FieldValidationContext, NodeState, matchSafePattern, standardFunctions } from '@wrongform/engine';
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
export { ContributionIssue, ExprCallContext, ExprFunctionDef, ExprFunctionSignature, ExprType, ExprValue, FieldData, FieldValidationContext, NodeState, matchSafePattern, standardFunctions } from '@wrongform/engine';
export { Address, BlockFragment, DisplayPrintBlock, FieldNode, FileRef, FormSchema, FormValues, LocaleFieldData, Money, Option, RegisteredAddressMetadata, RegisteredPhoneMetadata, Text, Value, addressMetadata, addressSchema, choiceSourceSchema, currencyFractionDigits, fileRefSchema, localeFieldData, moneySchema, optionSchema, parseInterpolation, phoneMetadata, repeatPropsSchema, resolveText, sectionPropsSchema, textSchema, valueSchema } from '@wrongform/schema';
export { A as AddressChoices, a as AddressFormatDef, B as BlockDef, r as BuilderContext, s as BuilderLintDef, t as BuilderPanelDef, u as ClientComponent, v as DataSourceContext, w as DataSourceDef, x as DisplayRendererProps, R as FieldCheckIssue, S as FieldRendererProps, T as FieldTypeDef, U as FieldValidateContext, Z as FormContributionRegistries, ag as LocaleRegistry, am as NamedComponentRegistry, an as NamedContribution, ay as PaymentIntent, aC as PdfElementMetadata, aJ as PhoneMetaDef, aW as PluginSetup, aZ as PrintContext, a_ as PrintModel, b0 as RemoteValidatorContext, b1 as RemoteValidatorDef, b5 as RuntimeContext, bv as UploadApi, bw as ValidateContext, bx as ValidatorDef, V as VldSchema, bH as defineBlock, bI as defineBuilder, bJ as defineDataSource, bK as defineFieldType, bL as defineFunction, bM as definePrint, bN as defineRemoteValidator, bO as defineRuntime, bQ as defineValidator } from './client-C5UBaSoD.js';
import '@oxog/vld';
```

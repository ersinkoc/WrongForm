# Plugin SDK public API

Bu dosya `pnpm sdk:api` ile üretilir.

## `@wrongform/plugin-sdk`

```ts
import { H as HookName, V as VldSchema } from './client-CzscV20d.js';
export { A as AddressChoices, a as AddressFormatDef, b as AdminPageDef, c as AiChatRequest, d as AiChunk, e as AiContentPart, f as AiFacade, g as AiFeature, h as AiMessage, i as AiModelInfo, j as AiProviderDef, k as AiToolCall, l as AiToolContext, m as AiToolDef, n as AiToolSpec, o as AssigneeSpec, p as AuthProviderDef, q as AuthRouteRegistrar, B as BlockDef, r as BuilderContext, s as BuilderLintDef, t as BuilderPanelDef, C as ClamAvScan, u as ClientComponent, D as DashboardWidgetDef, v as DataSourceContext, w as DataSourceDef, x as DisplayRendererProps, y as DocumentsFacade, E as EnqueueJobOptions, z as EventData, F as EventEnvelope, G as EventHandler, I as EventHandlerContext, J as EventSubject, K as ExportColumn, L as ExportDeflate, M as ExportFile, N as ExportFormatDef, O as ExportRow, P as ExportWriteInput, Q as FieldCheckIssue, R as FieldRendererProps, S as FieldTypeDef, T as FieldValidateContext, U as FileInfo, W as FileOwner, X as FilesFacade, Y as FormContributionRegistries, Z as FormSummary, _ as FormTemplateDef, $ as FormsFacade, a0 as HookActor, a1 as HookContext, a2 as HookHandler, a3 as HookInput, a4 as HookInvocation, a5 as HookIssue, a6 as HookMap, a7 as HookOptions, a8 as HookOutput, a9 as HttpMethod, aa as InboxActionDef, ab as JobContext, ac as JobDefinitionOptions, ad as JobHandler, ae as KmsProviderDef, af as LocaleRegistry, ag as MagicLinkIdentity, ah as MagicLinkOrigin, ai as MagicLinkProvider, aj as MagicLinkSession, ak as Margins, al as NamedComponentRegistry, am as NamedContribution, an as NotifyChannelDef, ao as NotifyContext, ap as NotifyFacade, aq as NotifyMessage, ar as NotifyResult, as as PageOptions, at as PaperOrientation, au as PaperSize, av as PasswordCredentials, aw as PasswordVerifier, ax as PaymentIntent, ay as PaymentIntentInput, az as PaymentProviderDef, aA as PdfElementDef, aB as PdfElementMetadata, aC as PdfRect, aD as PdfRenderInput, aE as PdfRendererDef, aF as PhoneMetaDef, aG as PluginAuditContext, aH as PluginConfigContext, aI as PluginDbContext, aJ as PluginEventContext, aK as PluginHttpContext, aL as PluginJobContext, aM as PluginKvContext, aN as PluginLogger, aO as PluginNetContext, aP as PluginRouteContext, aQ as PluginRouteOptions, aR as PluginSecretContext, aS as PluginSetup, aT as PluginWebhookSender, aU as PluginWebhookTransport, aV as PrintContext, aW as PrintModel, aX as PublishedFormVersion, aY as RemoteValidatorContext, aZ as RemoteValidatorDef, a_ as ResultPage, a$ as RouteHandler, b0 as RunOutcome, b1 as RuntimeContext, b2 as ScannerDef, b3 as ServerContext, b4 as SigningProviderDef, b5 as SqlRow, b6 as SqlTag, b7 as SqlValue, b8 as StepContext, b9 as StepId, ba as StepResult, bb as StorageAdapterDef, bc as StorageDriver, bd as SubmissionCondition, be as SubmissionDetail, bf as SubmissionListItem, bg as SubmissionPatch, bh as SubmissionQuery, bi as SubmissionQueryField, bj as SubmissionSummary, bk as SubmissionsFacade, bl as TaskRecord, bm as TaskSpec, bn as TotpConfirmation, bo as TotpEnrollment, bp as TotpProvider, bq as TotpSessionProof, br as UploadApi, bs as ValidateContext, bt as ValidatorDef, bu as WebhookPost, bv as WebhookPostResult, bw as WebhookSend, bx as WidgetQueryContext, by as WorkflowDefinition, bz as WorkflowStep, bA as WorkflowStepDef, bB as WorkflowTransition, bC as WorkflowTriggerDef, bD as defineBlock, bE as defineBuilder, bF as defineDataSource, bG as defineFieldType, bH as defineFunction, bI as definePrint, bJ as defineRemoteValidator, bK as defineRuntime, bL as defineServer, bM as defineValidator } from './client-CzscV20d.js';
import { Text } from '@wrongform/schema';
export { Address, BlockFragment, FieldNode, FileRef, FormSchema, FormValues, LocaleFieldData, Money, Option, RegisteredAddressMetadata, RegisteredPhoneMetadata, Text, Value, addressMetadata, addressSchema, choiceSourceSchema, currencyFractionDigits, fileRefSchema, localeFieldData, moneySchema, optionSchema, parseInterpolation, phoneMetadata, repeatPropsSchema, resolveText, sectionPropsSchema, textSchema, valueSchema } from '@wrongform/schema';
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
export { Address, BlockFragment, FieldNode, FileRef, FormSchema, FormValues, LocaleFieldData, Money, Option, RegisteredAddressMetadata, RegisteredPhoneMetadata, Text, Value, addressMetadata, addressSchema, choiceSourceSchema, currencyFractionDigits, fileRefSchema, localeFieldData, moneySchema, optionSchema, parseInterpolation, phoneMetadata, repeatPropsSchema, resolveText, sectionPropsSchema, textSchema, valueSchema } from '@wrongform/schema';
export { A as AddressChoices, a as AddressFormatDef, B as BlockDef, r as BuilderContext, s as BuilderLintDef, t as BuilderPanelDef, u as ClientComponent, v as DataSourceContext, w as DataSourceDef, x as DisplayRendererProps, Q as FieldCheckIssue, R as FieldRendererProps, S as FieldTypeDef, T as FieldValidateContext, Y as FormContributionRegistries, af as LocaleRegistry, al as NamedComponentRegistry, am as NamedContribution, ax as PaymentIntent, aB as PdfElementMetadata, aF as PhoneMetaDef, aS as PluginSetup, aV as PrintContext, aW as PrintModel, aY as RemoteValidatorContext, aZ as RemoteValidatorDef, b1 as RuntimeContext, br as UploadApi, bs as ValidateContext, bt as ValidatorDef, V as VldSchema, bD as defineBlock, bE as defineBuilder, bF as defineDataSource, bG as defineFieldType, bH as defineFunction, bI as definePrint, bJ as defineRemoteValidator, bK as defineRuntime, bM as defineValidator } from './client-CzscV20d.js';
import '@oxog/vld';
```

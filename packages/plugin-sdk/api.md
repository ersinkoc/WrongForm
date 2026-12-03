# Plugin SDK public API

Bu dosya `pnpm sdk:api` ile üretilir.

## `@wrongform/plugin-sdk`

```ts
import { H as HookName, V as VldSchema } from './client-BFSZpe81.js';
export { A as AddressFormatDef, a as AdminPageDef, b as AiChatRequest, c as AiChunk, d as AiContentPart, e as AiFacade, f as AiFeature, g as AiMessage, h as AiModelInfo, i as AiProviderDef, j as AiToolCall, k as AiToolContext, l as AiToolDef, m as AiToolSpec, n as AssigneeSpec, o as AuthProviderDef, p as AuthRouteRegistrar, B as BlockDef, q as BuilderContext, r as BuilderLintDef, s as BuilderPanelDef, C as ClamAvScan, t as ClientComponent, D as DashboardWidgetDef, u as DataSourceContext, v as DataSourceDef, w as DisplayRendererProps, x as DocumentsFacade, E as EnqueueJobOptions, y as EventData, z as EventEnvelope, F as EventHandler, G as EventHandlerContext, I as EventSubject, J as ExportColumn, K as ExportFile, L as ExportFormatDef, M as ExportRow, N as FieldCheckIssue, O as FieldRendererProps, P as FieldTypeDef, Q as FieldValidateContext, R as FileInfo, S as FileOwner, T as FilesFacade, U as FormContributionRegistries, W as FormSummary, X as FormTemplateDef, Y as FormsFacade, Z as HookActor, _ as HookContext, $ as HookHandler, a0 as HookInput, a1 as HookInvocation, a2 as HookIssue, a3 as HookMap, a4 as HookOptions, a5 as HookOutput, a6 as HttpMethod, a7 as InboxActionDef, a8 as JobContext, a9 as JobDefinitionOptions, aa as JobHandler, ab as KmsProviderDef, ac as LocaleRegistry, ad as MagicLinkIdentity, ae as MagicLinkOrigin, af as MagicLinkProvider, ag as MagicLinkSession, ah as Margins, ai as NamedComponentRegistry, aj as NamedContribution, ak as NotifyChannelDef, al as NotifyContext, am as NotifyFacade, an as NotifyMessage, ao as NotifyResult, ap as PageOptions, aq as PaperOrientation, ar as PaperSize, as as PasswordCredentials, at as PasswordVerifier, au as PaymentIntent, av as PaymentIntentInput, aw as PaymentProviderDef, ax as PdfElementDef, ay as PdfElementMetadata, az as PdfRect, aA as PdfRenderInput, aB as PdfRendererDef, aC as PhoneMetaDef, aD as PluginAuditContext, aE as PluginConfigContext, aF as PluginDbContext, aG as PluginEventContext, aH as PluginHttpContext, aI as PluginJobContext, aJ as PluginKvContext, aK as PluginLogger, aL as PluginNetContext, aM as PluginRouteContext, aN as PluginRouteOptions, aO as PluginSecretContext, aP as PluginSetup, aQ as PluginWebhookSender, aR as PluginWebhookTransport, aS as PrintContext, aT as PrintModel, aU as PublishedFormVersion, aV as RemoteValidatorContext, aW as RemoteValidatorDef, aX as ResultPage, aY as RouteHandler, aZ as RunOutcome, a_ as RuntimeContext, a$ as ScannerDef, b0 as ServerContext, b1 as SigningProviderDef, b2 as SqlRow, b3 as SqlTag, b4 as SqlValue, b5 as StepContext, b6 as StepId, b7 as StepResult, b8 as StorageAdapterDef, b9 as StorageDriver, ba as SubmissionCondition, bb as SubmissionDetail, bc as SubmissionListItem, bd as SubmissionPatch, be as SubmissionQuery, bf as SubmissionQueryField, bg as SubmissionSummary, bh as SubmissionsFacade, bi as TaskRecord, bj as TaskSpec, bk as TotpConfirmation, bl as TotpEnrollment, bm as TotpProvider, bn as TotpSessionProof, bo as UploadApi, bp as ValidateContext, bq as ValidatorDef, br as WebhookPost, bs as WebhookPostResult, bt as WebhookSend, bu as WidgetQueryContext, bv as WorkflowDefinition, bw as WorkflowStep, bx as WorkflowStepDef, by as WorkflowTransition, bz as WorkflowTriggerDef, bA as defineBlock, bB as defineBuilder, bC as defineDataSource, bD as defineFieldType, bE as defineFunction, bF as definePrint, bG as defineRemoteValidator, bH as defineRuntime, bI as defineServer, bJ as defineValidator } from './client-BFSZpe81.js';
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
export { A as AddressFormatDef, B as BlockDef, q as BuilderContext, r as BuilderLintDef, s as BuilderPanelDef, t as ClientComponent, u as DataSourceContext, v as DataSourceDef, w as DisplayRendererProps, N as FieldCheckIssue, O as FieldRendererProps, P as FieldTypeDef, Q as FieldValidateContext, U as FormContributionRegistries, ac as LocaleRegistry, ai as NamedComponentRegistry, aj as NamedContribution, au as PaymentIntent, ay as PdfElementMetadata, aC as PhoneMetaDef, aP as PluginSetup, aS as PrintContext, aT as PrintModel, aV as RemoteValidatorContext, aW as RemoteValidatorDef, a_ as RuntimeContext, bo as UploadApi, bp as ValidateContext, bq as ValidatorDef, V as VldSchema, bA as defineBlock, bB as defineBuilder, bC as defineDataSource, bD as defineFieldType, bE as defineFunction, bF as definePrint, bG as defineRemoteValidator, bH as defineRuntime, bJ as defineValidator } from './client-BFSZpe81.js';
import '@oxog/vld';
```

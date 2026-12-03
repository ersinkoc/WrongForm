# Plugin SDK public API

Bu dosya `pnpm sdk:api` ile üretilir.

## `@wrongform/plugin-sdk`

```ts
import { H as HookName, V as VldSchema } from './client-BExOj8yg.js';
export { A as AddressChoices, a as AddressFormatDef, b as AdminPageDef, c as AiChatRequest, d as AiChunk, e as AiContentPart, f as AiFacade, g as AiFeature, h as AiMessage, i as AiModelInfo, j as AiProviderDef, k as AiToolCall, l as AiToolContext, m as AiToolDef, n as AiToolSpec, o as AssigneeSpec, p as AuthProviderDef, q as AuthRouteRegistrar, B as BlockDef, r as BuilderContext, s as BuilderLintDef, t as BuilderPanelDef, C as ClamAvScan, u as ClientComponent, D as DashboardWidgetDef, v as DataSourceContext, w as DataSourceDef, x as DisplayRendererProps, y as DocumentsFacade, E as EnqueueJobOptions, z as EventData, F as EventEnvelope, G as EventHandler, I as EventHandlerContext, J as EventSubject, K as ExportColumn, L as ExportFile, M as ExportFormatDef, N as ExportRow, O as FieldCheckIssue, P as FieldRendererProps, Q as FieldTypeDef, R as FieldValidateContext, S as FileInfo, T as FileOwner, U as FilesFacade, W as FormContributionRegistries, X as FormSummary, Y as FormTemplateDef, Z as FormsFacade, _ as HookActor, $ as HookContext, a0 as HookHandler, a1 as HookInput, a2 as HookInvocation, a3 as HookIssue, a4 as HookMap, a5 as HookOptions, a6 as HookOutput, a7 as HttpMethod, a8 as InboxActionDef, a9 as JobContext, aa as JobDefinitionOptions, ab as JobHandler, ac as KmsProviderDef, ad as LocaleRegistry, ae as MagicLinkIdentity, af as MagicLinkOrigin, ag as MagicLinkProvider, ah as MagicLinkSession, ai as Margins, aj as NamedComponentRegistry, ak as NamedContribution, al as NotifyChannelDef, am as NotifyContext, an as NotifyFacade, ao as NotifyMessage, ap as NotifyResult, aq as PageOptions, ar as PaperOrientation, as as PaperSize, at as PasswordCredentials, au as PasswordVerifier, av as PaymentIntent, aw as PaymentIntentInput, ax as PaymentProviderDef, ay as PdfElementDef, az as PdfElementMetadata, aA as PdfRect, aB as PdfRenderInput, aC as PdfRendererDef, aD as PhoneMetaDef, aE as PluginAuditContext, aF as PluginConfigContext, aG as PluginDbContext, aH as PluginEventContext, aI as PluginHttpContext, aJ as PluginJobContext, aK as PluginKvContext, aL as PluginLogger, aM as PluginNetContext, aN as PluginRouteContext, aO as PluginRouteOptions, aP as PluginSecretContext, aQ as PluginSetup, aR as PluginWebhookSender, aS as PluginWebhookTransport, aT as PrintContext, aU as PrintModel, aV as PublishedFormVersion, aW as RemoteValidatorContext, aX as RemoteValidatorDef, aY as ResultPage, aZ as RouteHandler, a_ as RunOutcome, a$ as RuntimeContext, b0 as ScannerDef, b1 as ServerContext, b2 as SigningProviderDef, b3 as SqlRow, b4 as SqlTag, b5 as SqlValue, b6 as StepContext, b7 as StepId, b8 as StepResult, b9 as StorageAdapterDef, ba as StorageDriver, bb as SubmissionCondition, bc as SubmissionDetail, bd as SubmissionListItem, be as SubmissionPatch, bf as SubmissionQuery, bg as SubmissionQueryField, bh as SubmissionSummary, bi as SubmissionsFacade, bj as TaskRecord, bk as TaskSpec, bl as TotpConfirmation, bm as TotpEnrollment, bn as TotpProvider, bo as TotpSessionProof, bp as UploadApi, bq as ValidateContext, br as ValidatorDef, bs as WebhookPost, bt as WebhookPostResult, bu as WebhookSend, bv as WidgetQueryContext, bw as WorkflowDefinition, bx as WorkflowStep, by as WorkflowStepDef, bz as WorkflowTransition, bA as WorkflowTriggerDef, bB as defineBlock, bC as defineBuilder, bD as defineDataSource, bE as defineFieldType, bF as defineFunction, bG as definePrint, bH as defineRemoteValidator, bI as defineRuntime, bJ as defineServer, bK as defineValidator } from './client-BExOj8yg.js';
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
export { A as AddressChoices, a as AddressFormatDef, B as BlockDef, r as BuilderContext, s as BuilderLintDef, t as BuilderPanelDef, u as ClientComponent, v as DataSourceContext, w as DataSourceDef, x as DisplayRendererProps, O as FieldCheckIssue, P as FieldRendererProps, Q as FieldTypeDef, R as FieldValidateContext, W as FormContributionRegistries, ad as LocaleRegistry, aj as NamedComponentRegistry, ak as NamedContribution, av as PaymentIntent, az as PdfElementMetadata, aD as PhoneMetaDef, aQ as PluginSetup, aT as PrintContext, aU as PrintModel, aW as RemoteValidatorContext, aX as RemoteValidatorDef, a$ as RuntimeContext, bp as UploadApi, bq as ValidateContext, br as ValidatorDef, V as VldSchema, bB as defineBlock, bC as defineBuilder, bD as defineDataSource, bE as defineFieldType, bF as defineFunction, bG as definePrint, bH as defineRemoteValidator, bI as defineRuntime, bK as defineValidator } from './client-BExOj8yg.js';
import '@oxog/vld';
```

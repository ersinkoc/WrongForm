# Plugin SDK public API

Bu dosya `pnpm sdk:api` ile üretilir.

## `@wrongform/plugin-sdk`

```ts
import { H as HookName, V as VldSchema } from './client-nb_DvGuc.js';
export { A as AddressChoices, a as AddressFormatDef, b as AdminPageDef, c as AiChatRequest, d as AiChunk, e as AiContentPart, f as AiFacade, g as AiFeature, h as AiMessage, i as AiModelInfo, j as AiProviderDef, k as AiToolCall, l as AiToolContext, m as AiToolDef, n as AiToolSpec, o as AssigneeSpec, p as AuthProviderDef, q as AuthRouteRegistrar, B as BlockDef, r as BuilderContext, s as BuilderLintDef, t as BuilderPanelDef, C as ClamAvScan, u as ClientComponent, D as DashboardWidgetDef, v as DataSourceContext, w as DataSourceDef, x as DisplayRendererProps, y as DocumentsFacade, E as EnqueueJobOptions, z as EventData, F as EventEnvelope, G as EventHandler, I as EventHandlerContext, J as EventSubject, K as ExportColumn, L as ExportFile, M as ExportFormatDef, N as ExportRow, O as ExportWriteInput, P as FieldCheckIssue, Q as FieldRendererProps, R as FieldTypeDef, S as FieldValidateContext, T as FileInfo, U as FileOwner, W as FilesFacade, X as FormContributionRegistries, Y as FormSummary, Z as FormTemplateDef, _ as FormsFacade, $ as HookActor, a0 as HookContext, a1 as HookHandler, a2 as HookInput, a3 as HookInvocation, a4 as HookIssue, a5 as HookMap, a6 as HookOptions, a7 as HookOutput, a8 as HttpMethod, a9 as InboxActionDef, aa as JobContext, ab as JobDefinitionOptions, ac as JobHandler, ad as KmsProviderDef, ae as LocaleRegistry, af as MagicLinkIdentity, ag as MagicLinkOrigin, ah as MagicLinkProvider, ai as MagicLinkSession, aj as Margins, ak as NamedComponentRegistry, al as NamedContribution, am as NotifyChannelDef, an as NotifyContext, ao as NotifyFacade, ap as NotifyMessage, aq as NotifyResult, ar as PageOptions, as as PaperOrientation, at as PaperSize, au as PasswordCredentials, av as PasswordVerifier, aw as PaymentIntent, ax as PaymentIntentInput, ay as PaymentProviderDef, az as PdfElementDef, aA as PdfElementMetadata, aB as PdfRect, aC as PdfRenderInput, aD as PdfRendererDef, aE as PhoneMetaDef, aF as PluginAuditContext, aG as PluginConfigContext, aH as PluginDbContext, aI as PluginEventContext, aJ as PluginHttpContext, aK as PluginJobContext, aL as PluginKvContext, aM as PluginLogger, aN as PluginNetContext, aO as PluginRouteContext, aP as PluginRouteOptions, aQ as PluginSecretContext, aR as PluginSetup, aS as PluginWebhookSender, aT as PluginWebhookTransport, aU as PrintContext, aV as PrintModel, aW as PublishedFormVersion, aX as RemoteValidatorContext, aY as RemoteValidatorDef, aZ as ResultPage, a_ as RouteHandler, a$ as RunOutcome, b0 as RuntimeContext, b1 as ScannerDef, b2 as ServerContext, b3 as SigningProviderDef, b4 as SqlRow, b5 as SqlTag, b6 as SqlValue, b7 as StepContext, b8 as StepId, b9 as StepResult, ba as StorageAdapterDef, bb as StorageDriver, bc as SubmissionCondition, bd as SubmissionDetail, be as SubmissionListItem, bf as SubmissionPatch, bg as SubmissionQuery, bh as SubmissionQueryField, bi as SubmissionSummary, bj as SubmissionsFacade, bk as TaskRecord, bl as TaskSpec, bm as TotpConfirmation, bn as TotpEnrollment, bo as TotpProvider, bp as TotpSessionProof, bq as UploadApi, br as ValidateContext, bs as ValidatorDef, bt as WebhookPost, bu as WebhookPostResult, bv as WebhookSend, bw as WidgetQueryContext, bx as WorkflowDefinition, by as WorkflowStep, bz as WorkflowStepDef, bA as WorkflowTransition, bB as WorkflowTriggerDef, bC as defineBlock, bD as defineBuilder, bE as defineDataSource, bF as defineFieldType, bG as defineFunction, bH as definePrint, bI as defineRemoteValidator, bJ as defineRuntime, bK as defineServer, bL as defineValidator } from './client-nb_DvGuc.js';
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
export { A as AddressChoices, a as AddressFormatDef, B as BlockDef, r as BuilderContext, s as BuilderLintDef, t as BuilderPanelDef, u as ClientComponent, v as DataSourceContext, w as DataSourceDef, x as DisplayRendererProps, P as FieldCheckIssue, Q as FieldRendererProps, R as FieldTypeDef, S as FieldValidateContext, X as FormContributionRegistries, ae as LocaleRegistry, ak as NamedComponentRegistry, al as NamedContribution, aw as PaymentIntent, aA as PdfElementMetadata, aE as PhoneMetaDef, aR as PluginSetup, aU as PrintContext, aV as PrintModel, aX as RemoteValidatorContext, aY as RemoteValidatorDef, b0 as RuntimeContext, bq as UploadApi, br as ValidateContext, bs as ValidatorDef, V as VldSchema, bC as defineBlock, bD as defineBuilder, bE as defineDataSource, bF as defineFieldType, bG as defineFunction, bH as definePrint, bI as defineRemoteValidator, bJ as defineRuntime, bL as defineValidator } from './client-nb_DvGuc.js';
import '@oxog/vld';
```

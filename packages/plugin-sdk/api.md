# Plugin SDK public API

Bu dosya `pnpm sdk:api` ile üretilir.

## `@wrongform/plugin-sdk`

```ts
import { H as HookName, V as VldSchema } from './client-DtUfSVmM.js';
export { A as AddressFormatDef, a as AdminPageDef, b as AiChatRequest, c as AiChunk, d as AiContentPart, e as AiFacade, f as AiFeature, g as AiMessage, h as AiModelInfo, i as AiProviderDef, j as AiToolCall, k as AiToolContext, l as AiToolDef, m as AiToolSpec, n as AssigneeSpec, o as AuthProviderDef, p as AuthRouteRegistrar, B as BlockDef, q as BuilderContext, r as BuilderLintDef, s as BuilderPanelDef, C as ClientComponent, D as DashboardWidgetDef, t as DataSourceContext, u as DataSourceDef, v as DisplayRendererProps, w as DocumentsFacade, E as EnqueueJobOptions, x as EventData, y as EventEnvelope, z as EventHandler, F as EventHandlerContext, G as EventSubject, I as ExportColumn, J as ExportFile, K as ExportFormatDef, L as ExportRow, M as FieldCheckIssue, N as FieldRendererProps, O as FieldTypeDef, P as FieldValidateContext, Q as FileInfo, R as FileOwner, S as FilesFacade, T as FormContributionRegistries, U as FormSummary, W as FormTemplateDef, X as FormsFacade, Y as HookActor, Z as HookContext, _ as HookHandler, $ as HookInput, a0 as HookInvocation, a1 as HookIssue, a2 as HookMap, a3 as HookOptions, a4 as HookOutput, a5 as HttpMethod, a6 as InboxActionDef, a7 as JobContext, a8 as JobDefinitionOptions, a9 as JobHandler, aa as KmsProviderDef, ab as LocaleRegistry, ac as MagicLinkIdentity, ad as MagicLinkOrigin, ae as MagicLinkProvider, af as MagicLinkSession, ag as Margins, ah as NamedComponentRegistry, ai as NamedContribution, aj as NotifyChannelDef, ak as NotifyContext, al as NotifyFacade, am as NotifyMessage, an as NotifyResult, ao as PageOptions, ap as PaperOrientation, aq as PaperSize, ar as PasswordCredentials, as as PasswordVerifier, at as PaymentIntent, au as PaymentIntentInput, av as PaymentProviderDef, aw as PdfElementDef, ax as PdfElementMetadata, ay as PdfRect, az as PdfRenderInput, aA as PdfRendererDef, aB as PhoneMetaDef, aC as PluginAuditContext, aD as PluginConfigContext, aE as PluginDbContext, aF as PluginEventContext, aG as PluginHttpContext, aH as PluginJobContext, aI as PluginKvContext, aJ as PluginLogger, aK as PluginNetContext, aL as PluginRouteContext, aM as PluginRouteOptions, aN as PluginSecretContext, aO as PluginSetup, aP as PrintContext, aQ as PrintModel, aR as PublishedFormVersion, aS as RemoteValidatorContext, aT as RemoteValidatorDef, aU as ResultPage, aV as RouteHandler, aW as RunOutcome, aX as RuntimeContext, aY as ScannerDef, aZ as ServerContext, a_ as SigningProviderDef, a$ as SqlRow, b0 as SqlTag, b1 as SqlValue, b2 as StepContext, b3 as StepId, b4 as StepResult, b5 as StorageAdapterDef, b6 as StorageDriver, b7 as SubmissionCondition, b8 as SubmissionDetail, b9 as SubmissionListItem, ba as SubmissionPatch, bb as SubmissionQuery, bc as SubmissionQueryField, bd as SubmissionSummary, be as SubmissionsFacade, bf as TaskRecord, bg as TaskSpec, bh as TotpConfirmation, bi as TotpEnrollment, bj as TotpProvider, bk as TotpSessionProof, bl as UploadApi, bm as ValidateContext, bn as ValidatorDef, bo as WidgetQueryContext, bp as WorkflowDefinition, bq as WorkflowStep, br as WorkflowStepDef, bs as WorkflowTransition, bt as WorkflowTriggerDef, bu as defineBlock, bv as defineBuilder, bw as defineDataSource, bx as defineFieldType, by as defineFunction, bz as definePrint, bA as defineRemoteValidator, bB as defineRuntime, bC as defineServer, bD as defineValidator } from './client-DtUfSVmM.js';
import { Text } from '@wrongform/schema';
export { Address, BlockFragment, FieldNode, FileRef, FormSchema, FormValues, LocaleFieldData, Money, Option, RegisteredAddressMetadata, RegisteredPhoneMetadata, Text, Value, addressMetadata, addressSchema, currencyFractionDigits, fileRefSchema, localeFieldData, moneySchema, optionSchema, parseInterpolation, phoneMetadata, repeatPropsSchema, resolveText, sectionPropsSchema, textSchema, valueSchema } from '@wrongform/schema';
export { ContributionIssue, ExprCallContext, ExprFunctionDef, ExprFunctionSignature, ExprType, ExprValue, FieldData, FieldValidationContext, NodeState, matchSafePattern, standardFunctions } from '@wrongform/engine';
import '@oxog/vld';

type PluginTrust = 'core' | 'platform';
type PluginEntry = 'server' | 'runtime' | 'builder' | 'print';
type PluginConfigScope = 'platform' | 'tenant' | 'both';
type PluginContribution = 'fields' | 'validators' | 'functions' | 'dataSources' | 'remoteValidators' | 'blocks' | 'templates' | 'storage' | 'antivirus' | 'pdfRenderers' | 'pdfElements' | 'exports' | 'notifyChannels' | 'aiProviders' | 'aiTools' | 'authProviders' | 'kmsProviders' | 'workflowSteps' | 'workflowTriggers' | 'paymentProviders' | 'signingProviders' | 'locales' | 'adminPages' | 'inboxActions' | 'dashboardWidgets' | 'builderPanels' | 'builderLints' | 'httpRoutes' | 'jobs';
type PluginPermission = `hooks:${HookName}` | `events:subscribe:${string}` | `network:${string}` | 'storage:own' | 'forms:read' | 'submissions:read' | 'submissions:write' | 'files:read' | 'files:write' | 'documents:generate' | 'notify:send' | 'ai:invoke' | 'http:routes' | 'jobs' | 'secrets' | 'tenants:iterate' | 'audit:capture' | 'identity:passwords' | 'identity:totp' | 'identity:magic-links';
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

declare function readStorageParts(body: ReadableStream<Uint8Array>, size: number, partSize: number): AsyncGenerator<Uint8Array<ArrayBuffer>>;

export { HookName, VldSchema, definePlugin, readServerEvents, readStorageParts };
export type { FormProofChallenge, FormProofFactory, FormProofScope, FormProofSolution, PluginConfigScope, PluginContribution, PluginEntry, PluginManifest, PluginPermission, PluginSecretDefinition, PluginTrust, ServerEvent };
```

## `@wrongform/plugin-sdk/client`

```ts
export { ContributionIssue, ExprCallContext, ExprFunctionDef, ExprFunctionSignature, ExprType, ExprValue, FieldData, FieldValidationContext, NodeState, matchSafePattern, standardFunctions } from '@wrongform/engine';
export { Address, BlockFragment, FieldNode, FileRef, FormSchema, FormValues, LocaleFieldData, Money, Option, RegisteredAddressMetadata, RegisteredPhoneMetadata, Text, Value, addressMetadata, addressSchema, currencyFractionDigits, fileRefSchema, localeFieldData, moneySchema, optionSchema, parseInterpolation, phoneMetadata, repeatPropsSchema, resolveText, sectionPropsSchema, textSchema, valueSchema } from '@wrongform/schema';
export { A as AddressFormatDef, B as BlockDef, q as BuilderContext, r as BuilderLintDef, s as BuilderPanelDef, C as ClientComponent, t as DataSourceContext, u as DataSourceDef, v as DisplayRendererProps, M as FieldCheckIssue, N as FieldRendererProps, O as FieldTypeDef, P as FieldValidateContext, T as FormContributionRegistries, ab as LocaleRegistry, ah as NamedComponentRegistry, ai as NamedContribution, at as PaymentIntent, ax as PdfElementMetadata, aB as PhoneMetaDef, aO as PluginSetup, aP as PrintContext, aQ as PrintModel, aS as RemoteValidatorContext, aT as RemoteValidatorDef, aX as RuntimeContext, bl as UploadApi, bm as ValidateContext, bn as ValidatorDef, V as VldSchema, bu as defineBlock, bv as defineBuilder, bw as defineDataSource, bx as defineFieldType, by as defineFunction, bz as definePrint, bA as defineRemoteValidator, bB as defineRuntime, bD as defineValidator } from './client-DtUfSVmM.js';
import '@oxog/vld';
```

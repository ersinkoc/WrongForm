# Plugin SDK public API

Bu dosya `pnpm sdk:api` ile üretilir.

## `@wrongform/plugin-sdk`

```ts
import { H as HookName, V as VldSchema } from './client-qMQ8hvK-.js';
export { A as AddressFormatDef, a as AdminPageDef, b as AiChatRequest, c as AiChunk, d as AiContentPart, e as AiFacade, f as AiFeature, g as AiMessage, h as AiModelInfo, i as AiProviderDef, j as AiToolCall, k as AiToolContext, l as AiToolDef, m as AiToolSpec, n as AssigneeSpec, o as AuthProviderDef, p as AuthRouteRegistrar, B as BlockDef, q as BuilderContext, r as BuilderLintDef, s as BuilderPanelDef, C as ClientComponent, D as DashboardWidgetDef, t as DataSourceContext, u as DataSourceDef, v as DocumentsFacade, E as EnqueueJobOptions, w as EventData, x as EventEnvelope, y as EventHandler, z as EventHandlerContext, F as EventSubject, G as ExportColumn, I as ExportFile, J as ExportFormatDef, K as ExportRow, L as FieldRendererProps, M as FieldTypeDef, N as FieldValidateContext, O as FileInfo, P as FileOwner, Q as FilesFacade, R as FormContributionRegistries, S as FormSummary, T as FormTemplateDef, U as FormsFacade, W as HookActor, X as HookContext, Y as HookHandler, Z as HookInput, _ as HookInvocation, $ as HookIssue, a0 as HookMap, a1 as HookOptions, a2 as HookOutput, a3 as HttpMethod, a4 as InboxActionDef, a5 as JobContext, a6 as JobDefinitionOptions, a7 as JobHandler, a8 as KmsProviderDef, a9 as LocaleRegistry, aa as MagicLinkIdentity, ab as MagicLinkOrigin, ac as MagicLinkProvider, ad as MagicLinkSession, ae as Margins, af as NamedComponentRegistry, ag as NamedContribution, ah as NotifyChannelDef, ai as NotifyContext, aj as NotifyFacade, ak as NotifyMessage, al as NotifyResult, am as PageOptions, an as PaperOrientation, ao as PaperSize, ap as PasswordCredentials, aq as PasswordVerifier, ar as PaymentIntent, as as PaymentIntentInput, at as PaymentProviderDef, au as PdfElementDef, av as PdfElementMetadata, aw as PdfRect, ax as PdfRenderInput, ay as PdfRendererDef, az as PhoneMetaDef, aA as PluginAuditContext, aB as PluginConfigContext, aC as PluginDbContext, aD as PluginEventContext, aE as PluginHttpContext, aF as PluginJobContext, aG as PluginKvContext, aH as PluginLogger, aI as PluginNetContext, aJ as PluginRouteContext, aK as PluginRouteOptions, aL as PluginSecretContext, aM as PluginSetup, aN as PrintContext, aO as PrintModel, aP as PublishedFormVersion, aQ as RemoteValidatorContext, aR as RemoteValidatorDef, aS as ResultPage, aT as RouteHandler, aU as RunOutcome, aV as RuntimeContext, aW as ScannerDef, aX as ServerContext, aY as SigningProviderDef, aZ as SqlRow, a_ as SqlTag, a$ as SqlValue, b0 as StepContext, b1 as StepId, b2 as StepResult, b3 as StorageAdapterDef, b4 as StorageDriver, b5 as SubmissionCondition, b6 as SubmissionDetail, b7 as SubmissionListItem, b8 as SubmissionPatch, b9 as SubmissionQuery, ba as SubmissionQueryField, bb as SubmissionSummary, bc as SubmissionsFacade, bd as TaskRecord, be as TaskSpec, bf as TotpConfirmation, bg as TotpEnrollment, bh as TotpProvider, bi as TotpSessionProof, bj as UploadApi, bk as ValidateContext, bl as ValidatorDef, bm as WidgetQueryContext, bn as WorkflowDefinition, bo as WorkflowStep, bp as WorkflowStepDef, bq as WorkflowTransition, br as WorkflowTriggerDef, bs as defineBlock, bt as defineBuilder, bu as defineDataSource, bv as defineFieldType, bw as defineFunction, bx as definePrint, by as defineRemoteValidator, bz as defineRuntime, bA as defineServer, bB as defineValidator } from './client-qMQ8hvK-.js';
import { Text } from '@wrongform/schema';
export { BlockFragment, FieldNode, FileRef, FormSchema, FormValues, LocaleFieldData, Money, Option, RegisteredPhoneMetadata, Text, currencyFractionDigits, localeFieldData, moneySchema, optionSchema, phoneMetadata, resolveText, textSchema } from '@wrongform/schema';
export { ContributionIssue, ExprCallContext, ExprFunctionDef, ExprFunctionSignature, ExprType, ExprValue, FieldData, FieldValidationContext, NodeState, standardFunctions } from '@wrongform/engine';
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

export { HookName, VldSchema, definePlugin };
export type { PluginConfigScope, PluginContribution, PluginEntry, PluginManifest, PluginPermission, PluginSecretDefinition, PluginTrust };
```

## `@wrongform/plugin-sdk/client`

```ts
export { ContributionIssue, ExprCallContext, ExprFunctionDef, ExprFunctionSignature, ExprType, ExprValue, FieldData, FieldValidationContext, NodeState, standardFunctions } from '@wrongform/engine';
export { BlockFragment, FieldNode, FileRef, FormSchema, FormValues, LocaleFieldData, Money, Option, RegisteredPhoneMetadata, Text, currencyFractionDigits, localeFieldData, moneySchema, optionSchema, phoneMetadata, resolveText, textSchema } from '@wrongform/schema';
export { A as AddressFormatDef, B as BlockDef, q as BuilderContext, r as BuilderLintDef, s as BuilderPanelDef, C as ClientComponent, t as DataSourceContext, u as DataSourceDef, L as FieldRendererProps, M as FieldTypeDef, N as FieldValidateContext, R as FormContributionRegistries, a9 as LocaleRegistry, af as NamedComponentRegistry, ag as NamedContribution, ar as PaymentIntent, av as PdfElementMetadata, az as PhoneMetaDef, aM as PluginSetup, aN as PrintContext, aO as PrintModel, aQ as RemoteValidatorContext, aR as RemoteValidatorDef, aV as RuntimeContext, bj as UploadApi, bk as ValidateContext, bl as ValidatorDef, V as VldSchema, bs as defineBlock, bt as defineBuilder, bu as defineDataSource, bv as defineFieldType, bw as defineFunction, bx as definePrint, by as defineRemoteValidator, bz as defineRuntime, bB as defineValidator } from './client-qMQ8hvK-.js';
import '@oxog/vld';
```

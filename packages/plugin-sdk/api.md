# Plugin SDK public API

Bu dosya `pnpm sdk:api` ile üretilir.

## `@wrongform/plugin-sdk`

```ts
import { H as HookName, V as VldSchema } from './client-lEiKuAlX.js';
export { A as AddressFormatDef, a as AdminPageDef, b as AiChatRequest, c as AiChunk, d as AiContentPart, e as AiFacade, f as AiFeature, g as AiMessage, h as AiModelInfo, i as AiProviderDef, j as AiToolCall, k as AiToolContext, l as AiToolDef, m as AiToolSpec, n as AssigneeSpec, o as AuthProviderDef, p as AuthRouteRegistrar, B as BlockDef, q as BuilderContext, r as BuilderLintDef, s as BuilderPanelDef, C as ClientComponent, D as DashboardWidgetDef, t as DataSourceContext, u as DataSourceDef, v as DocumentsFacade, E as EnqueueJobOptions, w as EventData, x as EventEnvelope, y as EventHandler, z as EventHandlerContext, F as EventSubject, G as ExportColumn, I as ExportFile, J as ExportFormatDef, K as ExportRow, L as FieldRendererProps, M as FieldTypeDef, N as FieldValidateContext, O as FileInfo, P as FileOwner, Q as FilesFacade, R as FormContributionRegistries, S as FormSummary, T as FormTemplateDef, U as FormsFacade, W as HookActor, X as HookContext, Y as HookHandler, Z as HookInput, _ as HookInvocation, $ as HookIssue, a0 as HookMap, a1 as HookOptions, a2 as HookOutput, a3 as HttpMethod, a4 as InboxActionDef, a5 as JobContext, a6 as JobDefinitionOptions, a7 as JobHandler, a8 as KmsProviderDef, a9 as LocaleRegistry, aa as MagicLinkIdentity, ab as MagicLinkOrigin, ac as MagicLinkProvider, ad as MagicLinkSession, ae as Margins, af as NamedComponentRegistry, ag as NamedContribution, ah as NotifyChannelDef, ai as NotifyContext, aj as NotifyFacade, ak as NotifyMessage, al as NotifyResult, am as PageOptions, an as PaperOrientation, ao as PaperSize, ap as PasswordCredentials, aq as PasswordVerifier, ar as PaymentIntent, as as PaymentIntentInput, at as PaymentProviderDef, au as PdfElementDef, av as PdfElementMetadata, aw as PdfRect, ax as PdfRenderInput, ay as PdfRendererDef, az as PhoneMetaDef, aA as PluginConfigContext, aB as PluginDbContext, aC as PluginEventContext, aD as PluginHttpContext, aE as PluginJobContext, aF as PluginKvContext, aG as PluginLogger, aH as PluginNetContext, aI as PluginRouteContext, aJ as PluginRouteOptions, aK as PluginSecretContext, aL as PluginSetup, aM as PrintContext, aN as PrintModel, aO as PublishedFormVersion, aP as RemoteValidatorContext, aQ as RemoteValidatorDef, aR as ResultPage, aS as RouteHandler, aT as RunOutcome, aU as RuntimeContext, aV as ScannerDef, aW as ServerContext, aX as SigningProviderDef, aY as SqlRow, aZ as SqlTag, a_ as SqlValue, a$ as StepContext, b0 as StepId, b1 as StepResult, b2 as StorageAdapterDef, b3 as StorageDriver, b4 as SubmissionCondition, b5 as SubmissionDetail, b6 as SubmissionListItem, b7 as SubmissionPatch, b8 as SubmissionQuery, b9 as SubmissionQueryField, ba as SubmissionSummary, bb as SubmissionsFacade, bc as TaskRecord, bd as TaskSpec, be as TotpConfirmation, bf as TotpEnrollment, bg as TotpProvider, bh as TotpSessionProof, bi as UploadApi, bj as ValidateContext, bk as ValidatorDef, bl as WidgetQueryContext, bm as WorkflowDefinition, bn as WorkflowStep, bo as WorkflowStepDef, bp as WorkflowTransition, bq as WorkflowTriggerDef, br as defineBlock, bs as defineBuilder, bt as defineDataSource, bu as defineFieldType, bv as defineFunction, bw as definePrint, bx as defineRemoteValidator, by as defineRuntime, bz as defineServer, bA as defineValidator } from './client-lEiKuAlX.js';
import { Text } from '@wrongform/schema';
export { BlockFragment, FieldNode, FileRef, FormSchema, FormValues, Option, Text } from '@wrongform/schema';
export { ContributionIssue, ExprCallContext, ExprFunctionDef, ExprFunctionSignature, ExprType, ExprValue, FieldValidationContext, NodeState, standardFunctions } from '@wrongform/engine';
import '@oxog/vld';

type PluginTrust = 'core' | 'platform';
type PluginEntry = 'server' | 'runtime' | 'builder' | 'print';
type PluginConfigScope = 'platform' | 'tenant' | 'both';
type PluginContribution = 'fields' | 'validators' | 'functions' | 'dataSources' | 'remoteValidators' | 'blocks' | 'templates' | 'storage' | 'antivirus' | 'pdfRenderers' | 'pdfElements' | 'exports' | 'notifyChannels' | 'aiProviders' | 'aiTools' | 'authProviders' | 'kmsProviders' | 'workflowSteps' | 'workflowTriggers' | 'paymentProviders' | 'signingProviders' | 'locales' | 'adminPages' | 'inboxActions' | 'dashboardWidgets' | 'builderPanels' | 'builderLints' | 'httpRoutes' | 'jobs';
type PluginPermission = `hooks:${HookName}` | `events:subscribe:${string}` | `network:${string}` | 'storage:own' | 'forms:read' | 'submissions:read' | 'submissions:write' | 'files:read' | 'files:write' | 'documents:generate' | 'notify:send' | 'ai:invoke' | 'http:routes' | 'jobs' | 'secrets' | 'tenants:iterate' | 'identity:passwords' | 'identity:totp' | 'identity:magic-links';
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
export { ContributionIssue, ExprCallContext, ExprFunctionDef, ExprFunctionSignature, ExprType, ExprValue, FieldValidationContext, NodeState, standardFunctions } from '@wrongform/engine';
export { A as AddressFormatDef, B as BlockDef, q as BuilderContext, r as BuilderLintDef, s as BuilderPanelDef, C as ClientComponent, t as DataSourceContext, u as DataSourceDef, L as FieldRendererProps, M as FieldTypeDef, N as FieldValidateContext, R as FormContributionRegistries, a9 as LocaleRegistry, af as NamedComponentRegistry, ag as NamedContribution, ar as PaymentIntent, av as PdfElementMetadata, az as PhoneMetaDef, aL as PluginSetup, aM as PrintContext, aN as PrintModel, aP as RemoteValidatorContext, aQ as RemoteValidatorDef, aU as RuntimeContext, bi as UploadApi, bj as ValidateContext, bk as ValidatorDef, V as VldSchema, br as defineBlock, bs as defineBuilder, bt as defineDataSource, bu as defineFieldType, bv as defineFunction, bw as definePrint, bx as defineRemoteValidator, by as defineRuntime, bA as defineValidator } from './client-lEiKuAlX.js';
export { BlockFragment, FieldNode, FileRef, FormSchema, FormValues, Option, Text } from '@wrongform/schema';
import '@oxog/vld';
```

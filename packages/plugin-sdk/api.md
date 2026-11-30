# Plugin SDK public API

Bu dosya `pnpm sdk:api` ile üretilir.

## `@wrongform/plugin-sdk`

```ts
import { H as HookName, V as VldSchema } from './client-CowKUN6F.js';
export { A as AddressFormatDef, a as AdminPageDef, b as AiChatRequest, c as AiChunk, d as AiContentPart, e as AiFacade, f as AiFeature, g as AiMessage, h as AiModelInfo, i as AiProviderDef, j as AiToolCall, k as AiToolContext, l as AiToolDef, m as AiToolSpec, n as AssigneeSpec, o as AuthProviderDef, p as AuthRouteRegistrar, B as BlockDef, q as BuilderContext, r as BuilderLintDef, s as BuilderPanelDef, C as ClientComponent, D as DashboardWidgetDef, t as DataSourceContext, u as DataSourceDef, v as DocumentsFacade, E as EnqueueJobOptions, w as EventData, x as EventEnvelope, y as EventHandler, z as EventHandlerContext, F as EventSubject, G as ExportColumn, I as ExportFile, J as ExportFormatDef, K as ExportRow, L as FieldRendererProps, M as FieldTypeDef, N as FieldValidateContext, O as FileInfo, P as FileOwner, Q as FilesFacade, R as FormContributionRegistries, S as FormSummary, T as FormTemplateDef, U as FormsFacade, W as HookActor, X as HookContext, Y as HookHandler, Z as HookInput, _ as HookInvocation, $ as HookIssue, a0 as HookMap, a1 as HookOptions, a2 as HookOutput, a3 as HttpMethod, a4 as InboxActionDef, a5 as JobContext, a6 as JobDefinitionOptions, a7 as JobHandler, a8 as KmsProviderDef, a9 as LocaleRegistry, aa as Margins, ab as NamedComponentRegistry, ac as NamedContribution, ad as NotifyChannelDef, ae as NotifyContext, af as NotifyFacade, ag as NotifyMessage, ah as NotifyResult, ai as PageOptions, aj as PaperOrientation, ak as PaperSize, al as PaymentIntent, am as PaymentIntentInput, an as PaymentProviderDef, ao as PdfElementDef, ap as PdfElementMetadata, aq as PdfRect, ar as PdfRenderInput, as as PdfRendererDef, at as PhoneMetaDef, au as PluginConfigContext, av as PluginDbContext, aw as PluginEventContext, ax as PluginHttpContext, ay as PluginJobContext, az as PluginKvContext, aA as PluginLogger, aB as PluginNetContext, aC as PluginRouteContext, aD as PluginRouteOptions, aE as PluginSecretContext, aF as PluginSetup, aG as PrintContext, aH as PrintModel, aI as PublishedFormVersion, aJ as RemoteValidatorContext, aK as RemoteValidatorDef, aL as ResultPage, aM as RouteHandler, aN as RunOutcome, aO as RuntimeContext, aP as ScannerDef, aQ as ServerContext, aR as SigningProviderDef, aS as SqlRow, aT as SqlTag, aU as SqlValue, aV as StepContext, aW as StepId, aX as StepResult, aY as StorageAdapterDef, aZ as StorageDriver, a_ as SubmissionCondition, a$ as SubmissionDetail, b0 as SubmissionListItem, b1 as SubmissionPatch, b2 as SubmissionQuery, b3 as SubmissionQueryField, b4 as SubmissionSummary, b5 as SubmissionsFacade, b6 as TaskRecord, b7 as TaskSpec, b8 as UploadApi, b9 as ValidateContext, ba as ValidatorDef, bb as WidgetQueryContext, bc as WorkflowDefinition, bd as WorkflowStep, be as WorkflowStepDef, bf as WorkflowTransition, bg as WorkflowTriggerDef, bh as defineBlock, bi as defineBuilder, bj as defineDataSource, bk as defineFieldType, bl as defineFunction, bm as definePrint, bn as defineRemoteValidator, bo as defineRuntime, bp as defineServer, bq as defineValidator } from './client-CowKUN6F.js';
import { Text } from '@wrongform/schema';
export { BlockFragment, FieldNode, FileRef, FormSchema, FormValues, Option, Text } from '@wrongform/schema';
export { ContributionIssue, ExprCallContext, ExprFunctionDef, ExprFunctionSignature, ExprType, ExprValue, FieldValidationContext, NodeState, standardFunctions } from '@wrongform/engine';
import '@oxog/vld';

type PluginTrust = 'core' | 'platform';
type PluginEntry = 'server' | 'runtime' | 'builder' | 'print';
type PluginConfigScope = 'platform' | 'tenant' | 'both';
type PluginContribution = 'fields' | 'validators' | 'functions' | 'dataSources' | 'remoteValidators' | 'blocks' | 'templates' | 'storage' | 'antivirus' | 'pdfRenderers' | 'pdfElements' | 'exports' | 'notifyChannels' | 'aiProviders' | 'aiTools' | 'authProviders' | 'kmsProviders' | 'workflowSteps' | 'workflowTriggers' | 'paymentProviders' | 'signingProviders' | 'locales' | 'adminPages' | 'inboxActions' | 'dashboardWidgets' | 'builderPanels' | 'builderLints' | 'httpRoutes' | 'jobs';
type PluginPermission = `hooks:${HookName}` | `events:subscribe:${string}` | `network:${string}` | 'storage:own' | 'forms:read' | 'submissions:read' | 'submissions:write' | 'files:read' | 'files:write' | 'documents:generate' | 'notify:send' | 'ai:invoke' | 'http:routes' | 'jobs' | 'secrets' | 'tenants:iterate';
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
export { A as AddressFormatDef, B as BlockDef, q as BuilderContext, r as BuilderLintDef, s as BuilderPanelDef, C as ClientComponent, t as DataSourceContext, u as DataSourceDef, L as FieldRendererProps, M as FieldTypeDef, N as FieldValidateContext, R as FormContributionRegistries, a9 as LocaleRegistry, ab as NamedComponentRegistry, ac as NamedContribution, al as PaymentIntent, ap as PdfElementMetadata, at as PhoneMetaDef, aF as PluginSetup, aG as PrintContext, aH as PrintModel, aJ as RemoteValidatorContext, aK as RemoteValidatorDef, aO as RuntimeContext, b8 as UploadApi, b9 as ValidateContext, ba as ValidatorDef, V as VldSchema, bh as defineBlock, bi as defineBuilder, bj as defineDataSource, bk as defineFieldType, bl as defineFunction, bm as definePrint, bn as defineRemoteValidator, bo as defineRuntime, bq as defineValidator } from './client-CowKUN6F.js';
export { BlockFragment, FieldNode, FileRef, FormSchema, FormValues, Option, Text } from '@wrongform/schema';
import '@oxog/vld';
```

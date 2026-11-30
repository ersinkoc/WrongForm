# Plugin SDK public API

Bu dosya `pnpm sdk:api` ile üretilir.

## `@wrongform/plugin-sdk`

```ts
import { H as HookName, V as VldSchema } from './client-DV4tf2cm.js';
export { A as AddressFormatDef, a as AdminPageDef, b as AiChatRequest, c as AiChunk, d as AiContentPart, e as AiFacade, f as AiFeature, g as AiMessage, h as AiModelInfo, i as AiProviderDef, j as AiToolCall, k as AiToolContext, l as AiToolDef, m as AiToolSpec, n as AssigneeSpec, o as AuthProviderDef, p as AuthRouteRegistrar, B as BlockDef, q as BuilderContext, r as BuilderLintDef, s as BuilderPanelDef, C as ClientComponent, D as DashboardWidgetDef, t as DataSourceContext, u as DataSourceDef, v as DocumentsFacade, E as EnqueueJobOptions, w as EventData, x as EventEnvelope, y as EventHandler, z as EventHandlerContext, F as EventSubject, G as ExportColumn, I as ExportFile, J as ExportFormatDef, K as ExportRow, L as FieldRendererProps, M as FieldTypeDef, N as FieldValidateContext, O as FileInfo, P as FileOwner, Q as FilesFacade, R as FormContributionRegistries, S as FormSummary, T as FormTemplateDef, U as FormsFacade, W as HookActor, X as HookContext, Y as HookHandler, Z as HookInput, _ as HookInvocation, $ as HookIssue, a0 as HookMap, a1 as HookOptions, a2 as HookOutput, a3 as HttpMethod, a4 as InboxActionDef, a5 as JobContext, a6 as JobDefinitionOptions, a7 as JobHandler, a8 as KmsProviderDef, a9 as LocaleRegistry, aa as Margins, ab as NamedComponentRegistry, ac as NamedContribution, ad as NotifyChannelDef, ae as NotifyContext, af as NotifyFacade, ag as NotifyMessage, ah as NotifyResult, ai as PageOptions, aj as PaperOrientation, ak as PaperSize, al as PasswordCredentials, am as PasswordVerifier, an as PaymentIntent, ao as PaymentIntentInput, ap as PaymentProviderDef, aq as PdfElementDef, ar as PdfElementMetadata, as as PdfRect, at as PdfRenderInput, au as PdfRendererDef, av as PhoneMetaDef, aw as PluginConfigContext, ax as PluginDbContext, ay as PluginEventContext, az as PluginHttpContext, aA as PluginJobContext, aB as PluginKvContext, aC as PluginLogger, aD as PluginNetContext, aE as PluginRouteContext, aF as PluginRouteOptions, aG as PluginSecretContext, aH as PluginSetup, aI as PrintContext, aJ as PrintModel, aK as PublishedFormVersion, aL as RemoteValidatorContext, aM as RemoteValidatorDef, aN as ResultPage, aO as RouteHandler, aP as RunOutcome, aQ as RuntimeContext, aR as ScannerDef, aS as ServerContext, aT as SigningProviderDef, aU as SqlRow, aV as SqlTag, aW as SqlValue, aX as StepContext, aY as StepId, aZ as StepResult, a_ as StorageAdapterDef, a$ as StorageDriver, b0 as SubmissionCondition, b1 as SubmissionDetail, b2 as SubmissionListItem, b3 as SubmissionPatch, b4 as SubmissionQuery, b5 as SubmissionQueryField, b6 as SubmissionSummary, b7 as SubmissionsFacade, b8 as TaskRecord, b9 as TaskSpec, ba as TotpConfirmation, bb as TotpEnrollment, bc as TotpProvider, bd as TotpSessionProof, be as UploadApi, bf as ValidateContext, bg as ValidatorDef, bh as WidgetQueryContext, bi as WorkflowDefinition, bj as WorkflowStep, bk as WorkflowStepDef, bl as WorkflowTransition, bm as WorkflowTriggerDef, bn as defineBlock, bo as defineBuilder, bp as defineDataSource, bq as defineFieldType, br as defineFunction, bs as definePrint, bt as defineRemoteValidator, bu as defineRuntime, bv as defineServer, bw as defineValidator } from './client-DV4tf2cm.js';
import { Text } from '@wrongform/schema';
export { BlockFragment, FieldNode, FileRef, FormSchema, FormValues, Option, Text } from '@wrongform/schema';
export { ContributionIssue, ExprCallContext, ExprFunctionDef, ExprFunctionSignature, ExprType, ExprValue, FieldValidationContext, NodeState, standardFunctions } from '@wrongform/engine';
import '@oxog/vld';

type PluginTrust = 'core' | 'platform';
type PluginEntry = 'server' | 'runtime' | 'builder' | 'print';
type PluginConfigScope = 'platform' | 'tenant' | 'both';
type PluginContribution = 'fields' | 'validators' | 'functions' | 'dataSources' | 'remoteValidators' | 'blocks' | 'templates' | 'storage' | 'antivirus' | 'pdfRenderers' | 'pdfElements' | 'exports' | 'notifyChannels' | 'aiProviders' | 'aiTools' | 'authProviders' | 'kmsProviders' | 'workflowSteps' | 'workflowTriggers' | 'paymentProviders' | 'signingProviders' | 'locales' | 'adminPages' | 'inboxActions' | 'dashboardWidgets' | 'builderPanels' | 'builderLints' | 'httpRoutes' | 'jobs';
type PluginPermission = `hooks:${HookName}` | `events:subscribe:${string}` | `network:${string}` | 'storage:own' | 'forms:read' | 'submissions:read' | 'submissions:write' | 'files:read' | 'files:write' | 'documents:generate' | 'notify:send' | 'ai:invoke' | 'http:routes' | 'jobs' | 'secrets' | 'tenants:iterate' | 'identity:passwords' | 'identity:totp';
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
export { A as AddressFormatDef, B as BlockDef, q as BuilderContext, r as BuilderLintDef, s as BuilderPanelDef, C as ClientComponent, t as DataSourceContext, u as DataSourceDef, L as FieldRendererProps, M as FieldTypeDef, N as FieldValidateContext, R as FormContributionRegistries, a9 as LocaleRegistry, ab as NamedComponentRegistry, ac as NamedContribution, an as PaymentIntent, ar as PdfElementMetadata, av as PhoneMetaDef, aH as PluginSetup, aI as PrintContext, aJ as PrintModel, aL as RemoteValidatorContext, aM as RemoteValidatorDef, aQ as RuntimeContext, be as UploadApi, bf as ValidateContext, bg as ValidatorDef, V as VldSchema, bn as defineBlock, bo as defineBuilder, bp as defineDataSource, bq as defineFieldType, br as defineFunction, bs as definePrint, bt as defineRemoteValidator, bu as defineRuntime, bw as defineValidator } from './client-DV4tf2cm.js';
export { BlockFragment, FieldNode, FileRef, FormSchema, FormValues, Option, Text } from '@wrongform/schema';
import '@oxog/vld';
```

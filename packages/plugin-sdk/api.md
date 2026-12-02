# Plugin SDK public API

Bu dosya `pnpm sdk:api` ile üretilir.

## `@wrongform/plugin-sdk`

```ts
import { H as HookName, V as VldSchema } from './client-nid3hqm4.js';
export { A as AddressFormatDef, a as AdminPageDef, b as AiChatRequest, c as AiChunk, d as AiContentPart, e as AiFacade, f as AiFeature, g as AiMessage, h as AiModelInfo, i as AiProviderDef, j as AiToolCall, k as AiToolContext, l as AiToolDef, m as AiToolSpec, n as AssigneeSpec, o as AuthProviderDef, p as AuthRouteRegistrar, B as BlockDef, q as BuilderContext, r as BuilderLintDef, s as BuilderPanelDef, C as ClientComponent, D as DashboardWidgetDef, t as DataSourceContext, u as DataSourceDef, v as DocumentsFacade, E as EnqueueJobOptions, w as EventData, x as EventEnvelope, y as EventHandler, z as EventHandlerContext, F as EventSubject, G as ExportColumn, I as ExportFile, J as ExportFormatDef, K as ExportRow, L as FieldCheckIssue, M as FieldRendererProps, N as FieldTypeDef, O as FieldValidateContext, P as FileInfo, Q as FileOwner, R as FilesFacade, S as FormContributionRegistries, T as FormSummary, U as FormTemplateDef, W as FormsFacade, X as HookActor, Y as HookContext, Z as HookHandler, _ as HookInput, $ as HookInvocation, a0 as HookIssue, a1 as HookMap, a2 as HookOptions, a3 as HookOutput, a4 as HttpMethod, a5 as InboxActionDef, a6 as JobContext, a7 as JobDefinitionOptions, a8 as JobHandler, a9 as KmsProviderDef, aa as LocaleRegistry, ab as MagicLinkIdentity, ac as MagicLinkOrigin, ad as MagicLinkProvider, ae as MagicLinkSession, af as Margins, ag as NamedComponentRegistry, ah as NamedContribution, ai as NotifyChannelDef, aj as NotifyContext, ak as NotifyFacade, al as NotifyMessage, am as NotifyResult, an as PageOptions, ao as PaperOrientation, ap as PaperSize, aq as PasswordCredentials, ar as PasswordVerifier, as as PaymentIntent, at as PaymentIntentInput, au as PaymentProviderDef, av as PdfElementDef, aw as PdfElementMetadata, ax as PdfRect, ay as PdfRenderInput, az as PdfRendererDef, aA as PhoneMetaDef, aB as PluginAuditContext, aC as PluginConfigContext, aD as PluginDbContext, aE as PluginEventContext, aF as PluginHttpContext, aG as PluginJobContext, aH as PluginKvContext, aI as PluginLogger, aJ as PluginNetContext, aK as PluginRouteContext, aL as PluginRouteOptions, aM as PluginSecretContext, aN as PluginSetup, aO as PrintContext, aP as PrintModel, aQ as PublishedFormVersion, aR as RemoteValidatorContext, aS as RemoteValidatorDef, aT as ResultPage, aU as RouteHandler, aV as RunOutcome, aW as RuntimeContext, aX as ScannerDef, aY as ServerContext, aZ as SigningProviderDef, a_ as SqlRow, a$ as SqlTag, b0 as SqlValue, b1 as StepContext, b2 as StepId, b3 as StepResult, b4 as StorageAdapterDef, b5 as StorageDriver, b6 as SubmissionCondition, b7 as SubmissionDetail, b8 as SubmissionListItem, b9 as SubmissionPatch, ba as SubmissionQuery, bb as SubmissionQueryField, bc as SubmissionSummary, bd as SubmissionsFacade, be as TaskRecord, bf as TaskSpec, bg as TotpConfirmation, bh as TotpEnrollment, bi as TotpProvider, bj as TotpSessionProof, bk as UploadApi, bl as ValidateContext, bm as ValidatorDef, bn as WidgetQueryContext, bo as WorkflowDefinition, bp as WorkflowStep, bq as WorkflowStepDef, br as WorkflowTransition, bs as WorkflowTriggerDef, bt as defineBlock, bu as defineBuilder, bv as defineDataSource, bw as defineFieldType, bx as defineFunction, by as definePrint, bz as defineRemoteValidator, bA as defineRuntime, bB as defineServer, bC as defineValidator } from './client-nid3hqm4.js';
import { Text } from '@wrongform/schema';
export { BlockFragment, FieldNode, FileRef, FormSchema, FormValues, LocaleFieldData, Money, Option, RegisteredPhoneMetadata, Text, currencyFractionDigits, localeFieldData, moneySchema, optionSchema, phoneMetadata, repeatPropsSchema, resolveText, sectionPropsSchema, textSchema } from '@wrongform/schema';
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

export { HookName, VldSchema, definePlugin };
export type { PluginConfigScope, PluginContribution, PluginEntry, PluginManifest, PluginPermission, PluginSecretDefinition, PluginTrust };
```

## `@wrongform/plugin-sdk/client`

```ts
export { ContributionIssue, ExprCallContext, ExprFunctionDef, ExprFunctionSignature, ExprType, ExprValue, FieldData, FieldValidationContext, NodeState, matchSafePattern, standardFunctions } from '@wrongform/engine';
export { BlockFragment, FieldNode, FileRef, FormSchema, FormValues, LocaleFieldData, Money, Option, RegisteredPhoneMetadata, Text, currencyFractionDigits, localeFieldData, moneySchema, optionSchema, phoneMetadata, repeatPropsSchema, resolveText, sectionPropsSchema, textSchema } from '@wrongform/schema';
export { A as AddressFormatDef, B as BlockDef, q as BuilderContext, r as BuilderLintDef, s as BuilderPanelDef, C as ClientComponent, t as DataSourceContext, u as DataSourceDef, L as FieldCheckIssue, M as FieldRendererProps, N as FieldTypeDef, O as FieldValidateContext, S as FormContributionRegistries, aa as LocaleRegistry, ag as NamedComponentRegistry, ah as NamedContribution, as as PaymentIntent, aw as PdfElementMetadata, aA as PhoneMetaDef, aN as PluginSetup, aO as PrintContext, aP as PrintModel, aR as RemoteValidatorContext, aS as RemoteValidatorDef, aW as RuntimeContext, bk as UploadApi, bl as ValidateContext, bm as ValidatorDef, V as VldSchema, bt as defineBlock, bu as defineBuilder, bv as defineDataSource, bw as defineFieldType, bx as defineFunction, by as definePrint, bz as defineRemoteValidator, bA as defineRuntime, bC as defineValidator } from './client-nid3hqm4.js';
import '@oxog/vld';
```

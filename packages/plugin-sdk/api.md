# Plugin SDK public API

Bu dosya `pnpm sdk:api` ile üretilir.

## `@wrongform/plugin-sdk`

```ts
import { FormSchema, FormValues, Text } from '@wrongform/schema';
export { BlockFragment, FieldNode, FileRef, FormSchema, FormValues, Option, Text } from '@wrongform/schema';
import { VldSchema, FormContributionRegistries, ContributionRegistry, LocaleRegistry, PluginSetup } from './client.js';
export { AddressFormatDef, BlockDef, BuilderContext, ClientComponent, DataSourceContext, DataSourceDef, FieldRendererProps, FieldTypeDef, FieldValidateContext, NamedContribution, PhoneMetaDef, PrintContext, RemoteValidatorContext, RemoteValidatorDef, RuntimeContext, UploadApi, ValidateContext, ValidatorDef, defineBlock, defineBuilder, defineDataSource, defineFieldType, defineFunction, definePrint, defineRemoteValidator, defineRuntime, defineValidator } from './client.js';
import { v } from '@oxog/vld';
export { ContributionIssue, ExprCallContext, ExprFunctionDef, ExprFunctionSignature, ExprType, ExprValue, FieldValidationContext, NodeState } from '@wrongform/engine';

type Data = Readonly<Record<string, unknown>>;
type Definition<Input, Write extends keyof Input = never> = {
    readonly input: Readonly<Input>;
    readonly output: Readonly<Partial<Pick<Input, Write>>>;
};
interface HookIssue {
    readonly code: string;
    readonly path: readonly (string | number)[];
    readonly message?: string;
    readonly messageKey?: string;
    readonly severity?: 'error' | 'warning';
}
type HookActor = {
    readonly kind: 'user' | 'respondent' | 'apiKey' | 'plugin';
    readonly id: string;
} | {
    readonly kind: 'system';
    readonly id?: string;
};
type SessionRequest = Readonly<{
    ip: string;
    country?: string;
    userAgent?: string;
}>;
type SubmissionValidation = {
    schema: FormSchema;
    values: Readonly<FormValues>;
    session: Data;
};
interface HookMap {
    'form.ops.beforeApply': Definition<{
        form: Data;
        ops: readonly Data[];
        actor: HookActor;
    }, 'ops'>;
    'form.beforePublish': Definition<{
        form: Data;
        schema: FormSchema;
        issues: readonly HookIssue[];
    }, 'issues'>;
    'runtime.bootstrap': Definition<{
        form: Data;
        version: Data;
        link: Data;
        payload: Data;
    }, 'payload'>;
    'session.beforeStart': Definition<{
        link: Data;
        request: SessionRequest;
    }>;
    'submission.beforeValidate': Definition<SubmissionValidation, 'values'>;
    'submission.validate': Definition<SubmissionValidation & {
        issues: readonly HookIssue[];
    }, 'issues'>;
    'submission.beforeSave': Definition<{
        submission: Data;
    }, 'submission'>;
    'submission.beforeStatusChange': Definition<{
        submission: Data;
        from: string;
        to: string;
        actor: HookActor;
    }>;
    'file.beforeAccept': Definition<{
        file: Data;
        owner: Data;
        sniffedMime: string;
        action?: 'accept' | 'quarantine' | 'reject';
        reason?: string;
    }, 'action' | 'reason'>;
    'export.row': Definition<{
        form: Data;
        columns: readonly Data[];
        row: readonly unknown[];
    }, 'row'>;
    'webhook.beforeDeliver': Definition<{
        webhook: Data;
        event: Data;
        payload: Data;
    }, 'payload'>;
    'notify.beforeSend': Definition<{
        channel: Data;
        message: Data;
    }, 'message'>;
    'http.csp': Definition<{
        surface: 'admin' | 'runtime';
        directives: Readonly<Record<string, readonly string[]>>;
    }, 'directives'>;
    'document.beforeRender': Definition<{
        submission: Data;
        template: Data;
        model: Data;
    }, 'model'>;
    'document.afterRender': Definition<{
        document: Data;
        bytes: Uint8Array;
    }, 'bytes'>;
    'ai.beforeRequest': Definition<{
        feature: string;
        request: Data;
    }, 'request'>;
    'ai.afterResponse': Definition<{
        feature: string;
        request: Data;
        response: Data;
    }, 'response'>;
    'workflow.beforeTransition': Definition<{
        run: Data;
        step: Data;
        transition: Data;
        actor: HookActor;
    }>;
    'auth.beforeLogin': Definition<{
        user: Data;
        method: string;
        request: SessionRequest;
    }>;
    'audit.redact': Definition<{
        entry: Data;
    }, 'entry'>;
}
type HookName = keyof HookMap;
type HookInput<Name extends HookName> = HookMap[Name]['input'];
type OutputByHook = {
    [Name in HookName]: keyof HookMap[Name]['output'] extends never ? void : HookMap[Name]['output'] | void;
};
type HookOutput<Name extends HookName> = OutputByHook[Name];
interface HookInvocation {
    readonly tenantId: string | null;
    readonly requestId?: string;
}
interface HookContext extends HookInvocation {
    readonly signal: AbortSignal;
    veto(code: `${string}.${string}`, message: string): never;
}
type HookHandler<Name extends HookName> = (input: HookInput<Name>, context: HookContext) => HookOutput<Name> | Promise<HookOutput<Name>>;
interface HookOptions {
    readonly priority?: number;
}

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

interface EventSubject {
    readonly type: string;
    readonly id: string;
}
interface EventEnvelope<Data = unknown> {
    readonly id: string;
    readonly type: string;
    readonly version: number;
    readonly tenantId: string | null;
    readonly occurredAt: string;
    readonly actor: {
        readonly type: 'user' | 'respondent' | 'apiKey' | 'system' | 'plugin';
        readonly id: string | null;
    };
    readonly subject: EventSubject;
    readonly data: Data;
    readonly correlationId: string;
    readonly causationId?: string;
}
type EventData = null | boolean | number | string | readonly EventData[] | {
    readonly [key: string]: EventData;
};
interface EventHandlerContext {
    readonly tenantId: string | null;
    readonly now: Date;
    readonly signal: AbortSignal;
}
type EventHandler = (event: EventEnvelope, context: EventHandlerContext) => void | Promise<void>;
interface PluginEventContext {
    on(pattern: string, handler: EventHandler, options: {
        readonly consumer: string;
    }): void;
    define(name: string, version: number, schema: v.Schema<unknown, unknown, unknown>): void;
    emit(name: string, data: unknown, options: {
        readonly subject: EventSubject;
        readonly tenantId?: string;
    }): Promise<void>;
}

type AiFeature = 'builder.generate' | 'builder.edit' | 'builder.chat' | 'builder.rule' | 'builder.lint' | 'builder.translate' | 'digitize' | 'template.generate' | 'submission.extract' | 'submission.summarize' | 'submission.classify' | 'data.ask';
type AiContentPart = {
    readonly type: 'text';
    readonly text: string;
} | {
    readonly type: 'image';
    readonly mime: 'image/png' | 'image/jpeg' | 'image/webp';
    readonly data: Uint8Array;
};
interface AiToolCall {
    readonly id: string;
    readonly name: string;
    readonly input: EventData;
}
type AiMessage = {
    readonly role: 'system' | 'user';
    readonly content: string | readonly AiContentPart[];
} | {
    readonly role: 'assistant';
    readonly content: string | readonly AiContentPart[];
    readonly toolCalls?: readonly AiToolCall[];
} | {
    readonly role: 'tool';
    readonly toolCallId: string;
    readonly content: string;
};
interface AiToolSpec {
    readonly name: string;
    readonly description: string;
    readonly inputSchema: Readonly<Record<string, unknown>>;
}
interface AiChatRequest {
    readonly feature: AiFeature;
    readonly messages: readonly AiMessage[];
    readonly tools?: readonly AiToolSpec[];
    readonly toolChoice?: 'auto' | {
        readonly name: string;
    };
    readonly responseFormat?: {
        readonly type: 'json_schema';
        readonly schema: Readonly<Record<string, unknown>>;
    };
    readonly maxOutputTokens?: number;
    readonly stream: boolean;
    readonly signal?: AbortSignal;
}
type AiChunk = {
    readonly type: 'text';
    readonly delta: string;
} | {
    readonly type: 'toolCall';
    readonly id: string;
    readonly name?: string;
    readonly inputDelta: string;
} | {
    readonly type: 'usage';
    readonly inputTokens: number;
    readonly outputTokens: number;
} | {
    readonly type: 'done';
};
interface AiModelInfo {
    readonly id: string;
    readonly contextTokens: number;
    readonly vision: boolean;
    readonly tools: boolean;
    readonly jsonSchema: boolean;
    readonly local: boolean;
}
interface AiProviderDef<Config = unknown> {
    readonly name: string;
    readonly configSchema: VldSchema<Config>;
    listModels(config: NoInfer<Config>): Promise<readonly AiModelInfo[]>;
    chat(config: NoInfer<Config>, request: AiChatRequest & {
        readonly model: string;
    }): AsyncIterable<AiChunk>;
}
interface AiFacade {
    chat(request: AiChatRequest): AsyncIterable<AiChunk>;
}

interface PluginConfigContext<Config = unknown> {
    platform(): Config;
    forTenant(tenantId: string): Promise<Config>;
}

interface PageOptions {
    readonly cursor?: string;
    readonly limit?: number;
}
interface ResultPage<Item> {
    readonly items: readonly Item[];
    readonly nextCursor: string | null;
}
interface FormSummary {
    readonly id: string;
    readonly workspaceId: string;
    readonly slug: string;
    readonly title: string;
    readonly status: 'draft' | 'published' | 'closed' | 'archived';
    readonly currentVersionId: string | null;
}
interface PublishedFormVersion {
    readonly id: string;
    readonly formId: string;
    readonly version: number;
    readonly schema: FormSchema;
    readonly schemaHash: string;
    readonly publishedAt: string;
}
interface FormsFacade {
    get(formId: string): Promise<FormSummary>;
    list(options?: PageOptions & {
        readonly workspaceId?: string;
    }): Promise<ResultPage<FormSummary>>;
    getVersion(formId: string, versionId: string): Promise<PublishedFormVersion>;
}
type SubmissionQueryField = 'number' | 'status' | 'createdAt' | 'updatedAt' | 'assignee' | 'tags' | 'respondentEmail' | 'version' | `values.${string}` | `meta.${'locale' | 'country' | 'device' | 'source'}`;
type SubmissionCondition = {
    readonly and: readonly SubmissionCondition[];
} | {
    readonly or: readonly SubmissionCondition[];
} | {
    readonly not: SubmissionCondition;
} | {
    readonly field: SubmissionQueryField;
    readonly op: 'eq' | 'neq' | 'lt' | 'lte' | 'gt' | 'gte' | 'in' | 'contains' | 'startsWith' | 'isEmpty' | 'isNotEmpty' | 'between';
    readonly value?: unknown;
};
interface SubmissionQuery {
    readonly filter?: SubmissionCondition;
    readonly sort?: readonly {
        readonly field: SubmissionQueryField;
        readonly dir: 'asc' | 'desc';
    }[];
    readonly columns?: readonly SubmissionQueryField[];
}
interface SubmissionSummary {
    readonly id: string;
    readonly formId: string;
    readonly formVersionId: string;
    readonly number: number;
    readonly status: string;
    readonly tags: readonly string[];
    readonly assigneeId: string | null;
    readonly createdAt: string;
    readonly updatedAt: string;
}
interface SubmissionDetail extends SubmissionSummary {
    readonly values: Readonly<FormValues>;
    readonly meta: Readonly<Record<string, EventData>>;
}
interface SubmissionListItem extends SubmissionSummary {
    readonly columns: Readonly<Partial<Record<SubmissionQueryField, EventData>>>;
}
interface SubmissionPatch {
    readonly values?: Readonly<FormValues>;
    readonly status?: string;
    readonly assigneeId?: string | null;
    readonly tags?: readonly string[];
}
interface SubmissionsFacade {
    get(submissionId: string): Promise<SubmissionDetail>;
    list(formId: string, options?: PageOptions & {
        readonly query?: SubmissionQuery;
    }): Promise<ResultPage<SubmissionListItem>>;
    update(submissionId: string, changes: SubmissionPatch): Promise<SubmissionDetail>;
    addNote(submissionId: string, text: string): Promise<void>;
}
interface InboxActionDef<Params = unknown> {
    readonly name: string;
    readonly label: Text;
    readonly icon: string;
    readonly permission: string;
    readonly scope: 'single' | 'bulk' | 'both';
    readonly paramsSchema?: VldSchema<Params>;
    run(input: {
        readonly submissionIds: readonly string[];
        readonly params: NoInfer<Params>;
    }, context: ServerContext): Promise<{
        readonly message?: Text;
    }>;
}
interface FileInfo {
    readonly id: string;
    readonly name: string;
    readonly mime: string;
    readonly size: number;
    readonly status: 'uploading' | 'quarantined' | 'clean' | 'rejected' | 'deleted';
}
interface FileOwner {
    readonly type: 'respondent_session' | 'submission' | 'theme' | 'template' | 'document' | 'export' | 'gdpr' | 'ai';
    readonly id: string;
}
interface FilesFacade {
    get(fileId: string): Promise<FileInfo>;
    open(fileId: string): Promise<ReadableStream<Uint8Array>>;
    downloadUrl(fileId: string): Promise<{
        readonly url: string;
        readonly expiresAt: string;
    }>;
    put(input: Omit<FileInfo, 'id' | 'status'> & {
        readonly owner: FileOwner;
        readonly body: ReadableStream<Uint8Array>;
    }): Promise<FileInfo>;
}
interface DocumentsFacade {
    generate(submissionId: string, options?: {
        readonly templateId?: string;
    }): Promise<{
        readonly jobId: string;
    }>;
}
interface NotifyMessage<Recipient = unknown> {
    readonly template: string;
    readonly locale: string;
    readonly data: Readonly<Record<string, unknown>>;
    readonly to: Recipient;
    readonly attachments?: readonly {
        readonly fileId: string;
    }[];
}
interface NotifyResult {
    readonly providerId?: string;
}
interface NotifyFacade {
    send(message: Omit<NotifyMessage, 'locale'> & {
        readonly locale?: string;
        readonly channel?: string;
    }): Promise<NotifyResult>;
}

type HttpMethod = 'GET' | 'HEAD' | 'POST' | 'PUT' | 'PATCH' | 'DELETE' | 'OPTIONS';
interface PluginRouteContext<Body = unknown> {
    readonly tenantId: string | null;
    readonly params: Readonly<Record<string, string>>;
    readonly body: Body;
    readonly signal: AbortSignal;
}
type RouteHandler<Body = unknown> = (request: Request, context: PluginRouteContext<Body>) => Response | Promise<Response>;
interface PluginRouteOptions<Body = unknown> {
    readonly auth: 'admin' | 'apiKey' | 'public';
    readonly permission?: string;
    readonly bodySchema?: VldSchema<Body>;
}
interface PluginHttpContext {
    route<Body = unknown>(method: HttpMethod, path: string, handler: RouteHandler<NoInfer<Body>>, options: PluginRouteOptions<Body>): void;
}
type AuthRouteRegistrar = PluginHttpContext;
interface AuthProviderDef<Config = unknown> {
    readonly name: string;
    readonly kind: 'primary' | 'mfa';
    readonly configSchema?: VldSchema<Config>;
    readonly routes: (registrar: AuthRouteRegistrar) => void;
    readonly loginUi?: string;
}
interface PluginNetContext {
    fetch(url: string, init?: RequestInit & {
        readonly timeoutMs?: number;
    }): Promise<Response>;
}
type SqlValue = EventData | Date | Uint8Array | bigint;
type SqlRow = Readonly<Record<string, unknown>>;
type SqlTag = (parts: TemplateStringsArray, ...values: readonly SqlValue[]) => Promise<readonly SqlRow[]>;
interface PluginDbContext {
    readonly sql: SqlTag;
    transaction<Result>(run: (sql: SqlTag) => Promise<Result>): Promise<Result>;
}
interface PluginLogger {
    debug(fields: Readonly<Record<string, unknown>>, message: string): void;
    info(fields: Readonly<Record<string, unknown>>, message: string): void;
    warn(fields: Readonly<Record<string, unknown>>, message: string): void;
    error(fields: Readonly<Record<string, unknown>>, message: string): void;
}

interface JobContext {
    readonly id: string;
    readonly tenantId: string | null;
    readonly now: Date;
    readonly signal: AbortSignal;
}
type JobHandler<Payload> = (payload: Payload, context: JobContext) => void | Promise<void>;
interface JobDefinitionOptions {
    readonly retryLimit?: number;
    readonly expireInSeconds?: number;
    readonly cron?: string;
}
interface EnqueueJobOptions {
    readonly startAfter?: Date;
    readonly singletonKey?: string;
}
interface PluginJobContext {
    define<Payload>(name: string, schema: v.Schema<Payload, unknown, unknown>, handler: JobHandler<Payload>, options?: JobDefinitionOptions): void;
    enqueue(name: string, payload: unknown, options?: EnqueueJobOptions): Promise<string>;
}

interface PluginKvContext {
    get<Value = unknown>(key: string): Promise<Value | null>;
    set(key: string, value: unknown, ttlSeconds?: number): Promise<void>;
    delete(key: string): Promise<void>;
}

interface PluginSecretContext {
    get(name: string, tenantId?: string): Promise<string | null>;
}

type ServerRegistration = Exclude<PluginContribution, keyof FormContributionRegistries | 'adminPages' | 'aiProviders' | 'authProviders' | 'builderPanels' | 'builderLints' | 'httpRoutes' | 'inboxActions' | 'jobs' | 'locales'>;
interface ServerContext<Config = unknown> extends Readonly<Record<ServerRegistration, ContributionRegistry>>, FormContributionRegistries {
    readonly plugin: {
        readonly id: string;
        readonly version: string;
    };
    readonly log: PluginLogger;
    readonly config: PluginConfigContext<Config>;
    readonly secrets: PluginSecretContext;
    readonly kv: PluginKvContext;
    readonly events: PluginEventContext;
    readonly jobs: PluginJobContext;
    readonly http: PluginHttpContext;
    readonly net: PluginNetContext;
    readonly db: PluginDbContext;
    readonly forms: FormsFacade;
    readonly submissions: SubmissionsFacade;
    readonly files: FilesFacade;
    readonly documents: DocumentsFacade;
    readonly notify: NotifyFacade;
    readonly ai: AiFacade;
    readonly aiProviders: {
        register<ProviderConfig>(definition: AiProviderDef<ProviderConfig>): void;
    };
    readonly inboxActions: {
        register<Params>(definition: InboxActionDef<Params>): void;
    };
    readonly authProviders: {
        register<ProviderConfig>(definition: AuthProviderDef<ProviderConfig>): void;
    };
    withTenant<Value>(tenantId: string, run: () => Value | Promise<Value>): Promise<Value>;
    readonly hooks: {
        on<Name extends HookName>(name: Name, handler: HookHandler<Name>, options?: HookOptions): void;
    };
    readonly locales: LocaleRegistry;
    readonly adminPages: {
        register<Definition extends {
            readonly id: string;
        }>(definition: Definition): void;
    };
    readonly services: {
        provide<Value>(name: string, implementation: Value): void;
        use<Value = unknown>(name: string): Value;
    };
    readonly lifecycle: {
        onStart(run: () => void | Promise<void>): void;
        onStop(run: () => void | Promise<void>): void;
    };
}
declare function defineServer<Config = unknown, Setup extends PluginSetup<ServerContext<Config>> = PluginSetup<ServerContext<Config>>>(setup: Setup): Setup;

export { ContributionRegistry, FormContributionRegistries, LocaleRegistry, PluginSetup, VldSchema, definePlugin, defineServer };
export type { AiChatRequest, AiChunk, AiContentPart, AiFacade, AiFeature, AiMessage, AiModelInfo, AiProviderDef, AiToolCall, AiToolSpec, AuthProviderDef, AuthRouteRegistrar, DocumentsFacade, EnqueueJobOptions, EventData, EventEnvelope, EventHandler, EventHandlerContext, EventSubject, FileInfo, FileOwner, FilesFacade, FormSummary, FormsFacade, HookActor, HookContext, HookHandler, HookInput, HookInvocation, HookIssue, HookMap, HookName, HookOptions, HookOutput, HttpMethod, InboxActionDef, JobContext, JobDefinitionOptions, JobHandler, NotifyFacade, NotifyMessage, NotifyResult, PageOptions, PluginConfigContext, PluginConfigScope, PluginContribution, PluginDbContext, PluginEntry, PluginEventContext, PluginHttpContext, PluginJobContext, PluginKvContext, PluginLogger, PluginManifest, PluginNetContext, PluginPermission, PluginRouteContext, PluginRouteOptions, PluginSecretContext, PluginSecretDefinition, PluginTrust, PublishedFormVersion, ResultPage, RouteHandler, ServerContext, SqlRow, SqlTag, SqlValue, SubmissionCondition, SubmissionDetail, SubmissionListItem, SubmissionPatch, SubmissionQuery, SubmissionQueryField, SubmissionSummary, SubmissionsFacade };
```

## `@wrongform/plugin-sdk/client`

```ts
import { ExprType, FieldValidationContext, ContributionIssue, ExprFunctionDef, NodeState } from '@wrongform/engine';
export { ContributionIssue, ExprCallContext, ExprFunctionDef, ExprFunctionSignature, ExprType, ExprValue, FieldValidationContext, NodeState } from '@wrongform/engine';
import { Text, BlockFragment, Node, FormSchema, Issue, FieldNode, Option, FileRef } from '@wrongform/schema';
export { BlockFragment, FieldNode, FileRef, FormSchema, FormValues, Option, Text } from '@wrongform/schema';
import { v } from '@oxog/vld';

type VldSchema<Value = unknown> = v.Schema<Value, unknown, unknown>;
type PluginSetup<Context> = (context: Context) => void | Promise<void>;
interface NamedContribution {
    readonly name: string;
}
interface ContributionRegistry {
    register<Definition extends NamedContribution>(definition: Definition): void;
}
type ClientComponent<Props> = (props: Props) => unknown;
interface AddressFormatDef {
    readonly country: string;
    readonly fields: readonly {
        readonly key: string;
        readonly label: Text;
        readonly required: boolean;
        readonly dataSource?: string;
        readonly pattern?: string;
    }[];
    readonly printTemplate: string;
}
interface PhoneMetaDef {
    readonly country: string;
    readonly callingCode: string;
    readonly nationalPattern: string;
    readonly example: string;
}
interface LocaleRegistry {
    registerMessages(locale: string, messages: Readonly<Record<string, string>>): void;
    registerAddressFormat(definition: AddressFormatDef): void;
    registerPhoneMeta(definition: PhoneMetaDef): void;
}

type FieldValidateContext = FieldValidationContext;
type ValidateContext = FieldValidationContext;
interface FieldDefinition<Props, Value> {
    readonly name: string;
    readonly version: number;
    readonly category: 'basic' | 'choice' | 'date' | 'media' | 'structure' | 'computed' | 'locale' | 'payment';
    readonly icon: string;
    readonly label: Text;
    readonly propsSchema: VldSchema<Props>;
    readonly defaultProps: NoInfer<Props>;
    readonly exprType: ExprType | ((props: Props) => ExprType);
    readonly normalize?: (raw: unknown, props: Props) => Value | null;
    readonly isEmpty?: (value: Value, props: Props) => boolean;
    readonly validate?: (value: Value, props: Props, context: FieldValidateContext) => readonly ContributionIssue[];
    readonly check?: (node: Node, schema: FormSchema) => readonly Issue[];
    readonly migrateProps?: (fromVersion: number, props: unknown) => Props;
    readonly pii?: boolean;
    readonly export?: {
        columns(node: FieldNode, props: Props): readonly {
            readonly suffix: string;
            readonly label: Text;
        }[];
        cells(value: Value | undefined, props: Props, locale: string): readonly (string | number | boolean | null)[];
    };
    readonly ai: {
        readonly description: string;
        readonly propsHint?: string;
        readonly examples?: readonly {
            readonly prompt: string;
            readonly props: Partial<Props>;
        }[];
    };
}
type FieldTypeDef<Props, Value> = FieldDefinition<Props, Value> & ({
    readonly kind: 'field';
    readonly valueSchema: (props: Props) => VldSchema<Value>;
} | {
    readonly kind: 'section' | 'repeat' | 'display';
    readonly valueSchema?: (props: Props) => VldSchema<Value>;
});
interface ValidatorDef<Params> {
    readonly name: string;
    readonly paramsSchema: VldSchema<Params>;
    readonly appliesTo: readonly ExprType[] | 'any';
    readonly validate: (value: unknown, params: NoInfer<Params>, context: ValidateContext) => ContributionIssue | null;
    readonly messageKey: string;
    readonly ai: {
        readonly description: string;
    };
}
interface DataSourceContext {
    readonly tenantId: string;
    readonly locale: string;
    readonly signal: AbortSignal;
}
type RemoteValidatorContext = DataSourceContext;
interface DataSourceDef<Params> {
    readonly name: string;
    readonly paramsSchema: VldSchema<Params>;
    readonly cacheTtlSeconds: number;
    readonly fetch: (params: NoInfer<Params>, context: DataSourceContext) => Promise<readonly Option[]>;
    readonly static?: boolean;
}
interface RemoteValidatorDef<Params> {
    readonly name: string;
    readonly paramsSchema: VldSchema<Params>;
    readonly timeoutMs: number;
    readonly cacheTtlSeconds: number;
    readonly run: (params: NoInfer<Params>, context: RemoteValidatorContext) => Promise<{
        readonly valid: boolean;
        readonly data?: Readonly<Record<string, unknown>>;
        readonly messageKey?: string;
    }>;
}
interface BlockDef {
    readonly name: string;
    readonly label: Text;
    readonly category: string;
    readonly fragment: BlockFragment;
    readonly ai: {
        readonly description: string;
    };
}
interface FormContributionRegistries {
    readonly fields: {
        register<Props, Value>(definition: FieldTypeDef<Props, Value>): void;
    };
    readonly validators: {
        register<Params>(definition: ValidatorDef<Params>): void;
    };
    readonly functions: {
        register(definition: ExprFunctionDef): void;
    };
    readonly dataSources: {
        register<Params>(definition: DataSourceDef<Params>): void;
    };
    readonly remoteValidators: {
        register<Params>(definition: RemoteValidatorDef<Params>): void;
    };
    readonly blocks: {
        register(definition: BlockDef): void;
    };
}
declare function defineFieldType<Props, Value>(definition: FieldTypeDef<Props, Value>): FieldTypeDef<Props, Value>;
declare function defineValidator<Params>(definition: ValidatorDef<Params>): ValidatorDef<Params>;
declare function defineFunction<const Definition extends ExprFunctionDef>(definition: Definition): Definition;
declare function defineDataSource<Params>(definition: DataSourceDef<Params>): DataSourceDef<Params>;
declare function defineRemoteValidator<Params>(definition: RemoteValidatorDef<Params>): RemoteValidatorDef<Params>;
declare function defineBlock<const Definition extends BlockDef>(definition: Definition): Definition;

interface UploadApi {
    upload(file: File, options?: {
        readonly signal?: AbortSignal;
        readonly onProgress?: (loaded: number, total: number) => void;
    }): Promise<FileRef>;
}
interface FieldRendererProps<Props, Value> {
    readonly node: FieldNode;
    readonly props: Props;
    readonly value: Value | null;
    readonly state: NodeState;
    readonly mode: 'fill' | 'design' | 'readonly';
    readonly locale: string;
    readonly t: (key: string, params?: Readonly<Record<string, unknown>>) => string;
    readonly onChange: (value: Value | null) => void;
    readonly onBlur: () => void;
    readonly ids: {
        readonly input: string;
        readonly label: string;
        readonly description: string;
        readonly error: string;
    };
    readonly uploads: UploadApi;
    readonly dataSource: (id: string, params: Readonly<Record<string, unknown>>) => Promise<readonly Option[]>;
}
interface RuntimeContext extends Pick<FormContributionRegistries, 'validators' | 'functions'> {
    readonly fields: FormContributionRegistries['fields'] & {
        registerRenderer<Props, Value>(name: string, component: ClientComponent<FieldRendererProps<Props, Value>>): void;
    };
    readonly locales: LocaleRegistry;
    readonly paymentProviders: ContributionRegistry;
}
declare function defineRuntime<Setup extends PluginSetup<RuntimeContext>>(setup: Setup): Setup;

interface BuilderContext {
    readonly fields: FormContributionRegistries['fields'] & {
        registerInspector<Props>(name: string, component: ClientComponent<Props>): void;
    };
    readonly palette: {
        add(entry: {
            readonly type: string;
            readonly group: string;
            readonly keywords?: readonly string[];
        }): void;
    };
    readonly builderPanels: ContributionRegistry;
    readonly builderLints: ContributionRegistry;
    readonly pdfElements: ContributionRegistry;
    readonly authProviders: ContributionRegistry;
    readonly workflowSteps: ContributionRegistry;
    readonly adminPages: ContributionRegistry;
    readonly inboxActions: ContributionRegistry;
    readonly dashboardWidgets: ContributionRegistry;
    readonly locales: LocaleRegistry;
}
declare function defineBuilder<Setup extends PluginSetup<BuilderContext>>(setup: Setup): Setup;

interface PrintContext {
    readonly fields: FormContributionRegistries['fields'] & {
        registerPrinter<Props>(name: string, component: ClientComponent<Props>): void;
    };
    readonly pdfElements: ContributionRegistry;
}
declare function definePrint<Setup extends PluginSetup<PrintContext>>(setup: Setup): Setup;

export { defineBlock, defineBuilder, defineDataSource, defineFieldType, defineFunction, definePrint, defineRemoteValidator, defineRuntime, defineValidator };
export type { AddressFormatDef, BlockDef, BuilderContext, ClientComponent, ContributionRegistry, DataSourceContext, DataSourceDef, FieldRendererProps, FieldTypeDef, FieldValidateContext, FormContributionRegistries, LocaleRegistry, NamedContribution, PhoneMetaDef, PluginSetup, PrintContext, RemoteValidatorContext, RemoteValidatorDef, RuntimeContext, UploadApi, ValidateContext, ValidatorDef, VldSchema };
```

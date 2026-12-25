import type { AiFacade, AiProviderDef, OllamaTransport } from './ai.js'
import type { PluginConfigContext } from './config.js'
import type { FormContributionRegistries } from './define.js'
import type { PluginAuditContext, PluginEventContext } from './events.js'
import type { AdminPageDef, AiToolDef, DashboardWidgetDef, FormTemplateDef } from './extensions.js'
import type { DocumentsFacade, FilesFacade, FormsFacade, InboxActionDef, NotifyFacade, SubmissionsFacade } from './facades.js'
import type { HookHandler, HookName, HookOptions } from './hooks.js'
import type { AuthProviderDef, MagicLinkIdentity, PasswordVerifier, PluginDbContext, PluginHttpContext, PluginLogger, PluginNetContext, PluginWebhookTransport, TotpProvider } from './host-services.js'
import type { PluginJobContext } from './jobs.js'
import type { PluginKvContext } from './kv.js'
import type { ClamAvScan, ExportDeflate, ExportFormatDef, KmsProviderDef, MapProviderDef, NotifyChannelDef, PaymentProviderDef, PdfElementDef, PdfLayoutDef, PdfOverlayDef, PdfRendererDef, PdfRendererTransport, ScannerDef, SigningProviderDef, StorageAdapterDef, StorageDriver } from './providers.js'
import type { PluginSecretContext, TenantSecretValidator } from './secrets.js'
import type { LocaleRegistry, PluginSetup } from './types.js'
import type { WorkflowStepDef, WorkflowTriggerDef } from './workflow.js'

export interface ServerContext<Config = unknown> extends FormContributionRegistries {
  readonly plugin: { readonly id: string; readonly version: string }
  readonly log: PluginLogger
  readonly config: PluginConfigContext<Config>
  readonly secrets: PluginSecretContext
  readonly tenantSecretValidators: { register(name: string, validate: TenantSecretValidator): void }
  readonly kv: PluginKvContext
  readonly events: PluginEventContext
  readonly audit: PluginAuditContext
  readonly jobs: PluginJobContext
  readonly http: PluginHttpContext
  readonly net: PluginNetContext
  readonly webhookTransport: PluginWebhookTransport
  readonly db: PluginDbContext
  readonly passwords: PasswordVerifier
  readonly totp: TotpProvider
  readonly magicLinks: MagicLinkIdentity
  readonly forms: FormsFacade
  readonly submissions: SubmissionsFacade
  readonly files: FilesFacade
  readonly documents: DocumentsFacade
  readonly notify: NotifyFacade
  readonly ai: AiFacade
  readonly templates: { register(definition: FormTemplateDef): void }
  readonly storage: {
    register<ProviderConfig>(definition: StorageAdapterDef<ProviderConfig>): void
    createLocal?(root: string): StorageDriver
  }
  readonly antivirus: { register<ProviderConfig>(definition: ScannerDef<ProviderConfig>): void; scanClamAv?: ClamAvScan }
  readonly pdfRenderers: {
    register<ProviderConfig>(definition: PdfRendererDef<ProviderConfig>): void
    readonly transport?: PdfRendererTransport
  }
  readonly pdfLayouts: { register<Definition>(definition: PdfLayoutDef<Definition>): void }
  readonly pdfOverlays: { register<Definition>(definition: PdfOverlayDef<Definition>): void }
  readonly pdfElements: { register<Props>(definition: PdfElementDef<Props>): void }
  readonly exports: { register(definition: ExportFormatDef): void; readonly deflateRaw: ExportDeflate }
  readonly notifyChannels: { register<ProviderConfig, Recipient>(definition: NotifyChannelDef<ProviderConfig, Recipient>): void }
  readonly aiProviders: {
    register<ProviderConfig>(definition: AiProviderDef<ProviderConfig>): void
    readonly ollama?: OllamaTransport
  }
  readonly aiTools: { register<Input, Output>(definition: AiToolDef<Input, Output>): void }
  readonly inboxActions: { register<Params>(definition: InboxActionDef<Params>): void }
  readonly authProviders: { register<ProviderConfig>(definition: AuthProviderDef<ProviderConfig>): void }
  readonly kmsProviders: { register<ProviderConfig>(definition: KmsProviderDef<ProviderConfig>): void }
  readonly workflowSteps: { register<StepConfig>(definition: WorkflowStepDef<StepConfig>): void }
  readonly workflowTriggers: { register<TriggerConfig>(definition: WorkflowTriggerDef<TriggerConfig>): void }
  readonly paymentProviders: { register<ProviderConfig>(definition: PaymentProviderDef<ProviderConfig>): void }
  readonly mapProviders: { register<ProviderConfig>(definition: MapProviderDef<ProviderConfig>): void }
  readonly signingProviders: { register<ProviderConfig>(definition: SigningProviderDef<ProviderConfig>): void }
  readonly dashboardWidgets: { register<WidgetConfig, Result>(definition: DashboardWidgetDef<WidgetConfig, Result>): void }
  withTenant<Value>(tenantId: string, run: () => Value | Promise<Value>): Promise<Value>
  readonly hooks: {
    on<Name extends HookName>(name: Name, handler: HookHandler<Name>, options?: HookOptions): void
  }
  readonly locales: LocaleRegistry
  readonly adminPages: { register(definition: AdminPageDef): void }
  readonly services: {
    provide<Value>(name: string, implementation: Value): void
    use<Value = unknown>(name: string): Value
  }
  readonly lifecycle: {
    onStart(run: () => void | Promise<void>): void
    onStop(run: () => void | Promise<void>): void
  }
}

export function defineServer<Config = unknown, Setup extends PluginSetup<ServerContext<Config>> = PluginSetup<ServerContext<Config>>>(
  setup: Setup,
): Setup {
  return setup
}

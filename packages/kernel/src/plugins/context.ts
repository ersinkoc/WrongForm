import type {
  AiProviderDef, AiToolDef, AuthProviderDef, ClamAvScan, ExportDeflate, ExportFormatDef, HookHandler, HookName, HookOptions, MagicLinkIdentity, NotifyChannelDef, NotifyFacade, OllamaTransport, PasswordVerifier, PluginConfigContext, PluginEventContext, PluginHttpContext,
  PdfElementDef, PdfLayoutDef, PdfOverlayDef, PdfRendererDef, PdfRendererTransport, PluginAuditContext, PluginJobContext, PluginKvContext, PluginLogger, PluginNetContext, PluginSecretContext, PluginWebhookTransport, StorageDriver, TotpProvider,
} from '@wrongform/plugin-sdk'
import type { DashboardWidgetDef, InboxActionDef, ServerContext as PluginServerContext } from '@wrongform/plugin-sdk'
import { v } from '@oxog/vld'
import { aiFeatureSchema, aiFeatures, dashboardWidgetSizeSchema, textSchema } from '@wrongform/schema'
import type { RequestContextStore } from '../context/request-context.js'
import { WfError } from '../errors.js'
import type { PluginEvents } from '../events/plugin-events.js'
import type { HookPipeline } from '../hooks/pipeline.js'
import { createJobDefinition } from '../jobs/definition.js'
import type { PluginJobs } from '../jobs/plugin-jobs.js'
import { createPluginLogger } from '../logging/plugin-logger.js'
import type { RegistryCatalog, RegistryName } from '../registry/catalog.js'
import type { Contribution, Registry } from '../registry/registry.js'
import { createSafeFetch } from '../security/safe-fetch.js'
import type { SecretStore } from '../security/secrets.js'
import { createWebhookTransport } from '../security/webhook-transport.js'
import type { PrivateWebhookTarget } from '../security/webhook-targets.js'
import type { ServiceRegistry } from '../services/registry.js'
import type { PluginConfigurations } from './config.js'
import { deflateExport } from './export-deflate.js'
import { bindInboxAction } from './inbox-actions.js'
import { createPluginHttpRoute } from './http-routes.js'
import { bindPdfLayout } from './pdf-layout.js'
import { bindPdfOverlay } from './pdf-overlay.js'
import type { PluginKvStorage } from './kv.js'
import type { PluginManifest, PluginSecretDeclaration } from './manifest.js'
import { createPermissionCheck } from './permissions.js'

const specializedOrClientOnly = ['locales', 'adminPages', 'httpRoutes', 'jobs', 'builderPanels', 'builderLints', 'authProviders', 'notifyChannels', 'aiProviders', 'aiTools', 'inboxActions', 'exports', 'pdfRenderers', 'pdfLayouts', 'pdfOverlays', 'pdfElements', 'dashboardWidgets'] as const
type StandardRegistryName = Exclude<RegistryName, (typeof specializedOrClientOnly)[number]>
const nonstandard: ReadonlySet<RegistryName> = new Set(specializedOrClientOnly)
const aiToolMetadata = v.object({
  name: v.string().regex(/^[a-z][a-z0-9-]{0,62}$/u),
  description: v.string().trim().min(1).max(1024),
  features: v.array(aiFeatureSchema).min(1).max(aiFeatures.length).refine(values => new Set(values).size === values.length),
})
const dashboardWidgetMetadata = v.object({
  name: v.string().regex(/^[a-z][a-z0-9-]{0,62}$/u),
  label: textSchema.refine(labels => Object.values(labels).some(label => label.trim().length > 0)),
  icon: v.string().trim().min(1).max(64),
  defaultSize: dashboardWidgetSizeSchema,
})

type LifecycleHandler = () => void | Promise<void>

export type LocalStorageFactory = (root: string) => StorageDriver

interface RegistryFacade {
  register<T extends Contribution>(definition: T): void
}

interface ServerContext extends Readonly<Partial<Record<StandardRegistryName, RegistryFacade>>> {
  readonly plugin: Readonly<Pick<PluginManifest, 'id' | 'version'>>
  readonly antivirus?: RegistryFacade & { readonly scanClamAv?: ClamAvScan }
  readonly exports?: { register(definition: ExportFormatDef): void; readonly deflateRaw: ExportDeflate }
  readonly dashboardWidgets?: { register<Config, Result>(definition: DashboardWidgetDef<Config, Result>): void }
  readonly pdfLayouts?: { register<Definition>(definition: PdfLayoutDef<Definition>): void }
  readonly pdfOverlays?: { register<Definition>(definition: PdfOverlayDef<Definition>): void }
  readonly pdfElements?: { register<Props>(definition: PdfElementDef<Props>): void }
  readonly pdfRenderers?: { register<Config>(definition: PdfRendererDef<Config>): void; readonly transport?: PdfRendererTransport }
  readonly storage?: RegistryFacade & { readonly createLocal?: LocalStorageFactory }
  readonly log: PluginLogger
  readonly services: {
    provide(name: string, implementation: unknown): void
    use(name: string): unknown
  }
  readonly lifecycle: {
    onStart(handler: LifecycleHandler): void
    onStop(handler: LifecycleHandler): void
  }
  readonly locales?: {
    registerMessages(locale: string, messages: Readonly<Record<string, string>>): void
    registerAddressFormat<T extends { readonly country: string }>(definition: T): void
    registerPhoneMeta<T extends { readonly country: string }>(definition: T): void
  }
  readonly adminPages?: {
    register<T extends { readonly id: string }>(definition: T): void
  }
  readonly hooks?: {
    on<Name extends HookName>(name: Name, handler: HookHandler<Name>, options?: HookOptions): void
  }
  readonly events?: PluginEventContext
  readonly audit?: PluginAuditContext
  readonly http?: PluginHttpContext
  readonly net?: PluginNetContext
  readonly webhookTransport?: PluginWebhookTransport
  readonly jobs?: PluginJobContext
  readonly secrets?: PluginSecretContext
  readonly tenantSecretValidators?: PluginServerContext['tenantSecretValidators']
  readonly config?: PluginConfigContext
  readonly kv?: PluginKvContext
  readonly authProviders?: { register<Config>(definition: AuthProviderDef<Config>): void }
  readonly notifyChannels?: { register<Config, Recipient>(definition: NotifyChannelDef<Config, Recipient>): void }
  readonly inboxActions?: { register<Params>(definition: InboxActionDef<Params>): void }
  readonly aiProviders?: { register<Config>(definition: AiProviderDef<Config>): void; readonly ollama?: OllamaTransport }
  readonly aiTools?: { register<Input, Output>(definition: AiToolDef<Input, Output>): void }
  readonly passwords?: PasswordVerifier
  readonly totp?: TotpProvider
  readonly magicLinks?: MagicLinkIdentity
  readonly notify?: NotifyFacade
}

export interface ServerContextSession {
  readonly context: ServerContext
  readonly startHandlers: readonly LifecycleHandler[]
  readonly stopHandlers: readonly LifecycleHandler[]
  seal(): void
  revoke(): void
}

export interface ServerContextOptions {
  readonly reloading?: boolean
  readonly hooks?: HookPipeline
  readonly events?: PluginEvents
  readonly jobs?: PluginJobs
  readonly secrets?: SecretStore
  readonly requests?: RequestContextStore
  readonly logWriter?: PluginLogger
  readonly configurations?: PluginConfigurations
  readonly kv?: PluginKvStorage
  readonly passwords?: PasswordVerifier
  readonly totp?: TotpProvider
  readonly magicLinks?: MagicLinkIdentity
  readonly platformNotify?: NotifyFacade
  readonly localStorageFactories?: ReadonlyMap<string, LocalStorageFactory>
  readonly clamAvScans?: ReadonlyMap<string, ClamAvScan>
  readonly pdfRendererTransport?: PdfRendererTransport
  readonly ollamaTransport?: OllamaTransport
  readonly webhookPrivateTargets?: readonly PrivateWebhookTarget[]
  readonly webhookPorts?: readonly number[]
  readonly publicEgressFetch?: PluginNetContext['fetch']
  readonly approvedPermissions?: ReadonlySet<string>
}

function isStandardRegistry(name: RegistryName): name is StandardRegistryName {
  return !nonstandard.has(name)
}

export function guardPluginContext<Context extends object>(
  pluginId: string,
  target: Context,
  requireActive: () => void = () => {},
): Context {
  Object.setPrototypeOf(target, null)
  return new Proxy(Object.freeze(target), {
    get(value, key, receiver) {
      requireActive()
      if (typeof key === 'string' && !Object.hasOwn(value, key)) {
        throw new WfError('plugin.permission_denied', `Plugin ${pluginId} cannot access ${key}`)
      }
      return Reflect.get(value, key, receiver)
    },
  })
}

export function createServerContext(
  manifest: PluginManifest,
  registries: RegistryCatalog,
  services: ServiceRegistry,
  options: ServerContextOptions = {},
): ServerContextSession {
  const { id, version } = manifest
  const { configurations, events, hooks, jobs, kv, secrets, requests, reloading } = options
  let registrationOpen = true
  let active = true
  const startHandlers: LifecycleHandler[] = []
  const stopHandlers: LifecycleHandler[] = []
  const allows = createPermissionCheck(manifest, options.approvedPermissions ?? new Set())

  function requireActive(): void {
    if (!active) throw new WfError('plugin.permission_denied', 'The plugin context has expired')
  }

  function requireSetup(): void {
    requireActive()
    if (!registrationOpen) {
      throw new WfError('plugin.registration_closed', 'Plugin registration is limited to setup')
    }
  }

  function register<T extends Contribution>(name: Exclude<RegistryName, 'jobs' | 'httpRoutes' | 'authProviders' | 'notifyChannels' | 'aiProviders' | 'aiTools' | 'inboxActions'>, definition: T): void {
    requireSetup()
    const registry: Pick<Registry<Contribution>, 'register' | 'registerForReload'> = registries[name]
    if (reloading) registry.registerForReload(id, definition)
    else registry.register(id, definition)
  }

  const createLocalStorage = manifest.trust === 'core' ? options.localStorageFactories?.get(id) : undefined
  const scanClamAv = manifest.trust === 'core' ? options.clamAvScans?.get(id) : undefined
  const pdfRenderer = manifest.trust === 'core' && id === 'pdf-chromium' ? options.pdfRendererTransport : undefined
  const ollama = manifest.trust === 'core' && id === 'ai-ollama' ? options.ollamaTransport : undefined
  async function runPdf<Result>(operation: () => Promise<Result>) {
    requireActive()
    const tenantId = requests?.current()?.tenantId
    if (!tenantId || !(await registries.pdfRenderers.forTenant(tenantId)).some(provider => provider.pluginId === id)) {
      throw new WfError('plugin.permission_denied', 'PDF rendering requires an enabled provider in the active tenant')
    }
    requireActive()
    const result = await operation()
    requireActive()
    return result
  }
  async function runOllama(operation: () => Promise<Response>) {
    requireActive()
    const tenantId = requests?.current()?.tenantId
    if (!tenantId || !(await registries.aiProviders.forTenant(tenantId)).some(provider => provider.pluginId === id)) {
      throw new WfError('plugin.permission_denied', 'Ollama requires an enabled provider in the active tenant')
    }
    requireActive()
    return operation()
  }
  const contributions: Partial<Record<StandardRegistryName, RegistryFacade>> = {}
  for (const name of manifest.contributes) {
    if (isStandardRegistry(name)) {
      contributions[name] = Object.freeze({
        register<T extends Contribution>(definition: T) {
          if (name !== 'functions') {
            register(name, definition)
            return
          }
          const namespace = manifest.functionsNamespace ?? id.replaceAll('-', '_')
          const callName = (id === 'core-functions' && manifest.trust === 'core') || definition.name.startsWith(`${namespace}.`)
            ? definition.name : `${namespace}.${definition.name}`
          register(name, { ...definition, callName })
        },
        ...(name === 'antivirus' && scanClamAv && { scanClamAv(...args: Parameters<ClamAvScan>) {
          requireActive()
          return scanClamAv(...args)
        } }),
        ...(name === 'storage' && createLocalStorage && { createLocal(root: string) {
          requireActive()
          return createLocalStorage(root)
        } }),
      })
    }
  }
  const owner = Object.freeze({ id, trust: manifest.trust })
  const passwordSource = options.passwords
  const passwordAllowed = manifest.contributes.includes('authProviders') && allows('identity:passwords')
  const totpSource = options.totp
  const removeTotp = totpSource?.remove?.bind(totpSource)
  const totpAllowed = manifest.contributes.includes('authProviders') && allows('identity:totp')
  const magicSource = options.magicLinks
  const passkeyAllowed = manifest.contributes.includes('authProviders') && allows('identity:passkeys')
  const oidcAllowed = manifest.contributes.includes('authProviders') && allows('identity:oidc')
  const samlAllowed = manifest.contributes.includes('authProviders') && allows('identity:saml')
  const scimAllowed = manifest.contributes.includes('authProviders') && allows('identity:scim')
  const magicAllowed = manifest.contributes.includes('authProviders') && allows('identity:magic-links')
  const magicLinks = magicSource && magicAllowed && requests ? Object.freeze<MagicLinkIdentity>({
    async issue(...args) {
      requireActive()
      const scope = requests.require()
      if (scope.tenantId !== null || scope.actor?.kind !== 'plugin' || scope.actor.id !== id) {
        throw new WfError('plugin.permission_denied', 'Magic link issuance requires the provider job')
      }
      return magicSource.issue(...args)
    },
    async redeem(token, origin) {
      requireActive()
      if (requests.require().tenantId !== null) throw new WfError('plugin.permission_denied', 'Magic links require platform scope')
      return magicSource.redeem(token, origin)
    },
  }) : undefined
  const platformNotify = options.platformNotify
  const notify = platformNotify && requests && manifest.trust === 'core' && allows('notify:send') ? Object.freeze<NotifyFacade>({
    async send(message) {
      requireActive()
      if (requests.require().tenantId !== null) throw new WfError('plugin.permission_denied', 'Platform notifications require platform scope')
      return platformNotify.send(message)
    },
  }) : undefined
  const totp = totpSource && totpAllowed ? Object.freeze<TotpProvider>({
    async setup(proof) {
      requireActive()
      return totpSource.setup(proof)
    },
    async confirm(proof, code) {
      requireActive()
      return totpSource.confirm(proof, code)
    },
    async verify(proof, challengeId, response) {
      requireActive()
      return totpSource.verify(proof, challengeId, response)
    },
    ...(removeTotp && { async remove(proof, code) {
      requireActive()
      await removeTotp(proof, code)
    } }),
  }) : undefined
  const passwords = passwordSource && passwordAllowed ? Object.freeze<PasswordVerifier>({
    async verify(credentials) {
      requireActive()
      const user = await passwordSource.verify(credentials)
      requireActive()
      return user
    },
  }) : undefined
  const httpFacade: PluginHttpContext | undefined = manifest.contributes.includes('httpRoutes') && allows('http:routes') ? {
    route(method, path, handler, options) {
      requireSetup()
      const definition = createPluginHttpRoute(method, path, handler, options, () => {
        if (!active) throw new WfError('plugin.unavailable', 'The plugin route is no longer available')
      })
      if (reloading) registries.httpRoutes.registerForReload(id, definition)
      else registries.httpRoutes.register(id, definition)
    },
  } : undefined
  const eventFacade: PluginEventContext | undefined = events && {
    on(pattern, handler, options) {
      requireSetup()
      events.subscribe(owner, pattern, options.consumer, handler, allows(`events:subscribe:${pattern}`))
    },
    define(name, version, schema) {
      requireSetup()
      events.catalog.define(id, name, version, schema)
    },
    async emit(name, data, options) {
      requireActive()
      await events.emit(owner, name, data, options)
    },
  }
  const jobFacade: PluginJobContext | undefined = jobs && manifest.contributes.includes('jobs') && allows('jobs') ? {
    define(name, schema, handler, options) {
      requireSetup()
      const definition = createJobDefinition(owner, name, schema, handler, options)
      if (reloading) registries.jobs.registerForReload(id, definition)
      else registries.jobs.register(id, definition)
    },
    async enqueue(name, payload, options) {
      requireActive()
      return jobs.enqueue(owner, name, payload, options)
    },
  } : undefined
  const declaredSecrets: readonly PluginSecretDeclaration[] = manifest.secrets
  const configFacade: PluginConfigContext | undefined = configurations && requests && manifest.configScope !== undefined ? {
    platform() {
      requireActive()
      return configurations.platform(id)
    },
    async forTenant(tenantId) {
      requireActive()
      const currentTenant = requests.require().tenantId
      if (currentTenant === null || currentTenant !== tenantId) {
        throw new WfError('plugin.permission_denied', 'Plugin configuration requires the active tenant')
      }
      const value = await configurations.forTenant(id, tenantId)
      requireActive()
      return value
    },
  } : undefined
  const canValidateTenantSecrets = allows('secrets') && declaredSecrets.some(entry => entry.scope === 'tenant')
  const tenantSecretValidators: PluginServerContext['tenantSecretValidators'] | undefined = canValidateTenantSecrets ? {
    register(name, validate) {
      requireSetup()
      if (!declaredSecrets.some(entry => entry.name === name && entry.scope === 'tenant')) {
        throw new WfError('plugin.permission_denied', 'Validation requires a declared tenant secret')
      }
      services.registerTenantSecretValidator(id, name, async (value, signal) => {
        requireActive()
        const valid = await validate(value, signal)
        requireActive()
        return valid
      })
    },
  } : undefined
  const secretFacade: PluginSecretContext | undefined = secrets && requests && declaredSecrets.length > 0 && allows('secrets') ? {
    async get(name, tenantId) {
      requireActive()
      const declaration = declaredSecrets.find(entry => entry.name === name)
      if (!declaration) throw new WfError('plugin.permission_denied', 'Secret is not declared by the plugin')
      const scope = declaration.scope === 'tenant' ? requests.require().tenantId : null
      if ((declaration.scope === 'tenant' && scope === null) || (tenantId !== undefined && scope !== tenantId)) {
        throw new WfError('plugin.permission_denied', 'Secret requires its declared scope')
      }
      const value = await secrets.get({ owner: id, name, tenantId: scope })
      requireActive()
      return value
    },
  } : undefined
  function requireKvTenant(): string {
    requireActive()
    const tenantId = requests?.require().tenantId
    if (!tenantId) throw new WfError('plugin.permission_denied', 'Plugin KV requires the active tenant')
    return tenantId
  }
  const kvFacade: PluginKvContext | undefined = kv && requests && allows('storage:own') ? {
    async get<Value>(key: string): Promise<Value | null> {
      const value = await kv.get(id, requireKvTenant(), key)
      requireActive()
      return value as Value | null
    },
    async set(key, value, ttlSeconds) {
      await kv.set(id, requireKvTenant(), key, value, ttlSeconds)
    },
    async setIfAbsent(key, value, ttlSeconds) {
      const claimed = await kv.setIfAbsent(id, requireKvTenant(), key, value, ttlSeconds)
      requireActive()
      return claimed
    },
    async delete(key) {
      await kv.delete(id, requireKvTenant(), key)
    },
  } : undefined
  const approvedHosts = manifest.permissions.filter((permission: string) => permission.startsWith('network:') && allows(permission))
    .map((permission: string) => permission.slice('network:'.length))
  const safeFetch = approvedHosts.length === 0 ? undefined : createSafeFetch(approvedHosts)
  const publicEgressFetch = manifest.trust === 'core' && id === 'signing-pades' ? options.publicEgressFetch : undefined
  const netFetch = safeFetch ?? publicEgressFetch
  const webhookTransport = id === 'webhooks' && requests && allows('webhooks:deliver') && createWebhookTransport(undefined, options.webhookPrivateTargets, options.webhookPorts)
  function requireWebhookTenant(): void {
    requireActive()
    if (!requests?.current()?.tenantId) throw new WfError('plugin.permission_denied', 'Webhook delivery requires a tenant scope')
  }
  const target: ServerContext = {
    log: createPluginLogger(options.logWriter, requests, id, requireActive),
    ...(netFetch && { net: Object.freeze<PluginNetContext>({
      async fetch(url, init) {
        requireActive()
        const response = await netFetch(url, init)
        requireActive()
        return response
      },
    }) }),
    ...(webhookTransport && { webhookTransport: Object.freeze<PluginWebhookTransport>({
      registerSender(send) {
        requireSetup()
        if (typeof send !== 'function') throw new WfError('plugin.invalid_service', 'Expected a webhook sender')
        services.registerWebhookSender(async (delivery, signal) => {
          requireWebhookTenant()
          signal.throwIfAborted()
          const result = await send(delivery, signal)
          requireWebhookTenant()
          signal.throwIfAborted()
          return result
        })
      },
      async post(endpoint, delivery, signal) {
        requireWebhookTenant()
        const result = await webhookTransport.post(endpoint, delivery, signal)
        requireWebhookTenant()
        return result
      },
    }) }),
    ...contributions,
    ...(manifest.contributes.includes('dashboardWidgets') ? { dashboardWidgets: Object.freeze({
      register<Config, Result>(definition: DashboardWidgetDef<Config, Result>) {
        requireSetup()
        const metadata = dashboardWidgetMetadata.safeParse(definition)
        if (!metadata.success || typeof definition.configSchema?.safeParse !== 'function' ||
            typeof definition.configSchema.toJSONSchema !== 'function' || typeof definition.query !== 'function') {
          throw new WfError('plugin.invalid_contribution', 'Expected dashboard widget metadata, configuration schema and query')
        }
        const { configSchema, query } = definition
        const widget: DashboardWidgetDef = {
          ...metadata.data, label: Object.freeze(metadata.data.label), defaultSize: Object.freeze(metadata.data.defaultSize), configSchema,
          async query(input, queryContext) {
            requireActive()
            const { tenantId, signal } = queryContext
            signal.throwIfAborted()
            if (!tenantId || tenantId !== requests?.current()?.tenantId ||
                !(await registries.dashboardWidgets.forTenant(tenantId)).some(item => item.pluginId === id)) {
              throw new WfError('plugin.permission_denied', 'Dashboard queries require the current tenant and an enabled widget plugin')
            }
            requireActive()
            signal.throwIfAborted()
            const config = configSchema.safeParse(input)
            if (!config.success) throw new WfError('validation.dashboard_widget', 'The widget configuration is invalid')
            const result = await query(config.data, queryContext)
            requireActive()
            signal.throwIfAborted()
            return result
          },
        }
        register('dashboardWidgets', widget)
      },
    }) } : {}),
    ...(manifest.contributes.includes('exports') ? { exports: Object.freeze({
      register(definition: ExportFormatDef) { register('exports', definition) },
      deflateRaw(source: AsyncIterable<Uint8Array>) {
        requireActive()
        return deflateExport(source)
      },
    }) } : {}),
    ...(manifest.contributes.includes('pdfLayouts') ? { pdfLayouts: Object.freeze({
      register<Definition>(definition: PdfLayoutDef<Definition>) {
        requireSetup()
        const layout = bindPdfLayout(definition, requireActive)
        register('pdfLayouts', layout)
      },
    }) } : {}),
    ...(manifest.contributes.includes('pdfOverlays') ? { pdfOverlays: Object.freeze({
      register<Definition>(definition: PdfOverlayDef<Definition>) {
        requireSetup()
        register('pdfOverlays', bindPdfOverlay(definition, requireActive))
      },
    }) } : {}),
    ...(manifest.contributes.includes('pdfElements') ? { pdfElements: Object.freeze({
      register<Props>(definition: PdfElementDef<Props>) {
        requireSetup()
        if (typeof definition?.name !== 'string' || !/^[a-z][a-z0-9-]{0,62}$/u.test(definition.name) || typeof definition.render !== 'function'
          || typeof definition.propsSchema?.safeParse !== 'function') {
          throw new WfError('plugin.invalid_contribution', 'Expected a named PDF element with render and a props schema')
        }
        const { propsSchema, render } = definition
        const defaults = propsSchema.safeParse(definition.defaultProps)
        if (!defaults.success) throw new WfError('plugin.invalid_contribution', 'The default PDF element props are invalid')
        const contribution: PdfElementDef = {
          ...definition, defaultProps: defaults.data,
          async render(props, model) {
            requireActive()
            const parsed = propsSchema.safeParse(props)
            if (!parsed.success) throw new WfError('validation.document_template', 'The PDF element props are invalid')
            const fragment = await render(parsed.data, model)
            requireActive()
            if (typeof fragment !== 'string' || fragment.length > 250_000) {
              throw new WfError('plugin.invalid_contribution', 'The PDF element returned an invalid HTML fragment')
            }
            return fragment
          },
        }
        register('pdfElements', contribution)
      },
    }) } : {}),
    ...(manifest.contributes.includes('pdfRenderers') ? { pdfRenderers: Object.freeze({
      register<Config>(definition: PdfRendererDef<Config>) {
        requireSetup()
        if (typeof definition?.render !== 'function' || typeof definition.configSchema?.safeParse !== 'function' ||
          (definition.rasterize !== undefined && typeof definition.rasterize !== 'function')) {
          throw new WfError('plugin.invalid_contribution', 'Expected a PDF renderer with render and a configuration schema')
        }
        register('pdfRenderers', definition)
      },
      ...(pdfRenderer && { transport: Object.freeze<PdfRendererTransport>({
        render: (input, signal) => runPdf(() => pdfRenderer.render(input, signal)),
        rasterize: (pdf, rasterOptions, signal) => runPdf(() => pdfRenderer.rasterize(pdf, rasterOptions, signal)),
      }) }),
    }) } : {}),
    ...(passwords ? { passwords } : {}),
    ...(totp ? { totp } : {}),
    ...(magicLinks ? { magicLinks } : {}),
    ...(notify ? { notify } : {}),
    ...(manifest.contributes.includes('inboxActions') ? {
      inboxActions: Object.freeze({
        register<Params>(definition: InboxActionDef<Params>) {
          requireSetup()
          const action = bindInboxAction(definition, () => {
            requireActive()
            if (!requests?.current()?.tenantId) throw new WfError('plugin.permission_denied', 'Inbox actions require an active tenant')
            // The context proxy enforces the plugin's declared and approved capabilities.
            return context as unknown as PluginServerContext
          })
          if (reloading) registries.inboxActions.registerForReload(id, action)
          else registries.inboxActions.register(id, action)
        },
      }),
    } : {}),
    ...(manifest.contributes.includes('aiProviders') ? {
      aiProviders: Object.freeze({
        ...(ollama && { ollama: Object.freeze<OllamaTransport>({
          listModels: signal => runOllama(() => ollama.listModels(signal)),
          inspectModel: (model, signal) => runOllama(() => ollama.inspectModel(model, signal)),
          chat: (payload, options) => runOllama(() => ollama.chat(payload, options)),
        }) }),
        register<Config>(definition: AiProviderDef<Config>) {
          requireSetup()
          if (typeof definition?.chat !== 'function' || typeof definition.listModels !== 'function' || typeof definition.configSchema?.safeParse !== 'function') {
            throw new WfError('plugin.invalid_contribution', 'Expected an AI provider with chat, models and a configuration schema')
          }
          if (reloading) registries.aiProviders.registerForReload(id, definition)
          else registries.aiProviders.register(id, definition)
        },
      }),
    } : {}),
    ...(manifest.contributes.includes('aiTools') ? {
      aiTools: Object.freeze({
        register<Input, Output>(definition: AiToolDef<Input, Output>) {
          requireSetup()
          const metadata = aiToolMetadata.safeParse(definition)
          if (!metadata.success || typeof definition.run !== 'function' || typeof definition.inputSchema?.safeParse !== 'function' ||
              typeof definition.inputSchema.toJSONSchema !== 'function') {
            throw new WfError('plugin.invalid_contribution', 'Expected an AI tool with a name, supported features, input schema and handler')
          }
          const { inputSchema, run } = definition
          const tool = { ...metadata.data, features: Object.freeze([...metadata.data.features]), inputSchema, run }
          if (reloading) registries.aiTools.registerForReload(id, tool)
          else registries.aiTools.register(id, tool)
        },
      }),
    } : {}),
    ...(manifest.contributes.includes('notifyChannels') ? {
      notifyChannels: Object.freeze({
        register<Config, Recipient>(definition: NotifyChannelDef<Config, Recipient>) {
          requireSetup()
          if (typeof definition?.send !== 'function' || typeof definition.configSchema?.safeParse !== 'function' ||
            typeof definition.recipientSchema?.safeParse !== 'function') {
            throw new WfError('plugin.invalid_contribution', 'Expected a notification channel with sender and schemas')
          }
          if (reloading) registries.notifyChannels.registerForReload(id, definition)
          else registries.notifyChannels.register(id, definition)
        },
      }),
    } : {}),
    ...(manifest.contributes.includes('authProviders') ? {
      authProviders: Object.freeze({
        register<Config>(definition: AuthProviderDef<Config>) {
          requireSetup()
          if (definition.password !== undefined && !passwordAllowed) {
            throw new WfError('plugin.permission_denied', 'Password authentication requires an approved core provider')
          }
          if (definition.password !== undefined && (definition.kind !== 'primary' || typeof definition.password?.verify !== 'function')) {
            throw new WfError('plugin.invalid_auth_provider', 'Expected a primary password verifier')
          }
          if (definition.totp !== undefined) {
            if (!totpAllowed) throw new WfError('plugin.permission_denied', 'TOTP requires an approved core provider')
            if (definition.kind !== 'mfa' || typeof definition.totp?.setup !== 'function' ||
              typeof definition.totp.confirm !== 'function' || typeof definition.totp.verify !== 'function' ||
              (definition.totp.remove !== undefined && typeof definition.totp.remove !== 'function')) {
              throw new WfError('plugin.invalid_auth_provider', 'Expected a TOTP MFA provider')
            }
          }
          if (definition.magicLink !== undefined) {
            if (!magicAllowed) throw new WfError('plugin.permission_denied', 'Magic link authentication requires an approved core provider')
            if (definition.kind !== 'primary' || typeof definition.magicLink?.request !== 'function' || typeof definition.magicLink.redeem !== 'function') {
              throw new WfError('plugin.invalid_auth_provider', 'Expected a primary magic link provider')
            }
          }
          if (definition.oidc !== undefined) {
            if (!oidcAllowed) throw new WfError('plugin.permission_denied', 'OIDC authentication requires an approved core provider')
            if (definition.kind !== 'primary' || typeof definition.oidc?.authorizationUrl !== 'function' ||
              typeof definition.oidc.verifyCallback !== 'function') {
              throw new WfError('plugin.invalid_auth_provider', 'Expected a primary OIDC provider')
            }
          }
          if (definition.saml !== undefined) {
            if (!samlAllowed) throw new WfError('plugin.permission_denied', 'SAML authentication requires an approved core provider')
            if (definition.kind !== 'primary' || typeof definition.saml?.metadata !== 'function' ||
              typeof definition.saml.start !== 'function' || typeof definition.saml.verify !== 'function') {
              throw new WfError('plugin.invalid_auth_provider', 'Expected a primary SAML provider')
            }
          }
          if (definition.scim !== undefined || definition.kind === 'provisioning') {
            if (!scimAllowed) throw new WfError('plugin.permission_denied', 'SCIM requires an approved core provider')
            if (definition.kind !== 'provisioning' || typeof definition.scim?.read !== 'function') {
              throw new WfError('plugin.invalid_auth_provider', 'Expected a SCIM provisioning provider')
            }
          }
          if (definition.passkey !== undefined) {
            if (!passkeyAllowed) throw new WfError('plugin.permission_denied', 'Passkey authentication requires an approved core provider')
            if (definition.kind !== 'primary' || typeof definition.passkey?.registrationOptions !== 'function' ||
              typeof definition.passkey.verifyRegistration !== 'function' || typeof definition.passkey.authenticationOptions !== 'function' ||
              typeof definition.passkey.verifyAuthentication !== 'function') {
              throw new WfError('plugin.invalid_auth_provider', 'Expected a WebAuthn passkey provider')
            }
          }
          if (reloading) registries.authProviders.registerForReload(id, definition)
          else registries.authProviders.register(id, definition)
        },
      }),
    } : {}),
    plugin: Object.freeze({ id, version }),
    services: Object.freeze({
      provide(name: string, implementation: unknown) {
        requireSetup()
        services.provide(id, name, implementation)
      },
      use(name: string) {
        requireActive()
        return services.use(name)
      },
    }),
    lifecycle: Object.freeze({
      onStart(handler: LifecycleHandler) {
        requireSetup()
        startHandlers.push(handler)
      },
      onStop(handler: LifecycleHandler) {
        requireSetup()
        stopHandlers.push(handler)
      },
    }),
    ...(hooks ? {
      hooks: Object.freeze({
        on<Name extends HookName>(name: Name, handler: HookHandler<Name>, options?: HookOptions) {
          requireSetup()
          if (!allows(`hooks:${name}`)) {
            throw new WfError('plugin.permission_denied', `Plugin ${id} cannot register hook ${name}`)
          }
          hooks.on({ id, trust: manifest.trust }, name, handler, options)
        },
      }),
    } : {}),
    ...(eventFacade ? { events: Object.freeze(eventFacade) } : {}),
    ...(events && allows('audit:capture') ? { audit: Object.freeze({
      captureCoreEvents() { requireSetup(); events.captureAudit(owner) },
    }) } : {}),
    ...(httpFacade ? { http: Object.freeze(httpFacade) } : {}),
    ...(jobFacade ? { jobs: Object.freeze(jobFacade) } : {}),
    ...(secretFacade ? { secrets: Object.freeze(secretFacade) } : {}),
    ...(tenantSecretValidators ? { tenantSecretValidators: Object.freeze(tenantSecretValidators) } : {}),
    ...(configFacade ? { config: Object.freeze(configFacade) } : {}),
    ...(kvFacade ? { kv: Object.freeze(kvFacade) } : {}),
    ...(manifest.contributes.includes('locales') ? {
      locales: Object.freeze({
        registerMessages(locale: string, messages: Readonly<Record<string, string>>) {
          register('locales', { name: `messages:${locale}`, locale, messages: Object.freeze({ ...messages }) })
        },
        registerAddressFormat<T extends { readonly country: string }>(definition: T) {
          register('locales', { ...definition, name: `address:${definition.country}` })
        },
        registerPhoneMeta<T extends { readonly country: string }>(definition: T) {
          register('locales', { ...definition, name: `phone:${definition.country}` })
        },
      }),
    } : {}),
    ...(manifest.contributes.includes('adminPages') ? {
      adminPages: Object.freeze({
        register<T extends { readonly id: string }>(definition: T) {
          register('adminPages', { ...definition, name: definition.id })
        },
      }),
    } : {}),
  }
  const context = guardPluginContext(id, target, requireActive)
  return {
    context, startHandlers, stopHandlers,
    seal() { registrationOpen = false },
    revoke() {
      if (!active) return
      active = false
      events?.unregisterPlugin(id)
      if (jobFacade) registries.jobs.unregisterPlugin(id)
      configurations?.unregisterPlugin(id)
    },
  }
}

import { randomUUID } from 'node:crypto'
import type { StepContext as WorkflowStepContext, TaskRecord as WorkflowTaskRecord } from '@wrongform/plugin-sdk'
import type { McpApplyFormChangesInput, McpFormChanges, McpFormCreationInput, McpFormListInput, McpFormProposalInput,
  McpFormPublicationInput, McpFormSnapshot, McpFormSnapshotInput, McpSubmissionAggregateInput, McpSubmissionQueryInput, McpSubmissionUpdateInput,
  McpTransport } from '@wrongform/plugin-sdk'
import type { AiChatRequest, AiChunk, AiFeature, AiToolCall, ClamAvScan, ExportColumn, ExportFile, ExportRow, ExportTable, FormProofChallenge, FormProofFactory, FormProofScope, FormProofSolution, FormSubmissionGuard, MagicLinkIdentity, MapPlace, MapProviderDef, MapTile, NotifyFacade, OllamaTransport, PdfRendererTransport, PluginLogger, PluginNetContext, PrintModel, StorageDriver, TotpProvider } from '@wrongform/plugin-sdk'
import metadata from '../package.json' with { type: 'json' }
import { RequestContextStore } from './context/request-context.js'
import type { MigrationResult } from './db/migrate.js'
import type { DatabasePool, DatabasePools, SqlExecutor } from './db/pools.js'
import { WfError } from './errors.js'
import { PluginEvents } from './events/plugin-events.js'
import { HookPipeline } from './hooks/pipeline.js'
import type { HookLogger } from './hooks/pipeline.js'
import { createPasswordVerifier } from './identity/passwords.js'
import { PluginJobs } from './jobs/plugin-jobs.js'
import type { PluginJobQueue } from './jobs/queue.js'
import { createPermissionResolver } from './permissions/authorization.js'
import type { PermissionResolver } from './permissions/authorization.js'
import { PluginConfigurations } from './plugins/config.js'
import type { LocalStorageFactory } from './plugins/context.js'
import { PluginHost } from './plugins/host.js'
import { migratePreparedInstallation } from './plugins/installation-preparation.js'
import { pluginCandidateDigest, PluginInstallations, readEnabledTenantPlugins } from './plugins/installations.js'
import { PluginKv } from './plugins/kv.js'
import { clientBundleMetadata, discoverPlugins, preparePluginStartup, readVerifiedClientBundle } from './plugins/loader.js'
import type { ClientPluginBundle, PluginDiscoveryOptions } from './plugins/loader.js'
import { clientPluginEntryNames } from './plugins/manifest.js'
import { createPlatformNotify } from './plugins/platform-notify.js'
import type { PlatformNotificationChannel } from './plugins/platform-notify.js'
import { createRegistryCatalog } from './registry/catalog.js'
import type { RegistryCatalog } from './registry/catalog.js'
import type { EnabledPluginIds } from './registry/registry.js'
import { SecretStore } from './security/secrets.js'
import type { SecretKeyRing } from './security/secrets.js'
import type { PrivateWebhookTarget } from './security/webhook-targets.js'
import { ServiceRegistry } from './services/registry.js'
import { runsPublishedPlugin } from '@wrongform/schema'

export * from './ids.js'
export type { MapPlace, MapProviderDef, MapTile }
export type { WorkflowStepContext, WorkflowTaskRecord }
export type { McpApplyFormChangesInput, McpFormChanges, McpFormCreationInput, McpFormListInput, McpFormProposalInput,
  McpFormPublicationInput, McpFormSnapshot, McpFormSnapshotInput, McpSubmissionAggregateInput, McpSubmissionQueryInput, McpSubmissionUpdateInput, McpTransport }
export type { AiChatRequest, AiChunk, AiFeature, AiToolCall, ClamAvScan, ExportColumn, ExportFile, ExportRow, ExportTable, FormProofChallenge, FormProofFactory, FormProofScope, FormProofSolution, FormSubmissionGuard, PrintModel, StorageDriver }
export { createJsonLogWriter } from './logging/json-log-writer.js'
export * from './errors.js'
export * from './config/schema.js'
export * from './config/load.js'
export * from './registry/registry.js'
export * from './registry/catalog.js'
export * from './context/request-context.js'
export * from './permissions/authorization.js'
export * from './services/registry.js'
export * from './plugins/manifest.js'
export * from './plugins/permissions.js'
export * from './plugins/context.js'
export * from './plugins/host.js'
export { lockTenantPluginCatalog, PluginInstallations } from './plugins/installations.js'
export type { PluginHttpRoute } from './plugins/http-routes.js'
export type { PlatformNotificationChannel } from './plugins/platform-notify.js'
export { discoverPlugins, pluginInstallationSchema, preparePluginStartup, readLockedPluginInstallations, resolvePluginDependencies } from './plugins/loader.js'
export type { ClientPluginBundle, PluginDiscovery, PluginDiscoveryOptions } from './plugins/loader.js'
export * from './hooks/catalog.js'
export * from './hooks/pipeline.js'
export * from './db/pools.js'
export { createTenantContentReader } from './db/tenant-content-reader.js'
export type { SubmissionMentionWriter, TenantContentReader, TenantContentRouter } from './db/tenant-content-reader.js'
export type { TenantCreationOperation } from './db/tenant-creation-operations.js'
export { activateTenantDatabaseTarget, connectAssignedTenantDatabase, copyTenantArchives, copyTenantCollaboration, copyTenantCreationRequests, copyTenantDatasets, copyTenantDigitization, copyTenantEvents, copyTenantFiles, copyTenantForms, copyTenantPluginStorage, copyTenantRecipientState, copyTenantResponses, copyTenantRetention, copyTenantScripts, copyTenantWebhooks, copyTenantWorkflows, databaseTargetRefSchema, inspectTenantDatabaseTarget, preflightTenantDatabaseMove, reserveTenantDatabaseTarget, verifyDatabaseTarget, verifyTenantDatabaseCopy, withDedicatedDatabaseTarget } from './db/routing.js'
export type { TenantMoveRelation } from './db/tenant-move-inventory.js'
export { appendAudit } from './db/audit.js'
export * from './db/migrate.js'
export * from './events/catalog.js'
export * from './events/outbox.js'
export * from './events/consumers.js'
export * from './events/dispatcher.js'
export * from './events/processor.js'
export * from './events/deliveries.js'
export * from './events/worker.js'
export * from './events/plugin-events.js'
export * from './events/local.js'
export * from './jobs/queue.js'
export { stableJobId } from './jobs/id.js'
export * from './jobs/definition.js'
export * from './jobs/plugin-jobs.js'
export * from './security/envelope.js'
export { responseKeyCheckSchema, TenantResponseKeyStore } from './security/response-key-store.js'
export type { ResponseKeyProtector } from './security/response-key-store.js'
export * from './security/secrets.js'
export * from './security/installation-keys.js'
export * from './identity/sessions.js'
export { defaultTenantSecurityPolicy, initialTenantSecurityPolicy, readTenantSecurityPolicy, tenantApiKeyAgeSchema, tenantIpAllowlistSchema, tenantPasswordMinimumSchema, tenantSecurityPolicySchema, tenantSessionIdleSchema, writeTenantApiKeyAge, writeTenantMfaPolicy, writeTenantNetworkPolicy, writeTenantPasswordMinimum, writeTenantSecurityPolicy, writeTenantSessionIdle, writeTenantSessionTtl, writeTenantSsoRequirement } from './identity/tenant-security-policy.js'
export { createMemberSessionAdministration, memberSessionRow } from './identity/member-sessions.js'
export { accountSessionId } from './identity/own-sessions.js'
export { factorResetResultSchema, factorResetSchema, identityVerificationSchema, resetAccountFactorsInDatabase } from './identity/factor-reset.js'
export { installationSessionTarget, revokedSessionsSchema } from './identity/installation-sessions.js'
export { accountProfileSchema } from './identity/account-profile.js'
export { tenantIdSchema } from './db/tenant.js'
export { aiFormReview, aiFormReviewCategory, aiFormReviewField, aiFormReviewMessage, aiFormReviewRequest, aiFormReviewSeverity,
  aiFormReviewText, maxAiFormReviewSuggestions } from '@wrongform/schema'
export type { AiFormReview, AiFormReviewRequest, AiFormReviewSuggestion } from '@wrongform/schema'
export { digitizeFieldHint, digitizeFieldType, digitizeJobAccepted, digitizeJobId, digitizeJobProgress, digitizeJobResult, digitizeJobStatus } from '@wrongform/schema'
export { aiTemplateProposal, aiTemplateRequest } from '@wrongform/schema'
export type { AiTemplateProposal, AiTemplateRequest } from '@wrongform/schema'
export { aiTranslationGlossarySchema, aiTranslationProposal, aiTranslationRequest, maxAiTranslationRows, maxAiTranslationSources } from '@wrongform/schema'
export type { AiTranslationGlossary, AiTranslationProposal, AiTranslationRequest } from '@wrongform/schema'
export { submissionAnalysisPreviewRequestSchema, submissionAnalysisPreviewSchema, submissionDocumentInsightQuerySchema, submissionDocumentInsightSchema, submissionTextInsightsSchema } from '@wrongform/schema'
export type { SubmissionAnalysisPreviewRequest } from '@wrongform/schema'
export { aiRuleProposal, aiRuleRequest } from '@wrongform/schema'
export type { AiRuleProposal, AiRuleRequest } from '@wrongform/schema'
export { blockFragmentSchema, checkBlockFragment, checkStructural, choicePropsSchema, shufflesForm, dataKeySchema, emptySchema, fileRefSchema, formSchema, formValuesSchema, layoutSchema, localeDirection, localeFieldData, localeSchema, migrateSchema, nodeIdSchema, nodeTypeSchema, optionSchema, pageIdSchema, pageTimeLimits, pluginIdSchema, repeatPropsSchema, resolveText, runsPublishedPlugin, textSchema } from '@wrongform/schema'
export { analyticsDaySchema, analyticsDeviceSchema, analyticsVersionSchema, formAnalyticsFieldsSchema, formAnalyticsFunnelSchema, formAnalyticsResponsesSchema, formAnalyticsTotalsSchema, respondentAnalyticsBatchSchema, selectPublishedAnalyticsEvents } from '@wrongform/schema'
export type { FormAnalyticsFunnel } from '@wrongform/schema'
export { dashboardDefinitionSchema, dashboardIdSchema, dashboardSchema, dashboardSummarySchema, dashboardsPageSchema } from '@wrongform/schema'
export type { Dashboard, DashboardDefinition, DashboardWidgetResult } from '@wrongform/schema'
export { dashboardScopeKindSchema, dashboardScopeOptionSchema, dashboardScopeOptionsSchema } from '@wrongform/schema'
export { dashboardAskConfigSchema, dashboardMetricSchema, dashboardSavedViewConfigSchema, dashboardSavedViewLimit,
  dashboardWidgetIdSchema, dashboardWidgetResultSchema, dashboardWidgetTypesSchema, sealedAggregatePlanSchema } from '@wrongform/schema'
export type { SealedAggregatePlan } from '@wrongform/schema'
export { dashboardReportRecipientIdSchema, dashboardReportRecipientKindSchema, dashboardReportRecipientsSchema,
  dashboardReportScheduleSchema, dashboardReportScheduleStateSchema } from '@wrongform/schema'
export type { DashboardReportSchedule } from '@wrongform/schema'
export { themeImageIdSchema, themeTokensSchema } from '@wrongform/schema'
export { displayPrintBlockSchema, fieldPrintTableSchema, fieldPrintValueSchema } from '@wrongform/schema'
export { webhookEventSchema } from '@wrongform/schema'
export * from './identity/passwords.js'
export { createFirstPlatformAdmin, createFirstPlatformAdminInDatabase, firstPlatformAdminSchema, firstPlatformAdminSetupSchema, hasPlatformAdmin } from './identity/platform-admin.js'
export { installationPublicUrlSchema, resolveInstallationPublicUrl } from './config/installation-public-url.js'
export * from './identity/magic-links.js'
export { createOpaqueToken, digestOpaqueToken, opaqueTokenSchema } from './identity/session-tokens.js'
export { createPasskeyChallenges } from './identity/passkey-challenges.js'
export { createPasswordRecovery } from './identity/password-recovery.js'
export { tenantRequiresMfa } from './identity/session-policy.js'
export { isFederatedLogin } from './identity/federated-session-scope.js'
export { federatedRoleMappingSchema, resolveFederatedRoleMapping } from './identity/federation-role-mapping.js'
export type { FederatedRoleMapping } from './identity/federation-role-mapping.js'
export { createOidcLoginStates, oidcAdminDestination, oidcStateTenant } from './identity/oidc-login-states.js'
export { createSamlLoginStates, newSamlBrowserState, samlProviderIdSchema, samlStateTenant } from './identity/saml-login-states.js'
export type { PasskeyChallengeScope } from './identity/passkey-challenges.js'
export { findPasskeyCredential, listPasskeyAuthenticatorIds, listPasskeyCredentials, recordPasskeyUse,
  registerPasskeyCredential, revokePasskeyCredential } from './identity/passkey-credentials.js'
export { passkeyAuthenticationOptionsSchema, passkeyIdSchema, passkeyLabelSchema, passkeyListSchema, passkeyMfaAvailabilitySchema, passkeyRegistrationOptionsSchema,
  passkeySummarySchema } from '@wrongform/schema'
export { createApiKeyToken, readApiKeyToken } from './identity/api-key-tokens.js'
export { claimScimCredential, issueScimCredential, revokeScimCredential, scimCredentialId, scimCredentialTenant } from './identity/scim-credentials.js'
export * from './identity/invitation-tokens.js'
export { createIdentityTotp, hasRecoveryTotp, totpSeedAddress, verifyRecoveryTotp } from './identity/totp.js'
export type { IdentityTotpOptions } from './identity/totp.js'
export * from './security/rate-limit.js'
export { createSafeFetch } from './security/safe-fetch.js'
export { createPdfRendererTransport } from './security/pdf-renderer-transport.js'
export { createOllamaTransport } from './security/ollama-transport.js'
export { webhookEndpointSchema } from './security/webhook-transport.js'
export { createWebhookPortPolicy } from './security/webhook-targets.js'
export * from './plugins/config.js'
export * from './plugins/kv.js'
export type { PlatformOperation } from './db/platform.js'

export const kernelVersion: string = metadata.version

export interface WrongformKernelOptions extends PluginDiscoveryOptions {
  readonly enabledPluginIds?: EnabledPluginIds
  readonly hookLogger: HookLogger
  readonly logWriter?: PluginLogger
  readonly installationPool?: DatabasePool
  readonly database?: DatabasePools
  readonly jobQueue?: PluginJobQueue
  readonly secretKeys?: SecretKeyRing
  readonly totp?: TotpProvider
  readonly magicLinks?: MagicLinkIdentity
  readonly localStorageFactories?: ReadonlyMap<string, LocalStorageFactory>
  readonly webhookPrivateTargets?: readonly PrivateWebhookTarget[]
  readonly webhookPorts?: readonly number[]
  readonly clamAvScans?: ReadonlyMap<string, ClamAvScan>
  readonly pdfRendererTransport?: PdfRendererTransport
  readonly ollamaTransport?: OllamaTransport
  readonly publicEgressFetch?: PluginNetContext['fetch']
  readonly platformNotify?: NotifyFacade
  readonly platformNotificationChannel?: PlatformNotificationChannel
  readonly platformSmsChannel?: PlatformNotificationChannel
  readonly platformPluginConfig?: Readonly<Record<string, unknown>>
  readonly development?: boolean
}

export interface WrongformKernel {
  readonly plugins: PluginHost
  readonly registries: RegistryCatalog
  readonly requests: RequestContextStore
  readonly services: ServiceRegistry
  readonly hooks: HookPipeline
  readonly events: PluginEvents
  readonly jobs: PluginJobs
  readonly authorization?: PermissionResolver
  readonly migrations?: MigrationResult
  readonly pluginInstallations?: PluginInstallations
  readonly secrets?: SecretStore
  readonly configurations: PluginConfigurations
  enabledTenantPlugins(tenantId: string, tx: SqlExecutor): ReadonlySet<string> | Promise<ReadonlySet<string>>
  readonly platformNotify?: NotifyFacade
  readonly platformSms?: { readonly notify: NotifyFacade; ready(): Promise<boolean> }
  platformNotificationsAvailable(): Promise<boolean>
  isCurrentPlugin?(pluginId: string, candidate: string | null): boolean
  /** Whether the running release of a plugin may serve a publication that recorded this version. */
  runsPublishedPlugin?(pluginId: string, publishedVersion: string): boolean
  builderLintPlugins(enabled: ReadonlySet<string>): readonly string[]
  builderPanelPlugins(enabled: ReadonlySet<string>): readonly string[]
  listClientBundles(tenantId: string): Promise<readonly ClientPluginBundle[]>
  readClientBundle(pluginId: string, version: string, entry: string): Promise<(ClientPluginBundle & { readonly bytes: Uint8Array<ArrayBuffer> }) | undefined>
  reloadPlugin(pluginId: string): Promise<void>
  stop(): Promise<void>
}

export async function migratePluginInstallation(options: PluginDiscoveryOptions & {
  readonly installationPool: DatabasePool
  readonly database: Pick<DatabasePools, 'withPlatform'>
}) {
  const discoveries = await discoverPlugins(options)
  const startup = preparePluginStartup(discoveries, kernelVersion)
  const inventory = new PluginInstallations(options.database)
  const { migrations, plan } = await migratePreparedInstallation(options.installationPool, options.plugins, discoveries, startup, inventory)
  const blocked = plan.failures.map(({ id, error }) => ({ id, code: error instanceof WfError ? error.code : 'plugin.verification_failed' }))
  return { ...migrations, blocked }
}

export async function createWrongformKernel(options: WrongformKernelOptions): Promise<WrongformKernel> {
  let discoveries = await discoverPlugins(options)
  const startup = preparePluginStartup(discoveries, kernelVersion)
  const pluginInstallations = options.installationPool && options.database ? new PluginInstallations(options.database) : undefined
  const installation = options.installationPool
    ? await migratePreparedInstallation(options.installationPool, options.plugins, discoveries, startup, pluginInstallations)
    : undefined
  const plan = installation?.plan ?? startup
  const recorded = installation?.recorded
  const migrations = installation?.migrations
  const database = options.database
  const enabledPluginIds: EnabledPluginIds = options.enabledPluginIds ?? (tenantId =>
    database ? database.withTenant(tenantId, tx => readEnabledTenantPlugins(tx, tenantId)) : new Set())
  const registries = createRegistryCatalog(enabledPluginIds)
  const requests = new RequestContextStore()
  const services = new ServiceRegistry()
  const hooks = new HookPipeline(enabledPluginIds, options.hookLogger)
  const events = new PluginEvents(requests, options.database)
  const jobs = new PluginJobs(registries.jobs, requests, enabledPluginIds, options.jobQueue, database)
  const secrets = options.database && options.secretKeys ? new SecretStore(options.database, options.secretKeys) : undefined
  const configurations = new PluginConfigurations(options.platformPluginConfig, options.database)
  const kv = options.database ? new PluginKv(options.database) : undefined
  const passwords = options.database ? createPasswordVerifier(options.database) : undefined
  const configureChannel = (selection: PlatformNotificationChannel | undefined) => selection && createPlatformNotify(selection, () => {
    const provider = registries.notifyChannels.get(selection.name)
    return provider && plugins.status(provider.pluginId)?.state === 'ready' && plan.installations.some(({ manifest }) =>
      manifest.id === provider.pluginId && manifest.trust === 'core') ? provider : undefined
  })
  const channel = configureChannel(options.platformNotify ? undefined : options.platformNotificationChannel)
  const smsChannel = configureChannel(options.platformSmsChannel)
  const platformNotify = options.platformNotify ?? channel?.notify
  const plugins: PluginHost = new PluginHost(registries, services, options.development, {
    hooks, events, jobs, requests, configurations, ...(options.logWriter ? { logWriter: options.logWriter } : {}),
    ...(secrets ? { secrets } : {}), ...(kv ? { kv } : {}), ...(passwords ? { passwords } : {}),
    ...(options.totp ? { totp: options.totp } : {}),
    ...(options.magicLinks ? { magicLinks: options.magicLinks } : {}),
    ...(options.localStorageFactories && { localStorageFactories: options.localStorageFactories }),
    ...(options.clamAvScans && { clamAvScans: options.clamAvScans }),
    ...(options.pdfRendererTransport && { pdfRendererTransport: options.pdfRendererTransport }),
    ...(options.ollamaTransport && { ollamaTransport: options.ollamaTransport }),
    ...(options.publicEgressFetch && { publicEgressFetch: options.publicEgressFetch }),
    ...(options.webhookPrivateTargets && { webhookPrivateTargets: options.webhookPrivateTargets }),
    ...(options.webhookPorts && { webhookPorts: options.webhookPorts }),
    ...(platformNotify ? { platformNotify } : {}),
  })
  await plugins.start(plan.installations, plan.failures)
  try {
    channel?.validate()
    smsChannel?.validate()
    if (recorded && pluginInstallations) {
      await pluginInstallations.recordStartup(plan, recorded.byId, id => plugins.status(id))
    }
  } catch (error) {
    const failures: unknown[] = [error]
    try { await plugins.stop() } catch (cleanup) { failures.push(cleanup) }
    if (failures.length > 1) throw new AggregateError(failures, 'Kernel startup and plugin cleanup failed', { cause: error })
    throw error
  }
  const authorization = options.database && createPermissionResolver(options.database, requests, events.local)
  function builderPlugins(enabled: ReadonlySet<string>, contribution: 'builderLints' | 'builderPanels') {
    return discoveries.flatMap(plugin => plugin.state === 'verified' && enabled.has(plugin.id) && plugins.status(plugin.id)?.state === 'ready'
      && plugin.manifest.contributes.includes(contribution) && clientBundleMetadata(plugin, 'builder') ? [plugin.id] : []).sort()
  }

  return {
    plugins, registries, requests, services, hooks, events, jobs, configurations, ...(secrets ? { secrets } : {}),
    ...(authorization ? { authorization } : {}),
    ...(migrations ? { migrations } : {}),
    ...(pluginInstallations ? { pluginInstallations } : {}),
    ...(platformNotify ? { platformNotify } : {}),
    ...(smsChannel && { platformSms: { notify: smsChannel.notify, ready: smsChannel.available } }),
    enabledTenantPlugins: (tenantId, tx) => options.enabledPluginIds?.(tenantId) ?? readEnabledTenantPlugins(tx, tenantId),
    platformNotificationsAvailable: channel?.available ?? (async () => platformNotify !== undefined),
    isCurrentPlugin(pluginId, candidate) {
      if (!candidate || plugins.status(pluginId)?.state !== 'ready') return false
      const plugin = discoveries.find(plugin => plugin.id === pluginId)
      const configured = options.plugins.find(plugin => plugin.id === pluginId)
      return plugin?.state === 'verified' && configured !== undefined && pluginCandidateDigest(configured.package, plugin.manifest) === candidate
    },
    runsPublishedPlugin(pluginId, publishedVersion) {
      const plugin = discoveries.find(plugin => plugin.id === pluginId)
      return plugin?.state === 'verified' && plugins.status(pluginId)?.state === 'ready' && runsPublishedPlugin(plugin.manifest, publishedVersion)
    },
    builderLintPlugins: enabled => builderPlugins(enabled, 'builderLints'),
    builderPanelPlugins: enabled => builderPlugins(enabled, 'builderPanels'),
    async listClientBundles(tenantId) {
      const enabled = await enabledPluginIds(tenantId)
      return discoveries.flatMap(plugin => {
        if (plugin.state !== 'verified' || !enabled.has(plugin.id) || plugins.status(plugin.id)?.state !== 'ready') return []
        return clientPluginEntryNames.flatMap(entry => clientBundleMetadata(plugin, entry) ?? [])
      })
    },
    async readClientBundle(pluginId, version, entry) {
      const selected = clientPluginEntryNames.find(name => name === entry)
      if (!selected || plugins.status(pluginId)?.state !== 'ready') return
      const plugin = discoveries.find(plugin => plugin.id === pluginId)
      if (plugin?.state !== 'verified' || plugin.manifest.version !== version) return
      return readVerifiedClientBundle(plugin, selected)
    },
    async reloadPlugin(pluginId) {
      let pendingDiscovery: typeof discoveries | undefined
      await plugins.reload(pluginId, async () => {
        const configured = options.plugins.find(plugin => plugin.id === pluginId)
        if (!configured) throw new WfError('plugin.not_found', `Plugin ${pluginId} is not configured`)
        const [refreshed] = await discoverPlugins({ ...options, plugins: [configured] })
        if (!refreshed) throw new WfError('plugin.not_found', `Plugin ${pluginId} could not be rediscovered`)
        const next = discoveries.map(plugin => plugin.id === pluginId ? refreshed : plugin)
        const plan = preparePluginStartup(next, kernelVersion, randomUUID())
        const admitted = pluginInstallations ? await pluginInstallations.checkReload(options.plugins, next, plan) : plan
        // A cycle or failed teardown leaves the existing discovery snapshot in effect.
        pendingDiscovery = next
        return admitted
      })
      if (pendingDiscovery) discoveries = pendingDiscovery
      await jobs.refreshWorker()
    },
    async stop() {
      authorization?.stop()
      try { await jobs.stopWorker() } finally { await plugins.stop() }
    },
  }
}

export { inboxActionNameSchema } from './plugins/inbox-actions.js'
export { maxEmailPdfBytes } from '@wrongform/schema'
export { aiFeatures, aiFeatureSchema, aiFeatureTargetsSchema, aiModelId, aiPiiPolicySchema, aiPrivacySettingsSchema, aiProviderName, aiTargetSchema } from '@wrongform/schema'
export { aiUsageGroupSchema, aiUsageMonthSchema, aiUsageReportSchema, aiUsageTotalsSchema, platformAiUsageItemSchema, platformAiUsageReportSchema } from '@wrongform/schema'
export type { AiUsageGroup, AiUsageReport, PlatformAiUsageReport } from '@wrongform/schema'
export { workflowAssigneeSchema, notificationIdSchema, workflowFailureNoticeTargetSchema, workflowNoticeTargetSchema, workflowNotificationKindSchema, workflowNotificationPreferencesPatchSchema, workflowNotificationPreferencesSchema, workflowNotificationSchema, workflowNotificationTargetSchema, workflowNotificationsSchema } from '@wrongform/schema'
export { workflowActionContextSchema, workflowActionDecisionSchema, workflowActionInputSchema, workflowActionSummaryKeysSchema, workflowActionSummaryValueSchema } from '@wrongform/schema'
export { workflowTrackingResponseSchema, workflowTrackingStepSchema } from '@wrongform/schema'
export { workflowAnalyticsListSchema, workflowAnalyticsSchema } from '@wrongform/schema'

export { normalizeJsonSchema } from '@wrongform/schema'

export { checkoutFieldMappingSchema, paymentFieldPropsSchema, paymentQuoteAmountSchema } from '@wrongform/schema'

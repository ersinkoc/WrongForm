import { hkdfSync } from 'node:crypto'
import {
  createIdentityMagicLinks, createIdentitySessions, createIdentityTotp, createOllamaTransport,
  createPdfRendererTransport, createRateLimiter, createSafeFetch, createWebhookPortPolicy, createWrongformKernel, currentKey, EventDeliveries,
  EventProcessor, kernelVersion, loadInstallationKeys, Outbox, OutboxDispatcher, parseWrongformConfig,
  resolveInstallationPublicUrl, SecretStore, startEventWorker, TenantResponseKeyStore, WfError,
} from '@wrongform/kernel'
import type {
  ClamAvScan, CronScheduleClock, DatabaseDriver, DatabasePool, DatabasePools, FormProofFactory, FormSubmissionGuard,
  HookLogger, InspectableJobQueue, InstallationKeySource, McpTransport, MigrationResult, PluginJobQueue,
  SubscribeOutbox, TenantContentRouter, TransactionalJobQueue, WorkerJobQueue, WrongformConfig, WrongformKernel,
  WrongformKernelOptions,
} from '@wrongform/kernel'
import { createAuditRoute, createAuditVerificationRoute } from './api/audit.js'
import { createAuditChecksRoute, startNightlyAuditWorker } from './services/audit/nightly.js'
import { startMonthlyPartitionMaintenance } from './jobs/partitions.js'
import { loadAdminSpa } from './http/admin-spa.js'
import type { AdminSpa } from './http/admin-spa.js'
import { createAdminSubmissionScriptEdit } from './services/scripts/admin-submission-edit.js'
import { createAdminDraftScriptPreview } from './services/scripts/admin-draft-preview.js'
import { loadRuntimeSpa } from './http/runtime-spa.js'
import { createHttpApp } from './http/app.js'
import { loadBrowserAssets } from './http/browser-assets.js'
import { loadHttpListenerTls } from './http/listener.js'
import { createPluginAssets } from './http/plugin-assets.js'
import { startServer } from './main.js'
import type { ServerOptions } from './main.js'
import { createDraftGateway } from './realtime/gateway.js'
import type { SubscribeRealtime } from './realtime/gateway.js'
import { resolveTenantDraftSource } from './realtime/tenant-drafts.js'
import { createBlockRoutes } from './services/blocks/block-routes.js'
import { createBuilderCatalogRoutes } from './services/builder-catalog/catalog-routes.js'
import { createDraftRoutes } from './services/drafts/draft-routes.js'
import { createDraftService } from './services/drafts/draft-service.js'
import { startDraftHistoryWorker } from './services/drafts/draft-retention.js'
import { createResponseRetentionJob, startResponseRetentionWorker } from './services/gdpr/response-retention.js'
import { createFileAccessRoutes } from './services/files/file-access-routes.js'
import { registerResponseExportNotice } from './services/exports/ready-notice.js'
import { createResponseExportRoutes } from './services/exports/export-routes.js'
import { createDocumentDraftPreviewRoute, createPublishedTemplatePreviewRoute } from './services/documents/draft-preview.js'
import { createDocumentDraftTemplateOptionsRoute } from './services/documents/draft-template-options.js'
import { createPdfOverlaySourceRoutes } from './services/documents/overlay-source-routes.js'
import { createDocumentReadRoutes } from './services/documents/read-routes.js'
import { createDocumentPreviewWorker, startDocumentPreviewWorker } from './services/documents/preview-worker.js'
import { createRespondentReceiptDocumentRoutes } from './services/documents/receipt-routes.js'
import { resolveDocumentProvider, createDocumentRenderJob, registerDocumentRenderRequests, startDocumentRenderWorker } from './services/documents/render-jobs.js'
import { createDocumentTemplateRoutes } from './services/documents/document-template-routes.js'
import { createDocumentPdfElementsRoute } from './services/documents/document-elements.js'
import { createDocumentSigningProvidersRoute } from './services/documents/signing.js'
import { createDocumentRenderRoutes } from './services/documents/render-routes.js'
import { createDocumentBatchRoutes } from './services/documents/bulk.js'
import { createDocumentBatchJob, registerDocumentBatchRequests, startDocumentBatchWorker } from './services/documents/bulk-worker.js'
import { createDocumentVerifyRoutes } from './services/documents/verify.js'
import { createExportScheduleRoutes } from './services/exports/schedule-routes.js'
import { createExportScheduleDispatcher, startExportScheduleWorker } from './services/exports/schedule-worker.js'
import { createResponseExportJob } from './services/exports/response-job.js'
import { registerResponseExportRequests, startResponseExportWorker } from './services/exports/response-worker.js'
import { createProtectedFileContent } from './services/files/protected-file-content.js'
import { registerFileScan } from './services/files/file-scan.js'
import { createFormMediaRoutes } from './services/files/form-media-routes.js'
import { createRespondentMediaRoute } from './services/files/respondent-media-route.js'
import { createClamAvScan } from './services/files/clamav.js'
import { configuredUploadStorage } from './services/files/configured-storage.js'
import { createLocalStorage } from './services/files/local-driver.js'
import { createRespondentUploadRoutes } from './services/files/upload-routes.js'
import { startExpiredExportCleanupWorker } from './services/exports/retention.js'
import { startOrphanUploadCleanupWorker } from './services/files/upload-retention.js'
import { createUploadStagingCleanup, startUploadStagingCleanupWorker } from './services/files/upload-staging-cleanup.js'
import { createFormCommentRoutes } from './services/comments/comment-routes.js'
import { createFormResponseDistributionsRoute } from './services/forms/response-distributions.js'
import { createWorkflowAnalyticsRoutes } from './services/workflow/analytics.js'
import { createFormAnalyticsRoutes } from './services/forms/analytics-routes.js'
import { dashboardReportDeliveryConsumer, registerDashboardReportDelivery } from './services/forms/dashboard-report-delivery.js'
import { createDashboardReportDispatcher, startDashboardReportDispatcher } from './services/forms/dashboard-report-dispatcher.js'
import { createDashboardRoutes } from './services/forms/dashboard-routes.js'
import { createMcpRoutes } from './services/mcp/mcp-routes.js'
import { createFormRoutes } from './services/forms/form-routes.js'
import { createWorkflowDelegationRoutes } from './services/workflow/delegation.js'
import { createWorkflowNotificationRoutes } from './services/notifications/routes.js'
import { createWorkflowNotificationPreferencesRoutes } from './services/notifications/preferences.js'
import { registerWorkflowNotifications } from './services/notifications/workflow.js'
import { createWorkflowBatchApprovalRoute, createWorkflowTaskDecisionRoute } from './services/workflow/decisions.js'
import { assignWorkflowTask, createWorkflowTaskListRoute } from './services/workflow/tasks.js'
import { createWorkflowClassificationJob, registerWorkflowClassificationRequests, startWorkflowClassificationWorker } from './services/workflow/classification-action.js'
import { registerWorkflowWorkRequests, startWorkflowWorkQueue } from './services/workflow/dispatch.js'
import { startAssignedTenantWorkers } from './services/workflow/assigned-workers.js'
import type { AssignedTenantQueues } from './services/workflow/assigned-workers.js'
import { internalWorkflowHost } from './services/workflow/host.js'
import { createResponseWorkflowRoutes } from './services/workflow/runs.js'
import { createWorkflowDocumentAction } from './services/workflow/document-action.js'
import { registerWorkflowWebhookDelivery } from './services/workflow/webhook-action.js'
import { createWorkflowReviews } from './services/workflow/review.js'
import { createWorkflowRuntime } from './services/workflow/runtime.js'
import { createWorkflowStepInvocation } from './services/workflow/step-execution.js'
import { registerWorkflowCoreTriggers } from './services/workflow/triggers.js'
import { createWorkflowActionIssuer } from './services/workflow/action-token.js'
import { createWorkflowActionRoutes } from './services/workflow/action-links.js'
import { createWorkflowTrackingRoute } from './services/workflow/tracking.js'
import { createWorkflowTrackingRecoveryRoute, registerWorkflowTrackingRecovery } from './services/workflow/tracking-recovery.js'
import { createWorkflowSimulationRoute } from './services/workflow/simulate.js'
import { createWorkflowDefinitionRoutes } from './services/workflow/definitions.js'
import { createWorkflowCatalogueRoute, createWorkflowMemberRoute } from './services/workflow/catalog.js'
import { createSubmissionBulkRoute } from './services/submissions/bulk.js'
import { createSubmissionAssigneesRoute } from './services/submissions/assignees.js'
import { createResponseNoticeReader } from './services/submissions/response-notices.js'
import { createSubmissionDetailRoute } from './services/submissions/detail.js'
import { createPrivacySubjectHash } from './services/gdpr/request-address.js'
import { createProtectedResponseValues } from './services/submissions/protected-values.js'
import { startResponseKeyMaintenance } from './services/submissions/response-key-maintenance.js'
import { createSubmissionEditContextRoute, createSubmissionEditOptionsRoute, createSubmissionMetadataRoute } from './services/submissions/edit.js'
import { createSubmissionRemovalRoute } from './services/submissions/removal.js'
import { createSubmissionNoteMentionsRoute, createSubmissionNoteRoute } from './services/submissions/notes.js'
import { createPrivacyErasureRoutes } from './services/gdpr/erasure-routes.js'
import { createPrivacyErasureJob } from './services/gdpr/erasure-job.js'
import { registerPrivacyErasureRequests, startPrivacyErasureWorker } from './services/gdpr/erasure-worker.js'
import { createPrivacyDownloadRoutes } from './services/gdpr/download-routes.js'
import { createTenantRetentionPolicyRoutes } from './services/gdpr/tenant-retention-policy.js'
import { createPrivacyRequestRoutes } from './services/gdpr/request-routes.js'
import { createLegalHoldManagementRoutes } from './services/legal-hold/management-routes.js'
import { createPrivacyExportJob } from './services/gdpr/export-job.js'
import { registerPrivacyExportRequests, startPrivacyExportWorker } from './services/gdpr/export-worker.js'
import { createSubmissionCorrectionRoute } from './services/submissions/corrections.js'
import { createInboxActionRoutes } from './services/submissions/inbox-actions.js'
import { createSubmissionListRoute } from './services/submissions/list.js'
import { createSavedViewRoutes } from './services/submissions/saved-views.js'
import { createFormLinkRoutes } from './services/links/link-routes.js'
import { createRuntimeLinkRoutes } from './services/links/runtime-link-routes.js'
import { loadEmbedScript } from './http/embed-js.js'
import { createTlsPermissionApp } from './http/tls-permission.js'
import { createCustomDomainRouter } from './http/custom-domain-router.js'
import { createRespondentProofRoute } from './services/respondent/pow-routes.js'
import { createRuntimeResumeRoutes } from './services/respondent/runtime-resume-routes.js'
import { createRespondentDataSourceRoute } from './services/respondent/session-data-source-route.js'
import { createRespondentDatasetRoute } from './services/respondent/session-dataset-route.js'
import { startAnalyticsRollupWorker } from './services/respondent/analytics-rollup.js'
import { startAnalyticsPartitionWorker } from './services/respondent/analytics-partitions.js'
import { createRespondentAnalyticsRoute } from './services/respondent/session-analytics-route.js'
import { createRespondentPaymentQuoteRoute } from './services/payments/quote-route.js'
import { createRespondentPaymentIntentRoute } from './services/payments/intent-route.js'
import { postRespondentCheckoutReturnRoute, respondentCheckoutReturnRoute } from './services/payments/return-route.js'
import { createPaymentWebhookRoute } from './services/payments/webhook-route.js'
import { createGoogleSheetsDeliveryJob, googleSheetsDeliveryConsumer, registerGoogleSheetsDelivery, startGoogleSheetsDeliveryWorker } from './services/integrations/google-sheets-delivery.js'
import { createGoogleSheetsDeliveryTransport, createGoogleSheetsRoutes } from './services/integrations/google-sheets.js'
import { createPaymentRefundRefreshRoute, createPaymentRefundRoute } from './services/payments/refund-route.js'
import { createMapService } from './services/maps/map-service.js'
import { createRespondentMapRoutes } from './services/respondent/session-map-routes.js'
import { createRespondentClockRoute } from './services/respondent/session-clock-route.js'
import { createRespondentDraftRoute } from './services/respondent/session-draft-route.js'
import { createRespondentEditRoutes } from './services/submissions/respondent-edit.js'
import { createRespondentSubmitRoute } from './services/submissions/submission-route.js'
import { createRespondentLocaleRoute, createRespondentReadRoute } from './services/respondent/session-read-route.js'
import { createRespondentRemoteValidatorRoute } from './services/respondent/session-remote-validator-route.js'
import { startRespondentRetentionWorker } from './services/respondent/session-retention.js'
import { createRespondentResumeRoutes } from './services/respondent/session-resume-routes.js'
import { createRespondentStartRoute } from './services/respondent/session-routes.js'
import { createRespondentVerificationRoutes } from './services/respondent/session-verification-routes.js'
import type { VerificationDelivery } from './services/respondent/session-verification-routes.js'
import { createAiPriceRoutes } from './services/ai/price-routes.js'
import { createPlatformAiUsageRoute } from './services/ai/platform-usage.js'
import { createAskAggregateRoute } from './services/ai/ask.js'
import { createSubmissionAnalysisPreviewRoute } from './services/ai/submission/preview-route.js'
import { createSubmissionInsightsRoute } from './services/ai/submission/insights-route.js'
import { createSubmissionExtractionInsightRoute } from './services/ai/submission/extraction-insight-route.js'
import { createBuilderAiRoutes } from './services/ai/builder-routes.js'
import { createDigitizedOverlayRoutes } from './services/ai/digitize/overlay-routes.js'
import { createDigitizeImageRoutes } from './services/ai/digitize/image-sources.js'
import { createDigitizeJobRoutes } from './services/ai/digitize/routes.js'
import { createDigitizeJobWorker, registerDigitizeRequests, startDigitizeWorker } from './services/ai/digitize/worker.js'
import { createSubmissionTextAnalysisJob, registerSubmissionTextAnalysisRequests, startSubmissionTextAnalysisWorker } from './services/ai/submission/automatic-text.js'
import { createSubmissionDocumentAnalysisJob, registerSubmissionDocumentAnalysisRequests, startSubmissionDocumentAnalysisWorker } from './services/ai/submission/automatic-document.js'
import { createDigitizeSourceRoutes } from './services/ai/digitize/sources.js'
import { createTenantAi } from './services/ai/tenant-ai.js'
import { createAiSettingsRoutes } from './services/ai/settings-routes.js'
import { createFormPublicationRoutes } from './services/forms/publication-routes.js'
import { seedSystemTemplates } from './services/templates/system-templates.js'
import { createTemplateRoutes } from './services/templates/template-routes.js'
import { createAuthProvidersRoute } from './services/identity/auth-providers.js'
import { createOidcLoginRoutes } from './services/identity/oidc-login.js'
import { createSamlLoginRoutes } from './services/identity/saml-login.js'
import { createOidcProviderSettingsRoutes } from './services/identity/oidc-provider-settings.js'
import { createSamlProviderSettingsRoutes } from './services/identity/saml-provider-settings.js'
import { createSamlProviderMetadataRoute } from './services/identity/saml-provider-metadata.js'
import { createPasskeyLoginRoutes } from './services/identity/passkey-login.js'
import { createPasskeyMfaRoutes } from './services/identity/passkey-mfa.js'
import { createTenantAuthenticator } from './services/identity/api-key-http.js'
import { createInstallationSmtp, installationSmtpSchema, smtpChannelName, smtpPluginId } from './services/identity/installation-smtp.js'
import { activeMagicLinkProvider, createMagicLinkRoutes } from './services/identity/magic-link-http.js'
import { activePasswordProvider, createPasswordLoginRoute } from './services/identity/password-login.js'
import { createAccountPasswordRoutes } from './services/identity/account-password.js'
import { createPasswordRecoveryRoutes } from './services/identity/password-recovery-http.js'
import { activePasskeyProvider, createPasskeyManagementRoutes } from './services/identity/passkey-http.js'
import { createPlatformAuthenticator, createSessionAuthenticator } from './services/identity/session-http.js'
import { createScimDiscoveryRoutes } from './services/identity/scim-discovery.js'
import { createScimGroupRoutes } from './services/identity/scim-group-routes.js'
import { createScimUserRoutes } from './services/identity/scim-user-routes.js'
import { createScimProvisioningOptionsRoutes } from './services/identity/scim-provisioning-options.js'
import { createScimRoleSettingsRoutes } from './services/identity/scim-role-settings.js'
import { createTenantScriptRoutes } from './services/scripts/draft-routes.js'
import { createScimCredentialSettingsRoutes } from './services/identity/scim-credential-settings.js'
import { createResponseKeyCheckRoute, createResponseKeyInitializationRoute } from './services/submissions/response-key-check.js'
import { createTenantPasswordPolicyRoutes } from './services/identity/tenant-password-policy.js'
import { createTenantSessionSettingsRoutes } from './services/identity/tenant-session-settings.js'
import { createTenantApiKeyPolicyRoutes } from './services/identity/tenant-api-key-policy.js'
import { createTenantNetworkSettingsRoutes } from './services/identity/tenant-network-settings.js'
import { createTenantSsoSettingsRoutes } from './services/identity/tenant-sso-settings.js'
import { createTenantMfaSettingsRoutes } from './services/identity/tenant-mfa-settings.js'
import { createTenantSessionPolicy } from './services/identity/tenant-sso-policy.js'
import { createTenantNetworkPolicy } from './services/identity/tenant-network.js'
import { createTenantMemberSessionRoutes } from './services/identity/tenant-member-sessions.js'
import { createSessionManagementRoutes } from './services/identity/session-management.js'
import { registerFactorResetNotice } from './services/identity/factor-reset-notice.js'
import { createFactorResetRoute, createPlatformSessionRoute } from './services/identity/platform-sessions.js'
import { createSetupRoutes } from './services/identity/setup-http.js'
import { activeTotpProvider, createTotpRoutes, createTotpStatusRoute } from './services/identity/totp-http.js'
import { createPlatformPluginRoutes } from './services/plugins/platform-plugins.js'
import { createAdminPagesRoute } from './services/plugins/admin-pages.js'
import { createTenantPluginRoutes } from './services/plugins/tenant-plugins.js'
import { createTenantApiKeyRoutes } from './services/tenancy/api-key-routes.js'
import { registerTenantInvitationDelivery } from './services/tenancy/invitation-delivery.js'
import { createFormEmailRenderer } from './services/notify/form-email.js'
import { createFormEmailSender, createSmtpRelayPolicy } from './services/notify/form-email-delivery.js'
import { registerSlackDelivery, slackChannelName, slackDeliveryConsumers } from './services/notify/slack-delivery.js'
import { registerTeamsDelivery, teamsChannelName, teamsDeliveryConsumers } from './services/notify/teams-delivery.js'
import { registerWorkflowSlackDelivery, workflowSlackConsumer } from './services/workflow/slack-action.js'
import { registerWorkflowTeamsDelivery, workflowTeamsConsumer } from './services/workflow/teams-action.js'
import { registerSubmissionReceiptDelivery } from './services/notify/receipt-delivery.js'
import { registerWorkflowActionDelivery } from './services/notify/workflow-action-delivery.js'
import { registerWorkflowRespondentStatus } from './services/notify/workflow-respondent-status.js'
import { registerWorkflowDigestDelivery, registerWorkflowMemberEmail, startWorkflowDigestWorker } from './services/notify/workflow-member-delivery.js'
import { registerSubmissionCorrectionDelivery } from './services/notify/correction-delivery.js'
import { registerTeamNotificationDelivery } from './services/notify/team-delivery.js'
import { createSubmissionNotificationsRoute } from './services/notify/delivery-summary.js'
import { createTenantSmtpRoutes } from './services/notify/tenant-smtp-routes.js'
import { createTenantInvitationRoutes } from './services/tenancy/invitation-routes.js'
import { createTenantMemberRoutes } from './services/tenancy/member-routes.js'
import { createPlatformJobRoutes } from './services/tenancy/platform-jobs.js'
import { createPlatformTenancyRoutes } from './services/tenancy/platform-routes.js'
import { createTenantRoleRoutes } from './services/tenancy/role-routes.js'
import { createTenantSettingsRoutes } from './services/tenancy/tenant-settings.js'
import { createTenantWorkspaceRoutes } from './services/tenancy/workspace-routes.js'
import { createTenantWebhookRoutes } from './services/webhooks/settings.js'
import { createThemeRoutes } from './services/themes/settings.js'
import { createTenantDomainRoutes } from './services/domains/settings.js'
import { createDatasetRoutes } from './services/datasets/settings.js'
import { createDatasetRowRoutes } from './services/datasets/rows.js'
import { createThemeMediaRoutes } from './services/themes/media.js'
import { registerWebhookPlanning } from './services/webhooks/planning.js'
import { startWebhookDeliveryWorker, WebhookDeliveries } from './services/webhooks/delivery.js'
import { createWebhookDeliveryRoutes } from './services/webhooks/history.js'
import { registerWebhookOwnerNotices } from './services/webhooks/disable.js'
import { createHttpTelemetry } from './telemetry/http-telemetry.js'
import type { HttpTelemetry } from './telemetry/http-telemetry.js'
import { createQueueMetrics } from './telemetry/queue-metrics.js'

interface ConfiguredQueue extends CronScheduleClock, PluginJobQueue, TransactionalJobQueue, WorkerJobQueue, InspectableJobQueue {
  start(): Promise<void>
}

export interface ConfiguredServerOptions {
  readonly config: unknown
  readonly directory: string
  readonly database: DatabasePools
  readonly tenantContent?: TenantContentRouter
  readonly installationPool: DatabasePool
  readonly queue: ConfiguredQueue
  readonly assignedQueues?: AssignedTenantQueues
  readonly subscribe: SubscribeOutbox
  readonly realtime?: {
    readonly drafts: SubscribeRealtime
    readonly presence: SubscribeRealtime
    readonly notifications?: SubscribeRealtime
    readonly dedicatedDrafts?: { readonly driver: DatabaseDriver; readonly subscribe: (url: string) => SubscribeRealtime }
  }
  readonly closeInfrastructure: () => Promise<void>
  readonly hookLogger: HookLogger
  readonly logWriter?: NonNullable<WrongformKernelOptions['logWriter']>
  readonly corePackages?: ReadonlyMap<string, string>
  readonly platformPluginConfig?: Readonly<Record<string, unknown>>
  readonly platformNotify?: NonNullable<WrongformKernelOptions['platformNotify']>
  readonly respondentPhoneVerification?: VerificationDelivery
  readonly platformNotificationChannel?: NonNullable<WrongformKernelOptions['platformNotificationChannel']>
  readonly development?: boolean
  readonly workerReadinessSocket?: string
  readonly metrics?: { readonly hostname: string; readonly port: number; readonly tokenDigest: Uint8Array }
  readonly http?: {
    readonly hostname: string
    readonly port: number
    readonly adminDirectory: string
    readonly runtimeDirectory?: string
    readonly browserDirectory: string
    readonly setupKeyDigest?: Uint8Array
  }
}

const readinessTenant = 'tnt_00000000000000000000000000'
const assignedConsumerIds: readonly string[] = [
  ...slackDeliveryConsumers, ...teamsDeliveryConsumers, googleSheetsDeliveryConsumer, workflowSlackConsumer, workflowTeamsConsumer,
  dashboardReportDeliveryConsumer,
  'audit.audit-core-events', 'core.queue-workflow-advance', 'core.queue-workflow-step', 'core.queue-workflow-timer',
  'core.workflow-created', 'core.workflow-status', 'core.notify-task-assigned', 'core.notify-task-reminded',
  'core.notify-task-reassigned', 'core.notify-run-failed', 'core.send-workflow-member-email', 'core.send-workflow-digest', 'core.queue-team-notifications', 'core.send-team-notification',
  'core.deliver-workflow-step-inbox',
  'core.queue-submission-document-analysis', 'core.queue-clean-submission-document-analysis',
  'core.send-submission-receipt', 'core.send-submission-receipt-pdf', 'core.send-submission-correction', 'core.send-workflow-approval', 'core.send-workflow-respondent-status', 'core.scan-file',
  'core.plan-webhook-deliveries', 'core.plan-webhook-owner-notices', 'core.send-webhook-owner-notice', 'core.request-document',
  'core.request-document-batch', 'core.request-export', 'core.request-privacy-export', 'core.request-privacy-erasure', 'core.deliver-workflow-webhook', 'core.notify-export-ready',
  'core.queue-submission-text-analysis', 'core.queue-workflow-classification', 'core.request-digitize',
]

function readiness(database: DatabasePools, kernel: WrongformKernel, config: WrongformConfig, migrations: MigrationResult) {
  const entries = Object.entries({ ...migrations.plugins, core: migrations.core }).map(([owner, history]) =>
    [owner, [...history.applied, ...history.skipped]] as const)
  const required = Object.fromEntries(entries)
  const critical = config.plugins.filter(plugin => plugin.trust === 'core')
  return {
    async postgres() {
      const [app, platform] = await Promise.all([
        database.withTenant(readinessTenant, tx => tx.query('SELECT true AS ready')),
        database.withPlatform('identity', tx => tx.query('SELECT true AS ready')),
      ])
      return app[0]?.ready === true && platform[0]?.ready === true
    },
    async migrations() {
      return database.withPlatform('migrations', async tx => {
        const [row] = await tx.query(`
          SELECT NOT EXISTS (
            SELECT 1 FROM jsonb_each($1::jsonb) AS required(owner, names)
            CROSS JOIN LATERAL jsonb_array_elements_text(required.names) AS files(name)
            WHERE NOT EXISTS (SELECT 1 FROM core.schema_migrations m WHERE m.owner = required.owner AND m.name = files.name)
          ) AS ready
        `, [required])
        return row?.ready === true
      })
    },
    criticalPlugins: () => critical.every(plugin => kernel.plugins.status(plugin.id)?.state === 'ready'),
  }
}

function configuredFileScan(kernel: WrongformKernel, config: WrongformConfig) {
  if (!config.antivirus) return
  const pluginId = 'antivirus-clamav'
  const scanner = kernel.registries.antivirus.get(`${pluginId}/clamav`)
  if (!scanner || kernel.plugins.status(pluginId)?.state !== 'ready'
    || !config.plugins.some(plugin => plugin.id === pluginId && plugin.trust === 'core')) {
    throw new WfError('validation.wrongform_antivirus', 'The configured ClamAV plugin is unavailable')
  }
  const settings = scanner.configSchema.parse(config.antivirus)
  return (stream: Parameters<ClamAvScan>[0]) => scanner.scan(stream, settings)
}

function formProtectionReady(kernel: WrongformKernel, config: WrongformConfig) {
  return kernel.plugins.status('antiabuse')?.state === 'ready'
    && config.plugins.some(plugin => plugin.id === 'antiabuse' && plugin.trust === 'core')
}

function configuredFormSubmissionGuard(kernel: WrongformKernel, config: WrongformConfig): FormSubmissionGuard | undefined {
  if (!formProtectionReady(kernel, config)) return
  try {
    const provider = kernel.services.use('antiabuse.submit')
    if (typeof provider === 'function') return provider as FormSubmissionGuard
  } catch (error) {
    if (!(error instanceof WfError) || error.code !== 'plugin.service_not_found') throw error
  }
}

function configuredFormProof(kernel: WrongformKernel, config: WrongformConfig, masterKey: InstallationKeySource) {
  if (!formProtectionReady(kernel, config)) return
  const provider = kernel.services.use('antiabuse.proof')
  if (typeof provider !== 'function') throw new WfError('plugin.unavailable', 'The form proof provider is unavailable')
  const key = Buffer.from(hkdfSync('sha256', currentKey(masterKey), 'wrongform', 'wrongform.form-proof.v1', 32))
  return (provider as FormProofFactory)(key)
}

export async function startConfiguredServer(options: ConfiguredServerOptions, signal?: AbortSignal) {
  const { installationPool, database, queue, subscribe, closeInfrastructure, hookLogger, http } = options
  let startedKernel: WrongformKernel | undefined
  let telemetry: HttpTelemetry | undefined
  const close = async () => {
    try { await telemetry?.stop() } finally { await closeInfrastructure() }
  }
  let processOptions: ServerOptions
  try {
    signal?.throwIfAborted()
    const config = parseWrongformConfig(options.config)
    const httpOptions = config.mode === 'worker' ? null : http
    const pdfWorkerRendering = config.mode === 'api' && config.pdfWorkerRendering === true
    if (httpOptions === undefined) throw new WfError('validation.server_http', 'HTTP mode requires the admin and browser distributions')
    const tls = httpOptions && config.httpTls ? await loadHttpListenerTls(config.httpTls) : undefined
    const masterKey = await loadInstallationKeys(database, Buffer.from(config.masterKey, 'base64'))
    const secretKeys = masterKey.secrets
    const reportPreviewFailure = () => hookLogger.warn({}, 'Document preview transport failed')
    const previewBridge = pdfWorkerRendering ? { database, keys: secretKeys,
      ...(options.tenantContent && { content: options.tenantContent }),
      report: reportPreviewFailure } : undefined
    const workerPreviewEnabled = config.mode === 'worker' && config.pdfRenderer !== undefined
    const googleSheetsCredentials = config.googleSheets && { ...config.googleSheets,
      net: { fetch: createSafeFetch(['oauth2.googleapis.com', 'sheets.googleapis.com']) } }
    const googleSheets = googleSheetsCredentials && { secrets: new SecretStore(database, secretKeys),
      transport: createGoogleSheetsDeliveryTransport(config.publicUrl, googleSheetsCredentials) }
    const reportSheetsDeliveryFailure = (stage: 'write' | 'fail') => hookLogger.error({ stage }, 'Google Sheets delivery worker operation failed')
    const { sessionTtlHours, mfaRequiredForPlatformAdmins, trustedProxies } = config.security
    const sessions = createIdentitySessions(database, { masterKey: masterKey.current, sessionTtlHours, mfaRequiredForPlatformAdmins })
    const automaticSmtp = !options.platformNotify && !options.platformNotificationChannel
    const installationSmtp = automaticSmtp && !config.smtp && config.plugins.some(plugin => plugin.id === smtpPluginId && plugin.trust === 'core')
      ? createInstallationSmtp(new SecretStore(database, secretKeys)) : undefined
    const smtpChannel: WrongformKernelOptions['platformNotificationChannel'] = automaticSmtp && config.smtp
      ? { name: smtpChannelName, config: config.smtp }
      : installationSmtp && { name: smtpChannelName, resolveConfig: installationSmtp.resolveConfig }
    const notificationChannel = options.platformNotificationChannel ?? (smtpChannel && { ...smtpChannel, ...(signal && { signal }) })
    const smsChannel = !options.respondentPhoneVerification && config.sms
      ? { name: config.sms.channel, config: config.sms.config, ...(signal && { signal }) } : undefined
    const kernel = await createWrongformKernel({
      directory: options.directory, plugins: config.plugins, installationPool, database, jobQueue: queue, secretKeys, hookLogger,
      localStorageFactories: new Map([['storage-local', createLocalStorage]]),
      clamAvScans: new Map([['antivirus-clamav', createClamAvScan()]]),
      ...(config.pdfRenderer && { pdfRendererTransport: createPdfRendererTransport(config.pdfRenderer) }),
      ...(config.ollama && { ollamaTransport: createOllamaTransport(config.ollama) }),
      publicEgressFetch: createSafeFetch(['*']),
      ...(config.security.webhookPrivateTargets && { webhookPrivateTargets: config.security.webhookPrivateTargets }),
      ...(config.security.webhookPorts && { webhookPorts: config.security.webhookPorts }),
      totp: createIdentityTotp(database, { masterKey: masterKey.current, secretKeys, sessionTtlHours, mfaRequiredForPlatformAdmins }),
      magicLinks: createIdentityMagicLinks(database, sessions, { publicUrl: config.publicUrl }),
      ...(options.logWriter && { logWriter: options.logWriter }),
      ...(options.corePackages && { corePackages: options.corePackages }),
      ...(options.platformPluginConfig && { platformPluginConfig: options.platformPluginConfig }),
      ...(options.platformNotify && { platformNotify: options.platformNotify }),
      ...(notificationChannel && { platformNotificationChannel: notificationChannel }),
      ...(smsChannel && { platformSmsChannel: smsChannel }),
      ...(options.development !== undefined && { development: options.development }),
    })
    startedKernel = kernel
    const analytics = kernel.plugins.status('analytics')?.state === 'ready'
      && config.plugins.some(plugin => plugin.id === 'analytics' && plugin.trust === 'core')
      ? kernel.services.use('analytics.select-events') : undefined
    const analyticsAvailable = typeof analytics === 'function'
    type AnalyticsRetentionStarter = (queue: Parameters<typeof startAnalyticsRollupWorker>[0],
      database: Parameters<typeof startAnalyticsRollupWorker>[1],
      content?: Parameters<typeof startAnalyticsRollupWorker>[3]) => Promise<() => Promise<void>>
    const isAnalyticsRetentionStarter = (value: unknown): value is AnalyticsRetentionStarter =>
      typeof value === 'function'
    const startAnalyticsRetention = analyticsAvailable ? kernel.services.use('analytics.retention') : undefined
    const keyRing = masterKey.responses
    const useLocalProvider = config.plugins.some(plugin => plugin.id === 'kms-local' && plugin.trust === 'core')
      && kernel.plugins.status('kms-local')?.state === 'ready'
    const provider = useLocalProvider ? kernel.registries.kmsProviders.get('kms-local/local') : undefined
    const responseKeys = new TenantResponseKeyStore(provider ? keyRing.withProvider(provider) : keyRing)
    const responseValues = createProtectedResponseValues(responseKeys, createPrivacySubjectHash(masterKey))
    const protectedFiles = createProtectedFileContent(responseKeys)
    const { platformNotify, platformNotificationsAvailable } = kernel
    const phoneDelivery = options.respondentPhoneVerification ?? kernel.platformSms
    if (smsChannel) options.logWriter?.info({ channel: smsChannel.name }, 'Form SMS channel configured')
    const maps = httpOptions && config.maps ? createMapService({ provider: kernel.registries.mapProviders.get(config.maps.provider),
      config: config.maps.config, publicUrl: config.publicUrl, version: kernelVersion }) : undefined
    const { outbox, consumers, local } = kernel.events
    const secrets = kernel.secrets
    if (!outbox || !kernel.authorization || !kernel.migrations) {
      throw new WfError('server.infrastructure_unavailable', 'The configured kernel has incomplete infrastructure')
    }
    const { resolvePermissions } = kernel.authorization
    registerTenantInvitationDelivery({ consumers, ...(platformNotify && { notify: platformNotify }), publicUrl: config.publicUrl, secretKeys })
    if (platformNotify) registerFactorResetNotice({ consumers, notify: platformNotify, available: platformNotificationsAvailable, publicUrl: config.publicUrl })
    const renderFormEmail = await createFormEmailRenderer()
    const requireSmtpRelay = createSmtpRelayPolicy(config.security.tenantSmtpRelays, async () => {
      if (notificationChannel?.name !== smtpChannelName) return
      const selected = notificationChannel.resolveConfig ? await notificationChannel.resolveConfig() : notificationChannel.config
      return installationSmtpSchema.safeParse(selected).data?.url
    })
    const sendFormEmail = createFormEmailSender({
      requireRelay: requireSmtpRelay,
      platformAvailable: platformNotificationsAvailable,
      provider: () => kernel.registries.notifyChannels.get(smtpChannelName),
      ...(secrets && { secrets }),
      ...(platformNotify && { platform: platformNotify }),
    })
    const storage = configuredUploadStorage(config.storage, name => {
      const pluginId = `storage-${name}`
      if (kernel.plugins.status(pluginId)?.state !== 'ready'
        || !config.plugins.some(plugin => plugin.id === pluginId && plugin.trust === 'core')) return
      return kernel.registries.storage.get(`${pluginId}/${name}`)
    })
    registerSubmissionReceiptDelivery({ consumers, registries: kernel.registries, render: renderFormEmail, send: sendFormEmail,
      tracking: { masterKey, publicUrl: config.publicUrl }, ...(storage && { storage }) })
    registerSubmissionCorrectionDelivery({ consumers, masterKey, publicUrl: config.publicUrl, contactKeys: responseKeys,
      render: renderFormEmail, send: sendFormEmail })
    registerTeamNotificationDelivery({
      consumers, secretKeys, publicUrl: config.publicUrl, render: renderFormEmail, send: sendFormEmail,
    })
    const slack = kernel.secrets && config.plugins.some(plugin => plugin.id === 'notify-slack' && plugin.trust === 'core')
      ? { secrets: kernel.secrets, provider: () =>
        kernel.plugins.status('notify-slack')?.state === 'ready' ? kernel.registries.notifyChannels.get(slackChannelName) : undefined }
      : undefined
    if (slack) registerSlackDelivery({ consumers, ...slack })
    const teams = kernel.secrets && config.plugins.some(plugin => plugin.id === 'notify-teams' && plugin.trust === 'core')
      ? { secrets: kernel.secrets, provider: () =>
        kernel.plugins.status('notify-teams')?.state === 'ready' ? kernel.registries.notifyChannels.get(teamsChannelName) : undefined }
      : undefined
    if (teams) registerTeamsDelivery({ consumers, ...teams })
    if (googleSheets) registerGoogleSheetsDelivery(consumers, queue)
    registerWorkflowSlackDelivery(consumers, database, slack)
    registerWorkflowTeamsDelivery(consumers, database, teams)
    registerWorkflowActionDelivery({ consumers, masterKey, publicUrl: config.publicUrl, render: renderFormEmail, send: sendFormEmail })
    registerWorkflowRespondentStatus({ consumers, masterKey, publicUrl: config.publicUrl, render: renderFormEmail, send: sendFormEmail, contactKeys: responseKeys })
    registerWorkflowTrackingRecovery({ consumers, masterKey, publicUrl: config.publicUrl, render: renderFormEmail, send: sendFormEmail, contactKeys: responseKeys })
    registerWorkflowMemberEmail({ consumers, publicUrl: config.publicUrl, render: renderFormEmail, send: sendFormEmail,
      ...(options.tenantContent && { content: options.tenantContent }) })
    registerWorkflowDigestDelivery({ consumers, publicUrl: config.publicUrl, render: renderFormEmail, send: sendFormEmail })
    registerWorkflowCoreTriggers(consumers, kernel.registries)
    registerWorkflowWebhookDelivery({ database, kernel, consumers })
    registerWorkflowNotifications(consumers, true, options.tenantContent)
    registerWorkflowClassificationRequests(consumers, queue)
    registerWorkflowWorkRequests(consumers, queue)
    registerResponseExportRequests(consumers, queue)
    registerDocumentRenderRequests(consumers, queue)
    registerDigitizeRequests(consumers, queue)
    registerSubmissionTextAnalysisRequests(consumers, queue)
    registerSubmissionDocumentAnalysisRequests(consumers, queue)
    registerDocumentBatchRequests(consumers, queue)
    registerPrivacyExportRequests(consumers, queue)
    registerPrivacyErasureRequests(consumers, queue)
    if (analyticsAvailable) registerDashboardReportDelivery({ kernel, send: sendFormEmail, smtpAvailable: sendFormEmail.available,
      render: renderFormEmail, publicUrl: config.publicUrl, pinKeys: secretKeys })
    registerResponseExportNotice({ consumers, database, send: sendFormEmail, render: renderFormEmail, publicUrl: config.publicUrl })
    registerWebhookPlanning(consumers)
    registerWebhookOwnerNotices({ consumers, publicUrl: config.publicUrl, ...(platformNotify && { notify: platformNotify }) })
    signal?.throwIfAborted()
    await queue.start()
    signal?.throwIfAborted()

    const rateLimiter = createRateLimiter(database, { secret: masterKey.current })
    const deliveries = new EventDeliveries(database, new EventProcessor(outbox, consumers, undefined, undefined, queue),
      queue, undefined, { kind: 'primary' })
    const scan = configuredFileScan(kernel, config)
    if (scan && !storage) throw new WfError('validation.wrongform_antivirus', 'Private file storage is required for ClamAV scanning')
    registerFileScan({ consumers, protection: protectedFiles, ...(storage && { storage }), ...(scan && { scan }) })
    const reportStagingCleanupFailure = () => hookLogger.warn({}, 'Private upload staging cleanup failed')
    const stagingCleanup = storage && createUploadStagingCleanup({
      withTenant: (tenantId, run) => database.withTenant(tenantId, authority => options.tenantContent
        ? options.tenantContent.write(tenantId, authority, run)
        : run(authority)),
    }, storage)
    const tenantAi = createTenantAi({ database, kernel, rateLimiter })
    const documentRenderJob = createDocumentRenderJob({ database, kernel, storage, publicUrl: config.publicUrl })
    const workflowDocument = createWorkflowDocumentAction(database, kernel, storage !== undefined)
    const invokeWorkflowStep = createWorkflowStepInvocation(kernel, (input, evaluate) => internalWorkflowHost(input, evaluate, workflowDocument))
    const workflowRuntime = {
      registries: kernel.registries, assign: assignWorkflowTask, invoke: invokeWorkflowStep,
      prepareReview: createWorkflowReviews(kernel, masterKey), issueExternalAction: createWorkflowActionIssuer(masterKey),
    }
    const base = { kernel, closeInfrastructure: close }
    const worker: Extract<ServerOptions, { mode: 'worker' }>['worker'] = {
      events: { consumers, dispatcher: new OutboxDispatcher(database, consumers, queue, local, { kind: 'primary' }), deliveries, queue, subscribe,
        report: stage => hookLogger.error({ stage }, 'Event worker operation failed') },
      reportJobFailure: stage => hookLogger.error({ stage }, 'Plugin job failed'),
      startExpiredExportCleanup: () => startExpiredExportCleanupWorker(database, queue, storage, config.maintenance?.pruneExpiredExports === true,
        () => hookLogger.warn({}, 'Expired export cleanup failed')),
      startExportSchedules: () => startExportScheduleWorker(queue, createExportScheduleDispatcher({
        database, kernel, clock: queue, storageAvailable: storage !== undefined,
        report: () => hookLogger.error({}, 'Export schedule transaction failed'),
      }), database),
      ...(analyticsAvailable && { startDashboardReports: () => startDashboardReportDispatcher(queue,
        createDashboardReportDispatcher({ database, kernel, clock: queue,
          report: () => hookLogger.error({}, 'Dashboard report schedule transaction failed'),
        }), database) }),
      startNightlyAudit: () => startNightlyAuditWorker(queue, database),
      startAnalyticsRollup: () => startAnalyticsRollupWorker(queue, database, analyticsAvailable, options.tenantContent),
      startAnalyticsPartitions: () => startAnalyticsPartitionWorker(queue, database, analyticsAvailable,
        skipped => hookLogger.warn({ skipped }, 'Analytics partition creation skipped occupied months')),
      startAnalyticsRetention: () => isAnalyticsRetentionStarter(startAnalyticsRetention)
        ? startAnalyticsRetention(queue, database, options.tenantContent)
        : Promise.resolve(async () => {}),
      startPartitionMaintenance: () => startMonthlyPartitionMaintenance(queue, database,
        table => hookLogger.error({ table }, 'Monthly partition maintenance failed')),
      startResponseKeyMaintenance: () => startResponseKeyMaintenance(queue, database, responseKeys,
        () => hookLogger.error({}, 'Response encryption maintenance failed')),
      startWorkflowDigest: () => startWorkflowDigestWorker(queue, database, outbox,
        () => hookLogger.error({}, 'Workflow digest transaction failed')),
      startWorkflowClassification: () => startWorkflowClassificationWorker(queue, createWorkflowClassificationJob(database, kernel, tenantAi),
        () => hookLogger.error({}, 'Workflow classification worker operation failed')),
      async startWorkflowWork() {
        const stopPrimary = await startWorkflowWorkQueue(queue, createWorkflowRuntime({
          ...workflowRuntime, outbox, requiredAssignment: 'shared',
        }), () => hookLogger.error({}, 'Workflow worker operation failed'))
        const { databaseTargets } = config
        const { assignedQueues } = options
        if (!assignedQueues || !databaseTargets || !Object.keys(databaseTargets).length) return stopPrimary
        const stopAssigned = startAssignedTenantWorkers(database, databaseTargets, assignedQueues,
          async (target, targetQueue, targetSubscribe, assignment) => {
            const placement = { kind: 'dedicated' as const, ...assignment, primary: database }
            const targetOutbox = new Outbox(target, kernel.events.catalog)
            const stopWorkflow = await startWorkflowWorkQueue(targetQueue, createWorkflowRuntime({ ...workflowRuntime,
              outbox: targetOutbox, requiredAssignment: placement }),
            () => hookLogger.error({}, 'Assigned workflow job failed'))
            const workers = [stopWorkflow]
            async function stopAssignedWorkers() {
              const failures: unknown[] = []
              for (const stop of workers.toReversed()) {
                try { await stop() } catch (error) { failures.push(error) }
              }
              if (failures.length) throw new AggregateError(failures, 'Assigned tenant worker shutdown failed')
            }
            try {
              if (analyticsAvailable) workers.push(await startAnalyticsPartitionWorker(targetQueue, target, true,
                skipped => hookLogger.warn({ skipped }, 'Assigned analytics partition creation skipped occupied months')))
              workers.push(await startWebhookDeliveryWorker(new WebhookDeliveries(target, kernel, targetQueue, undefined, placement),
                targetQueue, targetSubscribe, stage => hookLogger.error({ stage }, 'Assigned webhook worker operation failed')))
              const render = createDocumentRenderJob({
                database: target, kernel, storage, publicUrl: config.publicUrl, assignment: placement,
              })
              workers.push(await startDocumentRenderWorker(targetQueue, render,
                stage => hookLogger.error({ stage }, 'Assigned document worker operation failed')))
              if (workerPreviewEnabled) workers.push(startDocumentPreviewWorker(target,
                createDocumentPreviewWorker({ database: target, keys: secretKeys, requests: kernel.requests, assignment: placement,
                  resolve: (authority, tenantId) => resolveDocumentProvider(authority, kernel, tenantId) }), reportPreviewFailure, placement.tenantId))
              workers.push(await startDocumentBatchWorker(targetQueue, createDocumentBatchJob({
                database: target, kernel, storage, render, assignment: placement,
              }), stage => hookLogger.error({ stage }, 'Assigned document batch worker operation failed')))
              workers.push(await startResponseExportWorker(targetQueue, createResponseExportJob({
                database: target, kernel, storage, assignment: placement,
                progress: (databaseTargets[assignment.reference]?.poolSize ?? 1) > 1,
                report: stage => hookLogger.error({ stage }, 'Assigned export cleanup failed'),
              }), stage => hookLogger.error({ stage }, 'Assigned export worker operation failed')))
              workers.push(await startExpiredExportCleanupWorker(target, targetQueue, storage, config.maintenance?.pruneExpiredExports === true,
                () => hookLogger.error({}, 'Assigned expired export cleanup failed'), { assignment: placement, catalog: kernel.events.catalog }))
              workers.push(await startExportScheduleWorker(targetQueue, createExportScheduleDispatcher({
                database: target, kernel, clock: queue, storageAvailable: storage !== undefined, assignment: placement,
                report: () => hookLogger.error({}, 'Assigned export schedule transaction failed'),
              }), target))
              if (analyticsAvailable) workers.push(await startDashboardReportDispatcher(targetQueue,
                createDashboardReportDispatcher({ database: target, kernel, clock: queue, assignment: placement,
                  report: () => hookLogger.error({}, 'Assigned dashboard report schedule transaction failed'),
                }), target))
              workers.push(await startSubmissionTextAnalysisWorker(targetQueue, createSubmissionTextAnalysisJob({
                database: target, kernel, gateway: tenantAi, ...(storage && { storage }), assignment: placement,
              }), () => hookLogger.error({}, 'Assigned submission text analysis worker operation failed')))
              workers.push(await startSubmissionDocumentAnalysisWorker(targetQueue, createSubmissionDocumentAnalysisJob({
                database: target, kernel, gateway: tenantAi, storage, assignment: placement,
              }), () => hookLogger.error({}, 'Assigned submission document analysis worker operation failed')))
              if (secrets) {
                workers.push(await startPrivacyExportWorker(targetQueue,
                  createPrivacyExportJob({ database: target, kernel, masterKey, secrets, storage, assignment: placement }),
                  stage => hookLogger.error({ stage }, 'Assigned privacy export worker operation failed')))
                workers.push(await startPrivacyErasureWorker(targetQueue,
                  createPrivacyErasureJob({ database: target, kernel, storage, assignment: placement }),
                  stage => hookLogger.error({ stage }, 'Assigned privacy erasure worker operation failed')))
              }
              workers.push(await startResponseRetentionWorker(targetQueue, createResponseRetentionJob({
                database: target, kernel, storage, assignment: placement,
                report: () => hookLogger.error({}, 'Assigned response retention transaction failed'),
              })))
              workers.push(await startWorkflowClassificationWorker(targetQueue,
                createWorkflowClassificationJob(target, kernel, tenantAi, placement),
                () => hookLogger.error({}, 'Assigned workflow classification worker operation failed')))
              workers.push(await startWorkflowDigestWorker(targetQueue, target, targetOutbox,
                () => hookLogger.error({}, 'Assigned workflow digest transaction failed'), placement))
              workers.push(await startDraftHistoryWorker(target, targetQueue, config.maintenance?.pruneDraftHistory === true, placement))
              workers.push(await startRespondentRetentionWorker(target, targetQueue, config.maintenance?.pruneRespondentRecords === true, placement))
              workers.push(await startUploadStagingCleanupWorker(target, targetQueue, storage, reportStagingCleanupFailure, placement))
              workers.push(await startOrphanUploadCleanupWorker(target, targetQueue, storage, config.maintenance?.pruneOrphanUploads === true,
                () => hookLogger.warn({}, 'Assigned expired upload cleanup failed'), placement))
              workers.push(await startResponseKeyMaintenance(targetQueue, target, responseKeys,
                () => hookLogger.error({}, 'Assigned response encryption maintenance failed'), { assignment: placement, catalog: kernel.events.catalog }))
              workers.push(await startDigitizeWorker(targetQueue, createDigitizeJobWorker({
                database: target, kernel, storage, gateway: tenantAi, assignment: placement,
              }), stage => hookLogger.error({ stage }, 'Assigned digitization worker operation failed')))
              if (googleSheets) workers.push(await startGoogleSheetsDeliveryWorker(targetQueue,
                createGoogleSheetsDeliveryJob({ ...googleSheets, database: target, assignment: placement }), reportSheetsDeliveryFailure))
              const processor = new EventProcessor(targetOutbox, consumers, undefined, database, targetQueue)
              workers.push(await startEventWorker({ consumers, queue: targetQueue, subscribe: targetSubscribe,
                dispatcher: new OutboxDispatcher(target, consumers, targetQueue, local, placement),
                deliveries: new EventDeliveries(target, processor, targetQueue, undefined, placement),
                canConsume: consumer => assignedConsumerIds.includes(consumer),
                report: stage => hookLogger.error({ stage }, 'Assigned event worker operation failed'),
              }))
              return stopAssignedWorkers
            } catch (error) {
              try { await stopAssignedWorkers() } catch (cleanup) {
                throw new AggregateError([error, cleanup], 'Assigned tenant worker startup failed', { cause: cleanup })
              }
              throw error
            }
          },
          stage => hookLogger.error({ stage }, 'Assigned workflow worker operation failed'))
        return async () => { try { await stopAssigned() } finally { await stopPrimary() } }
      },
      startResponseExport: () => startResponseExportWorker(queue, createResponseExportJob({ database, kernel, storage,
        progress: config.database.poolSize > 1, report: stage => hookLogger.warn({ stage }, 'Export cleanup failed') }),
      stage => hookLogger.error({ stage }, 'Export worker operation failed')),
      startDocumentRender: () => startDocumentRenderWorker(queue, documentRenderJob,
        stage => hookLogger.error({ stage }, 'Document worker operation failed')),
      ...(workerPreviewEnabled && { startDocumentPreview: async () => startDocumentPreviewWorker(database,
        createDocumentPreviewWorker({ database, keys: secretKeys, requests: kernel.requests,
          resolve: (authority, tenantId) => resolveDocumentProvider(authority, kernel, tenantId) }), reportPreviewFailure) }),
      startDigitize: () => startDigitizeWorker(queue, createDigitizeJobWorker({ database, kernel, storage, gateway: tenantAi }),
        stage => hookLogger.error({ stage }, 'Digitization worker operation failed')),
      ...(googleSheets && { startGoogleSheetsDelivery: () => startGoogleSheetsDeliveryWorker(queue,
        createGoogleSheetsDeliveryJob({ ...googleSheets, database }), reportSheetsDeliveryFailure) }),
      startSubmissionTextAnalysis: () => startSubmissionTextAnalysisWorker(queue, createSubmissionTextAnalysisJob({ database, kernel, gateway: tenantAi, ...(storage && { storage }) }),
        () => hookLogger.error({}, 'Submission text analysis worker operation failed')),
      startSubmissionDocumentAnalysis: () => startSubmissionDocumentAnalysisWorker(queue,
        createSubmissionDocumentAnalysisJob({ database, kernel, gateway: tenantAi, storage }),
        () => hookLogger.error({}, 'Submission document analysis worker operation failed')),
      startDocumentBatch: () => startDocumentBatchWorker(queue, createDocumentBatchJob({ database, kernel, storage, render: documentRenderJob }),
        stage => hookLogger.error({ stage }, 'Document batch worker operation failed')),
      ...(secrets && { startPrivacyExport: () => startPrivacyExportWorker(queue,
        createPrivacyExportJob({ database, kernel, masterKey, secrets, storage }),
        stage => hookLogger.error({ stage }, 'Privacy export worker operation failed')),
        startPrivacyErasure: () => startPrivacyErasureWorker(queue, createPrivacyErasureJob({ database, kernel, storage }),
          stage => hookLogger.error({ stage }, 'Privacy erasure worker operation failed')) }),
      startWebhookDelivery: () => startWebhookDeliveryWorker(new WebhookDeliveries(database, kernel, queue), queue, subscribe,
        stage => hookLogger.error({ stage }, 'Webhook worker operation failed')),
      startResponseRetention: () => startResponseRetentionWorker(queue, createResponseRetentionJob({
        database, kernel, storage, report: () => hookLogger.error({}, 'Response retention job failed'),
      })),
      startDraftHistory: () => startDraftHistoryWorker(database, queue, config.maintenance?.pruneDraftHistory === true),
      startRespondentRetention: () => startRespondentRetentionWorker(database, queue, config.maintenance?.pruneRespondentRecords === true),
      startUploadStagingCleanup: () => startUploadStagingCleanupWorker(database, queue, storage, reportStagingCleanupFailure),
      startOrphanUploadCleanup: () => startOrphanUploadCleanupWorker(database, queue, storage, config.maintenance?.pruneOrphanUploads === true,
        () => hookLogger.warn({}, 'Orphan upload cleanup failed')),
      rateLimitCleanup: { limiter: rateLimiter, reportFailure: () => hookLogger.error({}, 'Rate limit cleanup failed') },
    }
    if (httpOptions === null) processOptions = { ...base, mode: 'worker', worker,
      ...(options.workerReadinessSocket && { workerReadinessSocket: options.workerReadinessSocket }) }
    else {
      await database.withPlatform('tenancy', seedSystemTemplates)
      const shared = await loadBrowserAssets(httpOptions.browserDirectory)
      const assets = createPluginAssets({ kernel, development: options.development ?? false, sharedModules: shared.modules, sharedIntegrity: shared.integrity })
      const responseRetentionMaxDays = config.maintenance?.responseRetentionMaxDays
      const previewScripts = createAdminDraftScriptPreview(kernel, options.tenantContent)
      const editScripts = createAdminSubmissionScriptEdit(kernel, options.tenantContent)
      const adminSpa: AdminSpa = {
        ...await loadAdminSpa(httpOptions.adminDirectory, assets),
        async canRunTenantScripts(request) { return await previewScripts.canRun(request) || await editScripts.canRun(request) },
      }
      const runtime = httpOptions.runtimeDirectory && await loadRuntimeSpa(httpOptions.runtimeDirectory, assets)
      const runtimeRoutes = runtime ? [runtime.route, runtime.verificationRoute, runtime.trackingRoute, runtime.actionRoute, await loadEmbedScript()] : []
      const smtpSetup = installationSmtp && {
        toSecret: installationSmtp.toSecret,
        provider: () => kernel.plugins.status(smtpPluginId)?.state === 'ready'
          ? kernel.registries.notifyChannels.get(smtpChannelName) : undefined,
      }
      const setupRoutes = httpOptions.setupKeyDigest
        ? createSetupRoutes(database, httpOptions.setupKeyDigest, config.publicUrl, smtpSetup) : []
      const uploadRoutes = storage ? createRespondentUploadRoutes({
        database, requests: kernel.requests, storage, completion: kernel, protection: protectedFiles, scanFiles: scan !== undefined,
        ...(options.tenantContent && { content: options.tenantContent }),
        ...(stagingCleanup && { stagingCleanup: (tenantId: string, id: string) => stagingCleanup(tenantId, id).catch(reportStagingCleanupFailure) }),
      }) : []
      const proof = configuredFormProof(kernel, config, masterKey)
      const submissionGuard = configuredFormSubmissionGuard(kernel, config)
      const endpoint = config.telemetry?.otlpEndpoint
      if (endpoint) telemetry = createHttpTelemetry(endpoint, kernelVersion, () => hookLogger.warn({}, 'HTTP telemetry export failed'))
      const tenantNetwork = createTenantNetworkPolicy(database, sessionTtlHours)
      const tenantSso = createTenantSessionPolicy(database, sessionTtlHours)
      const authenticateTenant = createTenantAuthenticator({ database, sessions, resolvePermissions, tenantSso })
      const trackingRecovery = { database, kernel, masterKey, contactKeys: responseKeys,
        ...(options.tenantContent && { content: options.tenantContent }) }
      const fallbackPublicUrl = new URL(config.publicUrl)
      const resolveInstallationOrigin = () => database.withPlatform('identity', tx => resolveInstallationPublicUrl(tx, fallbackPublicUrl))
      const mcpRoutes = config.plugins.some(plugin => plugin.id === 'mcp' && plugin.trust === 'core')
        ? createMcpRoutes(kernel, () => {
          if (kernel.plugins.status('mcp')?.state !== 'ready') return
          const handler = kernel.services.use('mcp.streamable-http')
          if (typeof handler === 'function') return handler as McpTransport
        }, resolveInstallationOrigin, options.tenantContent, {
          gateway: tenantAi, draftReviewKey: masterKey, documentStorageAvailable: storage !== undefined, pdfWorkerRendering,
          workflow: { authenticateMember: createSessionAuthenticator({ sessions, resolvePermissions, tenantSso }), invoke: invokeWorkflowStep },
          ...(responseRetentionMaxDays !== undefined && { maximumNewRuleDays: responseRetentionMaxDays }),
        }) : []
      const app = createHttpApp({
        version: kernelVersion, readiness: readiness(database, kernel, config, kernel.migrations), rateLimiter, adminSpa, pluginRoutes: kernel,
        failureLogger: hookLogger,
        ...(telemetry && { telemetry }),
        security: { requests: kernel.requests, publicUrl: config.publicUrl, trustedProxies,
          ...(runtime && config.domainTls && { customDomains: createCustomDomainRouter(database, new URL(config.publicUrl)) }),
          authenticate: authenticateTenant, enforceTenantNetwork: tenantNetwork.enforce, authenticatePlatform: createPlatformAuthenticator({ sessions }) },
        routes: [shared.route, assets.route, previewScripts.route, editScripts.route, ...runtimeRoutes,
          createWorkflowTrackingRoute(database, masterKey, options.tenantContent),
          createWorkflowTrackingRecoveryRoute(trackingRecovery),
          ...createWorkflowActionRoutes(database, kernel, masterKey, invokeWorkflowStep, options.tenantContent),
          ...createRuntimeLinkRoutes({ database, requests: kernel.requests, ...(runtime && { runtime }),
            ...(options.tenantContent && { content: options.tenantContent }) }),
          ...createRuntimeResumeRoutes({ database, requests: kernel.requests, ...(runtime && { runtime }),
            ...(options.tenantContent && { content: options.tenantContent }) }),
          createRespondentStartRoute({ database, kernel, analyticsAvailable, maps, ...(proof && { proof }), ...(options.tenantContent && { content: options.tenantContent }) }), ...uploadRoutes,
          ...(proof ? [createRespondentProofRoute({ database, requests: kernel.requests, proof,
            ...(options.tenantContent && { content: options.tenantContent }) })] : []),
          ...(storage ? [
            ...createFileAccessRoutes({ database, kernel, storage, masterKey, publicUrl: config.publicUrl, protection: protectedFiles,
              ...(options.tenantContent && { content: options.tenantContent }) }),
            ...createFormMediaRoutes({ kernel, storage, masterKey, publicUrl: config.publicUrl, scanFiles: scan !== undefined,
              ...(options.tenantContent && { content: options.tenantContent }) }),
            ...createPdfOverlaySourceRoutes({ kernel, storage, scanFiles: scan !== undefined,
              ...(previewBridge && { previewBridge }),
              ...(options.tenantContent && { content: options.tenantContent }) }),
            ...createDigitizedOverlayRoutes({ kernel, storage, scanFiles: scan !== undefined, content: options.tenantContent }),
            ...createDigitizeSourceRoutes({ kernel, storage, scanFiles: scan !== undefined, content: options.tenantContent }),
            ...createDigitizeImageRoutes({ kernel, storage, scanFiles: scan !== undefined, content: options.tenantContent }),
            ...createThemeMediaRoutes({ kernel, storage, masterKey, publicUrl: config.publicUrl, scanFiles: scan !== undefined,
              ...(options.tenantContent && { content: options.tenantContent }) }),
            createRespondentMediaRoute({ database, kernel, storage, masterKey, publicUrl: config.publicUrl,
              ...(options.tenantContent && { content: options.tenantContent }) }),
            ...createRespondentReceiptDocumentRoutes({ database, requests: kernel.requests, storage, masterKey, publicUrl: config.publicUrl,
              ...(options.tenantContent && { content: options.tenantContent }) }),
          ] : []),
          createRespondentReadRoute({ database, kernel, analyticsAvailable, maps, draftKeys: responseKeys, ...(options.tenantContent && { content: options.tenantContent }) }),
          createRespondentLocaleRoute({ database, kernel, analyticsAvailable, maps, draftKeys: responseKeys, ...(options.tenantContent && { content: options.tenantContent }) }),
          createRespondentRemoteValidatorRoute({ database, kernel, contactKeys: responseKeys, ...(options.tenantContent && { content: options.tenantContent }) }),
          createRespondentDatasetRoute({ database, kernel, contactKeys: responseKeys, ...(options.tenantContent && { content: options.tenantContent }) }),
          createRespondentDataSourceRoute({ database, kernel, contactKeys: responseKeys, ...(options.tenantContent && { content: options.tenantContent }) }),
          createRespondentPaymentQuoteRoute({ database, kernel, contactKeys: responseKeys,
            ...(options.tenantContent && { content: options.tenantContent }) }),
          respondentCheckoutReturnRoute, postRespondentCheckoutReturnRoute,
          createPaymentWebhookRoute({ database, kernel, ...(options.tenantContent && { content: options.tenantContent }) }),
          createRespondentPaymentIntentRoute({ database, kernel, secretKeys, contactKeys: responseKeys, publicUrl: new URL(config.publicUrl),
            ...(options.tenantContent && { content: options.tenantContent }) }),
          createRespondentSubmitRoute({ database, kernel, masterKey, paymentKeys: secretKeys, protection: responseValues, contactKeys: responseKeys, publicUrl: new URL(config.publicUrl), documentsAvailable: storage !== undefined, pdfWorkerRendering,
            ...(config.security.confirmationRedirectOrigins && { confirmationRedirectOrigins: config.security.confirmationRedirectOrigins }),
            ...(submissionGuard && { guard: submissionGuard }), failureLogger: hookLogger,
            ...(telemetry && { rejectedSpam: telemetry.rejectSubmissionSpam }),
            ...(options.tenantContent && { content: options.tenantContent }) }),
          ...createRespondentEditRoutes(database, kernel, runtime || undefined, invokeWorkflowStep, responseValues, options.tenantContent),
          ...createRespondentResumeRoutes({ database, kernel, analyticsAvailable, maps, publicUrl: config.publicUrl, draftKeys: responseKeys,
            ...(options.tenantContent && { content: options.tenantContent }),
            ...(platformNotify && { delivery: { notify: platformNotify, ready: platformNotificationsAvailable } }) }),
          ...createRespondentVerificationRoutes({ database, requests: kernel.requests, secretKeys, masterKey, contactKeys: responseKeys,
            ...(options.tenantContent && { content: options.tenantContent }), delivery: {
            ...(platformNotify && { email: { notify: platformNotify, ready: platformNotificationsAvailable } }),
            ...(phoneDelivery && { phone: phoneDelivery }),
          } }),
          ...(typeof analytics === 'function' ? [createRespondentAnalyticsRoute({
            database, requests: kernel.requests,
            selectEvents: analytics as Parameters<typeof createRespondentAnalyticsRoute>[0]['selectEvents'],
            ...(options.tenantContent && { content: options.tenantContent }),
          })] : []),
          ...createRespondentMapRoutes({ database, kernel, maps, ...(options.tenantContent && { content: options.tenantContent }) }),
          createRespondentClockRoute({ database, requests: kernel.requests, ...(options.tenantContent && { content: options.tenantContent }) }),
          createRespondentDraftRoute({ database, requests: kernel.requests, draftKeys: responseKeys,
            ...(options.tenantContent && { content: options.tenantContent }) }), ...setupRoutes, createPasswordLoginRoute({ kernel, sessions }), ...createTotpRoutes(kernel),
          createTotpStatusRoute(kernel, sessions),
          ...createPasskeyManagementRoutes({ database, kernel, sessions, publicUrl: config.publicUrl, mfaRequiredForPlatformAdmins }),
          ...createPasskeyLoginRoutes({ database, kernel, sessions, publicUrl: config.publicUrl }),
          ...createPasskeyMfaRoutes({ database, kernel, sessions, publicUrl: config.publicUrl, mfaRequiredForPlatformAdmins }),
          createAuthProvidersRoute(kernel, () => hookLogger.warn({}, 'Sign-in email availability check failed'), config.publicUrl),
          ...createMagicLinkRoutes(kernel, platformNotificationsAvailable, resolveInstallationOrigin),
          ...createPasswordRecoveryRoutes({ database, publicUrl: config.publicUrl, mfaRequiredForPlatformAdmins, secretKeys,
            passwordAvailable: () => activePasswordProvider(kernel) !== null,
            totpAvailable: () => activeTotpProvider(kernel) !== null, passkeyProvider: () => activePasskeyProvider(kernel),
            ...(platformNotify && { email: {
              ready: async () => activeMagicLinkProvider(kernel) !== null && await platformNotificationsAvailable(),
              async deliver(to, locale, url) { await platformNotify.send({ template: 'password-recovery', locale, to, data: { url } }) },
              onFailure: () => hookLogger.warn({}, 'Password recovery email delivery failed'),
            } }),
          }),
          ...createSessionManagementRoutes({ sessions, resolvePermissions, tenantNetwork, tenantSso }),
          ...createAccountPasswordRoutes(sessions, () => activePasswordProvider(kernel) !== null),
          ...createTenantMemberSessionRoutes({ database, kernel }), ...createPlatformTenancyRoutes({
            database, kernel, secondFactor: { available: () => activeTotpProvider(kernel) !== null, platformTtlHours: sessionTtlHours }, ...(platformNotify && { ownerInvitations: {
              secretKeys, ready: async () => activeMagicLinkProvider(kernel) !== null && await platformNotificationsAvailable(),
            } }),
          }),
          createPlatformSessionRoute(sessions),
          createFactorResetRoute({ sessions, kernel, emailAvailable: async () => platformNotify !== undefined && await platformNotificationsAvailable() }),
          ...createPlatformJobRoutes({ kernel, deliveries, queue }), ...createAiPriceRoutes(database, kernel), createPlatformAiUsageRoute(database, kernel),
          ...createPlatformPluginRoutes(kernel), ...createTenantPluginRoutes(kernel), createAdminPagesRoute(kernel),
          ...createResponseExportRoutes({ kernel, storage, masterKey, publicUrl: config.publicUrl,
            ...(options.tenantContent && { content: options.tenantContent }) }),
          createDocumentDraftPreviewRoute(kernel, storage, options.tenantContent, previewBridge), createDocumentDraftTemplateOptionsRoute(kernel, options.tenantContent),
          ...createDocumentReadRoutes({ kernel, storage, masterKey, publicUrl: config.publicUrl, pdfWorkerRendering,
            ...(previewBridge && { previewBridge }),
            ...(options.tenantContent && { content: options.tenantContent }) }),
          ...createDocumentTemplateRoutes(kernel, storage, options.tenantContent),
          createPublishedTemplatePreviewRoute(kernel, storage, options.tenantContent, previewBridge), createDocumentPdfElementsRoute(kernel, options.tenantContent),
          createDocumentSigningProvidersRoute(kernel, options.tenantContent),
          ...createDocumentRenderRoutes({ kernel, storageAvailable: storage !== undefined, pdfWorkerRendering,
            ...(options.tenantContent && { content: options.tenantContent }) }),
          ...createDocumentBatchRoutes({ kernel, storage, masterKey, publicUrl: config.publicUrl, pdfWorkerRendering,
            ...(options.tenantContent && { content: options.tenantContent }) }),
          ...createDocumentVerifyRoutes(database, storage && { storage, masterKey, requests: kernel.requests }, options.tenantContent),
          ...createExportScheduleRoutes({ kernel, clock: queue, storageAvailable: storage !== undefined,
            ...(options.tenantContent && { content: options.tenantContent }) }),
          ...createTenantRetentionPolicyRoutes(kernel, responseRetentionMaxDays),
          ...createTenantSettingsRoutes({ kernel, ...(options.tenantContent && { content: options.tenantContent }) }),
          ...createTenantNetworkSettingsRoutes(kernel, sessionTtlHours), ...createTenantApiKeyPolicyRoutes(kernel, sessionTtlHours), ...createTenantSessionSettingsRoutes(kernel, sessionTtlHours),
          ...createTenantPasswordPolicyRoutes(kernel, sessionTtlHours), createResponseKeyCheckRoute(kernel, responseKeys),
          createResponseKeyInitializationRoute(kernel, responseKeys), ...createTenantSmtpRoutes(kernel, requireSmtpRelay),
          ...createDigitizeJobRoutes({ kernel, authenticate: authenticateTenant, storageAvailable: storage !== undefined, content: options.tenantContent, pdfWorkerRendering }),
          ...createAiSettingsRoutes(kernel), ...createTenantMemberRoutes({ kernel }),
          ...createTenantInvitationRoutes({ kernel, secretKeys, deliveryAvailable: platformNotificationsAvailable }), ...createTenantRoleRoutes({ kernel }),
          ...createTenantWorkspaceRoutes({ kernel, ...(options.tenantContent && { content: options.tenantContent }) }),
          ...createTenantApiKeyRoutes({ kernel, secretKeys }),
          ...createGoogleSheetsRoutes({ kernel, secretKeys, secrets: new SecretStore(database, secretKeys), publicOrigin: config.publicUrl,
            ...(options.tenantContent && { content: options.tenantContent }),
            ...(googleSheetsCredentials && { credentials: googleSheetsCredentials }) }),
          ...createScimCredentialSettingsRoutes(kernel, secretKeys), ...createScimRoleSettingsRoutes(kernel), ...createScimProvisioningOptionsRoutes(kernel),
          ...createTenantScriptRoutes(kernel, options.tenantContent),
          ...createScimDiscoveryRoutes({ publicUrl: config.publicUrl, kernel, database }),
          ...createScimGroupRoutes({ publicUrl: config.publicUrl, kernel, database }),
          ...createScimUserRoutes({ publicUrl: config.publicUrl, kernel, database }),
          ...createTenantSsoSettingsRoutes({ kernel, sessions, publicUrl: config.publicUrl, platformTtlHours: sessionTtlHours }),
          ...createTenantMfaSettingsRoutes({ kernel, sessions, publicUrl: config.publicUrl, platformTtlHours: sessionTtlHours }),
          ...createOidcProviderSettingsRoutes(kernel, new SecretStore(database, secretKeys), config.publicUrl),
          ...createSamlProviderSettingsRoutes(kernel, config.publicUrl), createSamlProviderMetadataRoute(kernel),
          ...createOidcLoginRoutes({ publicUrl: config.publicUrl, database, kernel, secretKeys,
            secrets: new SecretStore(database, secretKeys), sessions, tenantNetwork }),
          ...createSamlLoginRoutes({ publicUrl: config.publicUrl, database, kernel, sessions, tenantNetwork, tenantSso, secretKeys }),
          ...createTenantWebhookRoutes(kernel, options.tenantContent,
            createWebhookPortPolicy(config.security.webhookPorts, config.security.webhookPrivateTargets)),
          ...createWebhookDeliveryRoutes(kernel, options.tenantContent), ...createThemeRoutes(kernel, options.tenantContent),
          ...createTenantDomainRoutes(kernel, new URL(config.publicUrl)), ...createDatasetRoutes(kernel, options.tenantContent),
          ...createDatasetRowRoutes(kernel, options.tenantContent), createAuditRoute(kernel), createAuditVerificationRoute(kernel), createAuditChecksRoute(database),
          ...createFormRoutes(kernel, options.tenantContent), ...mcpRoutes,
          ...(analyticsAvailable ? [
            ...createFormAnalyticsRoutes(kernel, options.tenantContent), createFormResponseDistributionsRoute(kernel, options.tenantContent),
            ...createWorkflowAnalyticsRoutes(kernel, options.tenantContent),
            ...createDashboardRoutes(kernel, options.tenantContent, secretKeys, { clock: queue, available: sendFormEmail.available,
              pdfAvailable: async (authority, tenantId) => !!await resolveDocumentProvider(authority, kernel, tenantId) }),
          ] : []), ...createWorkflowDefinitionRoutes(kernel, options.tenantContent, slack, teams),
          createWorkflowSimulationRoute(kernel, options.tenantContent), createWorkflowCatalogueRoute(kernel, options.tenantContent, slack),
          createWorkflowMemberRoute(kernel, options.tenantContent), ...createResponseWorkflowRoutes(kernel, options.tenantContent),
          ...createWorkflowNotificationRoutes(kernel, options.tenantContent), ...createWorkflowNotificationPreferencesRoutes(database, kernel.requests), createWorkflowTaskListRoute(kernel, options.tenantContent), createWorkflowTaskDecisionRoute(kernel, invokeWorkflowStep, database, responseValues, options.tenantContent), createWorkflowBatchApprovalRoute(kernel, invokeWorkflowStep, options.tenantContent), ...createWorkflowDelegationRoutes(kernel, options.tenantContent), createSubmissionListRoute(kernel, database, options.tenantContent),
          createSubmissionDetailRoute(kernel, responseValues, options.tenantContent), createSubmissionMetadataRoute(kernel, database, responseValues, options.tenantContent),
          createSubmissionAnalysisPreviewRoute(kernel, tenantAi, storage, options.tenantContent),
          createSubmissionInsightsRoute(kernel, options.tenantContent), createSubmissionExtractionInsightRoute(kernel, options.tenantContent),
          createSubmissionRemovalRoute(kernel, options.tenantContent), createSubmissionEditContextRoute(kernel, responseValues, options.tenantContent),
          createSubmissionEditOptionsRoute(kernel, responseValues, options.tenantContent), createSubmissionNoteRoute(kernel, options.tenantContent), createSubmissionNoteMentionsRoute(kernel, options.tenantContent), createSubmissionNotificationsRoute(kernel, options.tenantContent),
          ...(runtime ? [createSubmissionCorrectionRoute(kernel, masterKey, options.tenantContent)] : []),
          ...createLegalHoldManagementRoutes(kernel, options.tenantContent),
          ...(secrets ? [...createPrivacyRequestRoutes(kernel, masterKey, secrets, options.tenantContent), ...createPrivacyErasureRoutes(kernel, masterKey, secrets, options.tenantContent),
            ...createPrivacyDownloadRoutes({ kernel, storage, masterKey, publicUrl: config.publicUrl,
              ...(options.tenantContent && { content: options.tenantContent }) })] : []),
          createSubmissionBulkRoute(kernel, options.tenantContent), createSubmissionAssigneesRoute(kernel, options.tenantContent),
          createPaymentRefundRoute(kernel, options.tenantContent), createPaymentRefundRefreshRoute(kernel, options.tenantContent),
          ...createInboxActionRoutes(kernel, options.tenantContent),
          ...createSavedViewRoutes(kernel, options.tenantContent), ...createFormLinkRoutes(kernel, config.publicUrl,
            platformNotify && { notify: platformNotify, ready: platformNotificationsAvailable }, options.tenantContent),
          ...createBuilderAiRoutes(kernel, tenantAi, options.tenantContent),
          createAskAggregateRoute(kernel, tenantAi, database, options.tenantContent, analyticsAvailable ? secretKeys : undefined),
          ...createFormCommentRoutes(kernel, options.tenantContent), ...createDraftRoutes(kernel, options.tenantContent),
          ...createBuilderCatalogRoutes(kernel, responseRetentionMaxDays, options.tenantContent),
          ...createFormPublicationRoutes(kernel, responseRetentionMaxDays, options.tenantContent), ...createBlockRoutes(kernel, options.tenantContent), ...createTemplateRoutes(kernel, options.tenantContent)],
      })
      const authenticate = createSessionAuthenticator({ sessions, resolvePermissions, tenantSso })
      const dedicatedDrafts = options.realtime?.dedicatedDrafts
      const realtime = options.realtime && createDraftGateway({
        resolveOrigin: resolveInstallationOrigin,
        requests: kernel.requests, drafts: createDraftService(kernel, options.tenantContent),
        requireOriginHostname: config.domainTls !== undefined, trustedProxies, enforceTenantNetwork: tenantNetwork.enforce,
        latestSubmissionNumber: createResponseNoticeReader(kernel, options.tenantContent),
        authenticate: request => authenticate({ request }), displayName: async userId => (await sessions.profile(userId))?.user.name,
        subscribeDrafts: options.realtime.drafts, subscribePresence: options.realtime.presence, secretKeys, logger: hookLogger,
        ...(dedicatedDrafts && { tenantDraftSource: resolveTenantDraftSource(database, config.databaseTargets, dedicatedDrafts.driver, dedicatedDrafts.subscribe) }),
        ...(options.realtime.notifications && { subscribeNotifications: options.realtime.notifications }),
        publishPresence: payloads => database.withPlatform('outbox', async tx => {
          await tx.query(`
            SELECT pg_catalog.pg_notify('wf_presence', payload)
            FROM pg_catalog.jsonb_array_elements_text($1::text::jsonb) AS notification(payload)
          `, [JSON.stringify(payloads)])
        }),
      })
      const listener = { app, hostname: httpOptions.hostname, port: httpOptions.port, ...(realtime && { realtime }), ...(tls && { tls }) }
      const { metrics } = options
      const listeners = {
        http: listener,
        ...(config.domainTls && { tlsPermission: {
          app: createTlsPermissionApp(database), hostname: config.domainTls.host, port: config.domainTls.port, ...(tls && { tls }),
        } }),
        ...(metrics && { metrics: { app: createQueueMetrics(queue, metrics.tokenDigest), hostname: metrics.hostname, port: metrics.port } }),
      }
      processOptions = config.mode === 'all' ? { ...base, mode: 'all', ...listeners, worker } : { ...base, mode: 'api', ...listeners }
    }
  } catch (error) {
    const failures: unknown[] = [error]
    for (const stop of [() => startedKernel?.stop(), close]) {
      try { await stop() } catch (cleanup) { failures.push(cleanup) }
    }
    if (failures.length > 1) throw new AggregateError(failures, 'Configured server startup and cleanup failed', { cause: error })
    throw error
  }
  return startServer(processOptions, signal)
}

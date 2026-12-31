import { createWrongformClient, csrfFromCookie, WrongformApiError } from '@wrongform/sdk'
import { createContext, useContext, useEffect, useMemo, useRef, useState } from 'react'
import type { AccountProfile, WrongformClient } from '@wrongform/sdk'
import type { ReactNode } from 'react'
import { fetchAdmin } from './admin-session.js'
import { useMessages } from './i18n.js'
import type { Message } from './i18n.js'
import styles from './app.module.css'

const ApiContext = createContext<WrongformClient | null>(null)
const ProfileContext = createContext<AccountProfile | null>(null)
const readCsrf = () => csrfFromCookie(document.cookie)

export function ApiProvider({ children }: { readonly children: ReactNode }) {
  const [client] = useState(() => createWrongformClient({ csrfToken: readCsrf, fetch: fetchAdmin }))
  return <ApiContext value={client}>{children}</ApiContext>
}

export function TenantScope({ profile, children }: { readonly profile: AccountProfile; readonly children: ReactNode }) {
  const tenantId = profile.activeTenantId
  const client = useMemo(() => createWrongformClient({ csrfToken: readCsrf, fetch: fetchAdmin, ...(tenantId && { tenantId }) }), [tenantId])
  return <ProfileContext value={profile}><ApiContext value={client}>{children}</ApiContext></ProfileContext>
}

export function useTenantPermissions(): readonly string[] {
  return useContext(ProfileContext)?.permissions.tenant ?? []
}

export function useActiveTenantId() { return useContext(ProfileContext)?.activeTenantId ?? null }
export function useActiveTenantRoleId() {
  const profile = useContext(ProfileContext)
  return profile?.memberships.find(member => member.tenantId === profile.activeTenantId)?.roleId ?? null
}
export function useCurrentUserId() { return useContext(ProfileContext)?.user.id ?? null }

export function hasPermission(profile: AccountProfile | null, permission: string, allowWorkspace = false, workspaceId?: string): boolean {
  if (!profile?.activeTenantId) return false
  if (profile.permissions.tenant.includes(permission)) return true
  if (!allowWorkspace) return false
  return workspaceId === undefined
    ? Object.values(profile.permissions.workspaces).some(grants => grants.includes(permission))
    : profile.permissions.workspaces[workspaceId]?.includes(permission) ?? false
}

export function useWorkspacePermission(permission: string, workspaceId?: string): boolean {
  return hasPermission(useContext(ProfileContext), permission, true, workspaceId)
}

export function useApi(): WrongformClient {
  const value = useContext(ApiContext)
  if (!value) throw new Error('Missing WrongForm client')
  return value
}

function errorKey(error: unknown): Message {
  if (!(error instanceof WrongformApiError)) return 'error.generic'
  switch (error.code) {
    case 'validation.workflow_task_fields': return 'workflows.taskFieldsInvalid'
    case 'validation.document_bulk': return 'documentBatch.limit'
    case 'validation.webhook_port': return 'webhooks.portDenied'
    case 'auth.invalid_credentials': return 'error.credentials'
    case 'auth.invalid_setup_key': return 'setup.invalidKey'
    case 'conflict.platform_admin_email': return 'setup.emailInUse'
    case 'conflict.owner_invitation_closed': return 'platform.ownerInvitationClosed'
    case 'validation.setup_password_mismatch': return 'setup.passwordMismatch'
    case 'validation.setup_password_too_short': return 'setup.passwordTooShort'
    case 'conflict.password_exists': return 'auth.passwordExists'
    case 'validation.password_context': return 'auth.newPasswordContext'
    case 'validation.password_common': return 'auth.newPasswordCommon'
    case 'validation.setup_smtp_incomplete': return 'setup.smtpIncomplete'
    case 'validation.setup_smtp': return 'setup.smtpInvalid'
    case 'validation.saml_metadata':
    case 'validation.saml_certificate': return 'saml.metadataInvalid'
    case 'validation.saml_metadata_source': return 'saml.metadataSourceUnavailable'
    case 'auth.invalid_mfa': return 'error.factor'
    case 'auth.invalid_passkey_challenge': return 'auth.passkeyTryAgain'
    case 'auth.passkey_reauthentication_required': return 'auth.passkeyRecentSignIn'
    case 'conflict.passkey_registered': return 'auth.passkeyAlreadyRegistered'
    case 'rate_limited': return 'error.rate'
    case 'ai.busy': return 'forms.aiBusy'
    case 'ai.timed_out': return 'forms.aiTimeout'
    case 'auth.csrf_invalid':
    case 'auth.unauthenticated': return 'error.session'
    case 'auth.tenant_network_denied': return 'error.tenantNetwork'
    case 'auth.tenant_sso_required': return 'error.tenantSsoRequired'
    case 'auth.tenant_session_expired': return 'error.tenantSessionExpired'
    case 'auth.tenant_mfa_required': return 'error.tenantMfaRequired'
    case 'validation.tenant_mfa_sso_method': return 'mfaPolicy.ssoMethods'
    case 'validation.tenant_mfa_provider_required': return 'mfaPolicy.providerRequired'
    case 'validation.tenant_mfa_role': return 'mfaPolicy.roleUnavailable'
    case 'validation.tenant_mfa_activation_signin_required': return 'mfaPolicy.activationSignIn'
    case 'validation.tenant_sso_domain_required': return 'ssoPolicy.missingDomain'
    case 'validation.tenant_sso_provider_required': return 'ssoPolicy.missingProvider'
    case 'validation.tenant_sso_activation_signin_required': return 'ssoPolicy.activationSignIn'
    case 'validation.tenant_network_self_lockout': return 'network.selfLockout'
    case 'auth.forbidden':
    case 'tenant.suspended': return 'error.forbidden'
    case 'invitation.not_found': return 'error.invitation'
    case 'conflict.totp_enrolled': return 'error.enrolled'
    case 'plugin.unavailable': return 'error.unavailable'
    case 'conflict.workflow_retry_unavailable': return 'workflows.retryUnavailable'
    case 'conflict.stale': return 'error.stale'
    case 'conflict.legal_hold': return 'error.legalHold'
    case 'conflict.legal_hold_active': return 'legalHolds.alreadyActive'
    case 'legal_hold_target.not_found': return 'legalHolds.targetMissing'
    case 'conflict.plan_id': return 'error.duplicatePlan'
    case 'conflict.tenant_slug': return 'error.duplicateSlug'
    case 'conflict.tenant_deleted': return 'error.deletedTenant'
    case 'plan.not_found': return 'error.missingPlan'
    case 'user.not_found': return 'error.missingUser'
    case 'account.not_found': return 'platformSessions.noAccount'
    case 'conflict.platform_admin_factors': return 'platformSessions.useCli'
    case 'forms.not_found': return 'forms.notFound'
    case 'conflict.tenant_changed': return 'error.tenantChanged'
    case 'conflict.plugin_dependency': return 'error.pluginDependency'
    case 'conflict.plugin_in_use': return 'error.pluginInUse'
    case 'conflict.plugin_unavailable': return 'error.pluginUnavailable'
    case 'conflict.ai_proposal_changed': return 'forms.aiProposalChanged'
    case 'ai.provider_unavailable':
    case 'conflict.ai_provider_unavailable': return 'ai.providerUnavailable'
    case 'validation.ai_configuration': return 'ai.configurationRequired'
    case 'ai.connection_failed': return 'ai.connectionFailed'
    case 'conflict.plugin_not_pending': return 'error.pluginNotPending'
    case 'job.not_found': return 'error.deliveryGone'
    case 'validation.plugin_config': return 'error.pluginConfig'
    case 'validation.submission_bulk': return 'inbox.bulkRejected'
    case 'validation.dashboard_widget': return 'dashboards.widgetRejected'
    case 'validation.dashboard_question': return 'dashboards.questionStale'
    case 'validation.dashboard_report_cron': return 'exportSchedule.invalidTime'
    case 'validation.dashboard_report_recipients': return 'dashboards.reportInvalidRecipients'
    case 'conflict.dashboard_report_unavailable': return 'dashboards.reportDeliveryUnavailable'
    case 'conflict.dashboard_report_pdf_unavailable': return 'dashboards.reportPdfUnavailable'
    case 'validation.export_columns': return 'export.invalidColumns'
    case 'validation.inbox_action_params': return 'inbox.pluginInvalidParams'
    case 'inbox_actions.not_found':
    case 'validation.inbox_action_scope': return 'inbox.pluginUnavailable'
    case 'conflict.last_owner': return 'error.lastOwner'
    case 'conflict.role_in_use': return 'error.roleInUse'
    case 'conflict.workspace_in_use': return 'error.workspaceInUse'
    case 'conflict.workspace_cycle': return 'error.workspaceCycle'
    case 'conflict.tenant_script_name': return 'scripts.nameInUse'
    case 'validation.tenant_script_source': return 'scripts.invalidActivationSource'
    case 'conflict.dataset_key': return 'datasets.keyInUse'
    case 'validation.dataset_row_key': return 'datasets.invalidRowKey'
    case 'conflict.dataset_columns': return 'datasets.columnsConflict'
    case 'conflict.dataset_version': return 'datasets.versionChanged'
    case 'conflict.dataset_archived': return 'datasets.archivedUpload'
    case 'validation.dataset_encoding': return 'datasets.encoding'
    case 'quota.dataset_rows': return 'datasets.tooManyRows'
    case 'validation.domain_hostname': return 'domains.invalidHostname'
    case 'validation.domain_proof': return 'domains.proofMissing'
    case 'conflict.domain_hostname': return 'domains.hostnameInUse'
    case 'conflict.domain_archived': return 'domains.alreadyArchived'
    case 'quota.custom_domains': return 'domains.planLimit'
    case 'quota.members': return 'error.memberQuota'
    case 'quota.forms': return 'error.formQuota'
    case 'quota.storage': return 'error.storageQuota'
    case 'validation.failed': return 'error.invalidForm'
    default: return 'error.generic'
  }
}

export function RequestError({ error }: { readonly error: unknown }) {
  const { t } = useMessages()
  return error ? <p className={styles.error} role="alert">{t(errorKey(error))}</p> : null
}

/** Another person or tab saved this record first, so it has to be read again. */
export function isStale(error: unknown) { return error instanceof WrongformApiError && error.code === 'conflict.stale' }

export function useAction() {
  const pending = useRef(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<unknown>(null)
  async function run(action: () => Promise<void>) {
    if (pending.current) return
    pending.current = true
    setBusy(true)
    setError(null)
    try { await action() } catch (failure) { setError(failure) }
    finally { pending.current = false; setBusy(false) }
  }
  return { busy, error, run }
}

export function useCreationKey() {
  const attempts = useRef(new Map<string, { signature: string; key: string }>())
  return (input: unknown, scope = '') => {
    const signature = JSON.stringify(input)
    const previous = attempts.current.get(scope)
    if (previous && previous.signature === signature) return previous.key
    const key = crypto.randomUUID()
    attempts.current.set(scope, { signature, key })
    return key
  }
}

export async function collectPages<T>(load: (cursor?: string | null, signal?: AbortSignal) => Promise<{ items: T[]; nextCursor: string | null }>, signal: AbortSignal) {
  const items: T[] = []
  let cursor: string | null = null
  do {
    signal.throwIfAborted()
    const page = await load(cursor, signal)
    items.push(...page.items)
    cursor = page.nextCursor
  } while (cursor)
  return items
}

export type Resource<T> = { readonly kind: 'loading' } | { readonly kind: 'error'; readonly error: unknown } | { readonly kind: 'ready'; readonly value: T }

export function useResource<T>(load: (signal: AbortSignal) => Promise<T>, { keepPrevious = false }: { readonly keepPrevious?: boolean } = {}): [Resource<T>, () => void] {
  const [version, changeVersion] = useState(0)
  const [result, setResult] = useState<Resource<T>>({ kind: 'loading' })
  useEffect(() => {
    const controller = new AbortController()
    void load(controller.signal).then(value => {
      if (!controller.signal.aborted) setResult({ kind: 'ready', value })
    }, error => {
      if (!controller.signal.aborted) setResult({ kind: 'error', error })
    })
    return () => controller.abort()
  }, [load, version])
  return [result, () => {
    if (!keepPrevious) setResult({ kind: 'loading' })
    changeVersion(previous => previous + 1)
  }]
}

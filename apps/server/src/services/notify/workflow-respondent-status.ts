import { v } from '@oxog/vld'
import { digestOpaqueToken, resolveInstallationPublicUrl } from '@wrongform/kernel'
import type { EventConsumers, InstallationKeySource } from '@wrongform/kernel'
import { storedTenantSettings } from '../../api/schemas/tenant-settings.js'
import type { ContactKeys } from '../respondent/verified-contact.js'
import { submissionRevisionSchema } from '../submissions/metadata.js'
import { createTrackingAuthorization } from '../workflow/tracking-authorization.js'
import { createSubmissionTrackingToken } from '../submissions/submission-edit-token.js'
import { registerTrackingLocation } from '../workflow/tracking-location.js'
import type { createFormEmailRenderer } from './form-email.js'
import type { FormEmailSender } from './form-email-delivery.js'
import { createVerifiedResponseRecipient, verifiedResponseRecipientColumns } from './verified-response-recipient.js'

const request = v.strictObject({ runId: v.string(), status: v.string(), revision: submissionRevisionSchema })
const receipt = verifiedResponseRecipientColumns.extend({
  sessionId: v.string(), digest: v.string(), locale: v.string(),
  formTitle: v.string(), number: v.string().regex(/^[1-9][0-9]{0,15}$/u).transform(Number),
  workspaceId: v.string(),
})

export function registerWorkflowRespondentStatus({ consumers, masterKey, publicUrl, render, send, contactKeys }: {
  readonly consumers: EventConsumers
  readonly masterKey: InstallationKeySource
  readonly publicUrl: string
  readonly render: Awaited<ReturnType<typeof createFormEmailRenderer>>
  readonly send: FormEmailSender
  readonly contactKeys?: Pick<ContactKeys, 'forVersion'>
}) {
  const base = new URL(publicUrl)
  const createToken = createSubmissionTrackingToken(masterKey)
  const trackingAuthorization = createTrackingAuthorization(masterKey)
  const resolveRecipient = createVerifiedResponseRecipient(masterKey, contactKeys)
  return consumers.registerCore('core.workflow.respondent_status_requested', 'send-workflow-respondent-status', async (event, { transaction, signal, auditTransaction: authority = transaction }) => {
    const { tenantId, subject } = event
    if (!tenantId || subject.type !== 'submission') return
    const { runId, status, revision } = request.parse(event.data)
    const [record] = await transaction.query(`
      SELECT response.respondent_email::text AS recipient, response.verified_email_hash AS "verifiedEmailHash", session.verified->'email' AS "verifiedEmail",
        response.form_id AS "formId", response.form_version_id AS "versionId", response.session_id AS "sessionId", response.tracking_token_hash AS digest,
        response.number::text AS number, form.title AS "formTitle", session.locale, form.workspace_id AS "workspaceId"
      FROM core.submissions response
      JOIN core.tenants tenant ON tenant.id = response.tenant_id AND tenant.status = 'active'
      JOIN core.forms form ON form.tenant_id = response.tenant_id AND form.id = response.form_id AND form.deleted_at IS NULL AND form.status = 'published'
      JOIN core.workspaces workspace ON workspace.tenant_id = form.tenant_id AND workspace.id = form.workspace_id AND workspace.archived_at IS NULL
      JOIN core.respondent_sessions session ON session.tenant_id = response.tenant_id AND session.id = response.session_id
        AND session.form_id = response.form_id AND session.form_version_id = response.form_version_id
        AND (lower(session.verified ->> 'email') = lower(response.respondent_email)
          OR (response.respondent_email IS NULL AND jsonb_typeof(session.verified->'email') = 'object'))
      JOIN core.workflow_runs run ON run.tenant_id = response.tenant_id AND run.submission_id = response.id AND run.id = $3
        AND run.status <> 'cancelled'
      JOIN core.workflows workflow ON workflow.tenant_id = run.tenant_id AND workflow.id = run.workflow_id AND workflow.status = 'published'
      JOIN core.workflow_versions version ON version.tenant_id = run.tenant_id AND version.workflow_id = run.workflow_id AND version.version = run.workflow_version
      JOIN core.workflow_versions latest ON latest.tenant_id = workflow.tenant_id AND latest.workflow_id = workflow.id AND latest.version = workflow.current_version
      WHERE response.tenant_id = $1 AND response.id = $2 AND response.status = $4 AND response.revision = $5::bigint
        AND response.verified_email_hash IS NOT NULL AND response.tracking_token_hash IS NOT NULL
        AND response.deleted_at IS NULL AND response.anonymized_at IS NULL
        AND version.definition #> '{settings,tracking,enabled}' = 'true'::jsonb
        AND version.definition #> '{settings,tracking,notifyStatus}' = 'true'::jsonb
        AND latest.definition #> '{settings,tracking,enabled}' = 'true'::jsonb
        AND latest.definition #> '{settings,tracking,notifyStatus}' = 'true'::jsonb
        AND NOT EXISTS (SELECT 1 FROM core.workflow_run_inputs input
          WHERE input.tenant_id = run.tenant_id AND input.run_id = run.id AND input.input_key = 'cancel')
    `, [tenantId, subject.id, runId, status, revision])
    if (!record) return
    const stored = receipt.parse(record)
    const { sessionId, digest, locale, formTitle, number, workspaceId } = stored
    const token = createToken(tenantId, sessionId, subject.id)
    if (digestOpaqueToken(token) !== digest) return
    const [organization] = await authority.query(`SELECT t.name, t.settings FROM core.tenants t
      JOIN core.workspaces w ON w.tenant_id = t.id AND w.id = $2 AND w.archived_at IS NULL
      WHERE t.id = $1 AND t.status = 'active' FOR SHARE OF t, w`, [tenantId, workspaceId])
    if (!organization) return
    const recipient = await resolveRecipient(authority, tenantId, stored)
    if (!recipient) return
    const { name, settings } = v.strictObject({ name: v.string(), settings: v.unknown() }).parse(organization)
    const { branding } = storedTenantSettings.parse(settings)
    const brand = { name, ...(branding.primary && { primary: branding.primary }) }
    const origin = await resolveInstallationPublicUrl(authority, base)
    if (transaction !== authority) await registerTrackingLocation(authority, tenantId, token)
    const content = render({ template: 'workflow-respondent-status', formTitle, number, locale, brand,
      trackingUrl: new URL('/s/status#' + trackingAuthorization.email(token, new Date()), origin).href })
    signal.throwIfAborted()
    await send({ transaction: authority, tenantId, signal }, { template: 'workflow-respondent-status', locale, to: recipient, data: {}, content })
  })
}

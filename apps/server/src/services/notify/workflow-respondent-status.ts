import { v } from '@oxog/vld'
import { digestOpaqueToken, resolveInstallationPublicUrl } from '@wrongform/kernel'
import type { EventConsumers } from '@wrongform/kernel'
import { storedTenantSettings } from '../../api/schemas/tenant-settings.js'
import { submissionRevisionSchema } from '../submissions/metadata.js'
import { createSubmissionTrackingToken } from '../submissions/submission-edit-token.js'
import type { createFormEmailRenderer } from './form-email.js'
import type { FormEmailSender } from './form-email-delivery.js'

const request = v.strictObject({ runId: v.string(), status: v.string(), revision: submissionRevisionSchema })
const receipt = v.strictObject({
  recipient: v.email(), sessionId: v.string(), digest: v.string(), locale: v.string(),
  formTitle: v.string(), number: v.string().regex(/^[1-9][0-9]{0,15}$/u).transform(Number),
  settings: v.unknown(), brandName: v.string(),
})

export function registerWorkflowRespondentStatus({ consumers, masterKey, publicUrl, render, send }: {
  readonly consumers: EventConsumers
  readonly masterKey: Uint8Array
  readonly publicUrl: string
  readonly render: Awaited<ReturnType<typeof createFormEmailRenderer>>
  readonly send: FormEmailSender
}) {
  const base = new URL(publicUrl)
  const createToken = createSubmissionTrackingToken(masterKey)
  return consumers.registerCore('core.workflow.respondent_status_requested', 'send-workflow-respondent-status', async (event, { transaction, signal }) => {
    const { tenantId, subject } = event
    if (!tenantId || subject.type !== 'submission') return
    const { runId, status, revision } = request.parse(event.data)
    const [record] = await transaction.query(`
      SELECT response.respondent_email AS recipient, response.session_id AS "sessionId", response.tracking_token_hash AS digest,
        response.number::text AS number, form.title AS "formTitle", session.locale, tenant.settings, tenant.name AS "brandName"
      FROM core.submissions response
      JOIN core.tenants tenant ON tenant.id = response.tenant_id AND tenant.status = 'active'
      JOIN core.forms form ON form.tenant_id = response.tenant_id AND form.id = response.form_id AND form.deleted_at IS NULL AND form.status = 'published'
      JOIN core.workspaces workspace ON workspace.tenant_id = form.tenant_id AND workspace.id = form.workspace_id AND workspace.archived_at IS NULL
      JOIN core.respondent_sessions session ON session.tenant_id = response.tenant_id AND session.id = response.session_id
        AND session.form_id = response.form_id AND session.form_version_id = response.form_version_id
        AND lower(session.verified ->> 'email') = lower(response.respondent_email)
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
    const { recipient, sessionId, digest, locale, formTitle, number, settings, brandName } = receipt.parse(record)
    const token = createToken(tenantId, sessionId, subject.id)
    if (digestOpaqueToken(token) !== digest) return
    const { branding } = storedTenantSettings.parse(settings)
    const brand = { name: brandName, ...(branding.primary && { primary: branding.primary }) }
    const origin = await resolveInstallationPublicUrl(transaction, base)
    const content = render({ template: 'workflow-respondent-status', formTitle, number, locale, brand,
      trackingUrl: new URL('/s/' + token, origin).href })
    signal.throwIfAborted()
    await send({ transaction, tenantId, signal }, { template: 'workflow-respondent-status', locale, to: recipient, data: {}, content })
  })
}

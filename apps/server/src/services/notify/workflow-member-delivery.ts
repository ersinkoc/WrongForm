import { v } from '@oxog/vld'
import { resolveInstallationPublicUrl } from '@wrongform/kernel'
import type { EventConsumers } from '@wrongform/kernel'
import { storedTenantSettings } from '../../api/schemas/tenant-settings.js'
import { eligibleSubmissionMembers } from '../submissions/assignees.js'
import type { createFormEmailRenderer } from './form-email.js'
import type { FormEmailSender } from './form-email-delivery.js'

const request = v.strictObject({
  userId: v.string().regex(/^usr_[0-9A-HJKMNP-TV-Z]{26}$/u),
  notice: v.enum(['task_assigned', 'task_reminded', 'task_reassigned', 'task_escalated', 'run_failed']),
})
const member = v.strictObject({
  recipient: v.email(), locale: v.string(), settings: v.unknown(), brandName: v.string(),
  formId: v.string(), submissionId: v.string(), workspaceId: v.string(),
})

export function registerWorkflowMemberEmail({ consumers, publicUrl, render, send }: {
  readonly consumers: EventConsumers
  readonly publicUrl: string
  readonly render: Awaited<ReturnType<typeof createFormEmailRenderer>>
  readonly send: FormEmailSender
}) {
  const base = new URL(publicUrl)
  return consumers.registerCore('core.workflow.member_email_requested', 'send-workflow-member-email', async (event, { transaction, signal }) => {
    const { tenantId, subject } = event
    if (!tenantId) return
    const { userId, notice } = request.parse(event.data)
    const failure = notice === 'run_failed'
    if (subject.type !== (failure ? 'workflow_run' : 'workflow_task')) return
    const [row] = await transaction.query(`
      SELECT member.email AS recipient, member.locale, tenant.settings, tenant.name AS "brandName",
        f.id AS "formId", f.workspace_id AS "workspaceId", response.id AS "submissionId"
      FROM core.workflow_runs r
      JOIN core.workflow_versions version ON version.tenant_id = r.tenant_id AND version.workflow_id = r.workflow_id AND version.version = r.workflow_version
      JOIN core.submissions response ON response.tenant_id = r.tenant_id AND response.id = r.submission_id
        AND response.deleted_at IS NULL AND response.anonymized_at IS NULL
      JOIN core.forms f ON f.tenant_id = response.tenant_id AND f.id = response.form_id AND f.deleted_at IS NULL AND f.status <> 'archived'
      JOIN core.workspaces workspace ON workspace.tenant_id = f.tenant_id AND workspace.id = f.workspace_id AND workspace.archived_at IS NULL
      JOIN core.tenants tenant ON tenant.id = r.tenant_id AND tenant.status = 'active'
      JOIN core.tenant_member_directory member ON member.tenant_id = r.tenant_id AND member.user_id = $3
        AND member.status = 'active' AND member.user_active AND member.workflow_email
      LEFT JOIN core.workflow_tasks task ON NOT $4::boolean AND task.tenant_id = r.tenant_id AND task.run_id = r.id AND task.id = $2
      WHERE r.tenant_id = $1 AND (
        ($4 AND r.id = $2 AND r.status = 'failed' AND (
          version.published_by = member.user_id OR EXISTS (SELECT 1 FROM core.api_keys key
            WHERE key.tenant_id = r.tenant_id AND key.id = version.published_by AND key.created_by = member.user_id
              AND key.revoked_at IS NULL AND (key.expires_at IS NULL OR key.expires_at > statement_timestamp()))
        ))
        OR (NOT $4 AND r.status IN ('running','waiting') AND task.status = 'open'
          AND (task.due_at IS NULL OR task.due_at > statement_timestamp())
          AND ((task.assignee_type = 'user' AND task.assignee_id = member.user_id)
            OR (task.assignee_type = 'role' AND task.assignee_id = member.role_id)))
      )
    `, [tenantId, subject.id, userId, failure])
    if (!row) return
    const { recipient, locale, settings, brandName, formId, submissionId, workspaceId } = member.parse(row)
    const eligible = await eligibleSubmissionMembers(transaction, tenantId, workspaceId, {
      userIds: [userId], permissions: failure ? ['submissions:read', 'workflows:manage'] : ['submissions:read'], limit: 1,
    })
    if (!eligible.length) return
    const { branding } = storedTenantSettings.parse(settings)
    const brand = { name: brandName, ...(branding.primary && { primary: branding.primary }) }
    const origin = await resolveInstallationPublicUrl(transaction, base)
    const inbox = new URL('/admin/forms/' + encodeURIComponent(formId) + '/submissions', origin)
    inbox.searchParams.set('response', submissionId)
    const content = render({ template: 'workflow-member', formTitle: brandName, inboxUrl: inbox.href, brand, locale, notice })
    signal.throwIfAborted()
    await send({ transaction, tenantId, signal }, { template: 'workflow-member', locale, to: recipient, data: {}, content })
  })
}

import { v } from '@oxog/vld'
import { createOpaqueToken, digestOpaqueToken, resolveInstallationPublicUrl, WfError } from '@wrongform/kernel'
import type { EventConsumers, InstallationKeySource } from '@wrongform/kernel'
import { workflowTaskIdSchema } from '@wrongform/workflow-engine'
import { storedTenantSettings } from '../../api/schemas/tenant-settings.js'
import { registerWorkflowActionLocation } from '../workflow/action-location.js'
import { loadAction } from '../workflow/action-links.js'
import { createWorkflowActionProof, createWorkflowActionToken } from '../workflow/action-token.js'
import type { createFormEmailRenderer } from './form-email.js'
import type { FormEmailSender } from './form-email-delivery.js'

const delivery = v.strictObject({
  recipient: v.email(), digest: v.string(), runId: v.string(), locale: v.string(),
})

export function registerWorkflowActionDelivery({ consumers, masterKey, publicUrl, render, send }: {
  readonly consumers: EventConsumers
  readonly masterKey: InstallationKeySource
  readonly publicUrl: string
  readonly render: Awaited<ReturnType<typeof createFormEmailRenderer>>
  readonly send: FormEmailSender
}) {
  const base = new URL(publicUrl)
  const createToken = createWorkflowActionToken(masterKey)
  const createProof = createWorkflowActionProof(masterKey)
  return consumers.registerCore('core.workflow.action_email_requested', 'send-workflow-approval', async (event, { transaction, signal, auditTransaction: authority = transaction }) => {
    const { tenantId, subject } = event
    if (!tenantId || subject.type !== 'workflow_task') return
    const taskId = workflowTaskIdSchema.parse(subject.id)
    const [row] = await transaction.query(`
      SELECT task.assignee_id AS recipient, task.action_token_hash AS digest, task.run_id AS "runId",
        COALESCE(s.meta ->> 'locale', publication.schema #>> '{settings,defaultLocale}') AS locale
      FROM core.workflow_tasks task
      JOIN core.workflow_runs r ON r.tenant_id = task.tenant_id AND r.id = task.run_id
      JOIN core.submissions s ON s.tenant_id = r.tenant_id AND s.id = r.submission_id
      JOIN core.form_versions publication ON publication.tenant_id = s.tenant_id AND publication.form_id = s.form_id AND publication.id = s.form_version_id
      JOIN core.tenants tenant ON tenant.id = task.tenant_id AND tenant.status = 'active'
      WHERE task.tenant_id = $1 AND task.id = $2 AND task.assignee_type = 'email' AND task.kind = 'approval'
        AND task.status = 'open' AND task.action_token_expires_at > statement_timestamp()
    `, [tenantId, taskId])
    if (!row) return
    const { recipient, digest, runId, locale } = delivery.parse(row)
    const token = createToken(tenantId, taskId)
    if (digestOpaqueToken(token) !== digest) return
    const action = await loadAction(transaction, { tenantId, taskId, runId, digest }, true, authority).catch((error: unknown) => {
      if (!(error instanceof WfError) || error.code !== 'workflow.action.not_found') throw error
      return undefined
    })
    if (!action) return
    const [existing] = await transaction.query(`
      SELECT action_authorization_nonce AS nonce FROM core.workflow_tasks
      WHERE tenant_id = $1 AND id = $2 AND action_authorization_expires_at > clock_timestamp()
    `, [tenantId, taskId])
    const nonce = typeof existing?.nonce === 'string' ? existing.nonce : createOpaqueToken()
    const authorizedToken = token + '.' + createProof(token, nonce)
    if (!existing) {
      const [updated] = await transaction.query(`
        UPDATE core.workflow_tasks SET action_authorization_nonce = $3, action_authorization_digest = $4,
          action_authorization_expires_at = LEAST(action_token_expires_at, due_at, clock_timestamp() + interval '10 minutes')
        WHERE tenant_id = $1 AND id = $2 AND status = 'open' AND action_token_expires_at > clock_timestamp()
          AND (due_at IS NULL OR due_at > clock_timestamp()) RETURNING id
      `, [tenantId, taskId, nonce, digestOpaqueToken(authorizedToken)])
      if (!updated) return
    }
    const [organization] = await authority.query("SELECT name, settings FROM core.tenants WHERE id = $1 AND status = 'active' FOR SHARE", [tenantId])
    if (!organization) return
    const { name, settings } = v.strictObject({ name: v.string(), settings: v.unknown() }).parse(organization)
    const { branding } = storedTenantSettings.parse(settings)
    const brand = { name, ...(branding.primary && { primary: branding.primary }) }
    const origin = await resolveInstallationPublicUrl(authority, base)
    if (transaction !== authority) await registerWorkflowActionLocation(authority, tenantId, token)
    const actionUrl = new URL('/a/review', origin)
    actionUrl.hash = authorizedToken
    const content = render({ template: 'workflow-approval', formTitle: action.formTitle, number: action.number, brand, locale,
      decisions: [...new Set(action.decisions)], actionUrl: actionUrl.href })
    signal.throwIfAborted()
    await send({ transaction: authority, tenantId, signal }, { template: 'workflow-approval', locale, to: recipient, data: {}, content })
  })
}

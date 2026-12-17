import { v } from '@oxog/vld'
import { can, WfError } from '@wrongform/kernel'
import type { DatabasePools, EventConsumers, SqlExecutor } from '@wrongform/kernel'
import { activeSlackWorkflowChannel } from '../notify/slack-delivery.js'
import type { SlackDelivery } from '../notify/slack-delivery.js'
import { requireTenantJobPermissions } from '../tenancy/job-identity.js'
import { acceptWorkflowInput } from './dispatch.js'
import { workflowSlackNotifyConfig } from './notify-action.js'
import { currentWorkflowRun, resultAlreadyQueued } from './runtime.js'

export const workflowSlackConsumer = 'core.deliver-workflow-slack'
const request = v.strictObject({ tokenId: v.string().min(1) })
const binding = v.strictObject({
  publisher: v.string().regex(/^(?:usr|key)_[0-9A-HJKMNP-TV-Z]{26}$/u),
  workspaceId: v.string(),
})
const keyPermissions = new Set(['submissions:read', 'workflows:manage', 'plugins:manage'])

async function slackBinding(tx: SqlExecutor, tenantId: string, runId: string) {
  const [row] = await tx.query(`
    SELECT version.published_by AS publisher, form.workspace_id AS "workspaceId"
    FROM core.workflow_runs run
    JOIN core.workflow_versions version
      ON version.tenant_id = run.tenant_id AND version.workflow_id = run.workflow_id AND version.version = run.workflow_version
    JOIN core.submissions response ON response.tenant_id = run.tenant_id AND response.id = run.submission_id
      AND response.deleted_at IS NULL AND response.anonymized_at IS NULL
    JOIN core.forms form ON form.tenant_id = response.tenant_id AND form.id = response.form_id
      AND form.deleted_at IS NULL AND form.status <> 'archived'
    WHERE run.tenant_id = $1 AND run.id = $2
  `, [tenantId, runId])
  return binding.safeParse(row).data
}

export function registerWorkflowSlackDelivery(consumers: EventConsumers, database: Pick<DatabasePools, 'withPlatform'>,
  delivery?: SlackDelivery) {
  return consumers.registerCore('core.workflow.slack_requested', 'deliver-workflow-slack', async (event, {
    transaction, auditTransaction: authority = transaction, signal, now,
  }) => {
    const { tenantId, subject } = event
    if (!tenantId || subject.type !== 'workflow_run') return
    const scope = { tenantId, runId: subject.id }
    const { tokenId } = request.parse(event.data)
    const current = await currentWorkflowRun(transaction, scope)
    const token = current?.state.tokens.find(entry => entry.id === tokenId && entry.status === 'active')
    const step = token && current?.definition.steps[token.stepId]
    if (!current || step?.type !== 'workflow-core-steps/notify' || !workflowSlackNotifyConfig.safeParse(step.config).success
      || await resultAlreadyQueued(transaction, scope, 'cancel') || await resultAlreadyQueued(transaction, scope, 'enter:' + tokenId)) return

    let delivered = false
    const source = delivery && await slackBinding(transaction, tenantId, scope.runId)
    if (source) {
      const { publisher, workspaceId } = source
      const actor = { kind: publisher.startsWith('usr_') ? 'user' : 'apiKey', id: publisher } as const
      const permissions = await requireTenantJobPermissions(database, authority,
        { tenantId, actor, requestId: event.id, now }, keyPermissions).catch((error: unknown) => {
        if (error instanceof WfError && ['auth.forbidden', 'tenant.not_found', 'tenant.suspended'].includes(error.code)) return
        throw error
      })
      if (permissions && can(permissions, 'plugins:manage') && can(permissions, 'submissions:read', { workspaceId })
        && can(permissions, 'workflows:manage', { workspaceId })) {
        const [workspace] = await authority.query(`
          SELECT id FROM core.workspaces WHERE tenant_id = $1 AND id = $2 AND archived_at IS NULL FOR SHARE
        `, [tenantId, workspaceId])
        const send = workspace && await activeSlackWorkflowChannel(delivery, authority, tenantId, true)
        if (send) {
          signal.throwIfAborted()
          delivered = await send('workflow-notice', { runId: scope.runId, submissionId: current.submissionId }, signal)
            .then(() => true, () => false)
          signal.throwIfAborted()
        }
      }
    }
    await acceptWorkflowInput(transaction, scope, 'enter:' + tokenId, {
      occurredAt: now.toISOString(), input: { kind: 'stepResult', tokenId, result: { complete: { outcome: delivered ? 'sent' : 'failed' } } },
    })
  })
}

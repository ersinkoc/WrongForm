import { v } from '@oxog/vld'
import { newId, WfError, workflowFailureNoticeTargetSchema, workflowNotificationTargetSchema } from '@wrongform/kernel'
import type { EventConsumers, OutboxTransaction, SqlExecutor, TenantContentRouter, workflowNoticeTargetSchema, workflowNotificationKindSchema } from '@wrongform/kernel'
import { eligibleSubmissionMembers } from '../submissions/assignees.js'

const assignment = workflowNotificationTargetSchema.extend({
  workspaceId: v.string(), assigneeType: v.enum(['user', 'role', 'email']), assigneeId: v.string(),
})
const stepNotice = workflowFailureNoticeTargetSchema.extend({ workspaceId: v.string() })
const failure = workflowFailureNoticeTargetSchema.extend({ workspaceId: v.string(), publisher: v.string() })
const escalatedTask = v.object({ reason: v.literal('escalation') })
const noticeRecipient = v.object({ userId: v.string() })
const workflowInboxRequested = 'core.workflow.member_in_app_requested'
const notificationEvents = [
  ['workflow.task.created', 'task_assigned'],
  ['workflow.task.reminded', 'task_reminded'],
  ['workflow.task.reassigned', 'task_reassigned'],
] as const

interface Notification {
  readonly tenantId: string
  readonly source: string
  readonly occurredAt: string
  readonly kind: v.infer<typeof workflowNotificationKindSchema>
  readonly target: v.infer<typeof workflowNoticeTargetSchema>
}

export async function writeInAppNotification(tx: SqlExecutor, { tenantId, kind, source, occurredAt, target }: Notification, ids: readonly string[]) {
  if (ids.length === 0) return 0
  const written = await tx.query(`
    WITH created AS (
      INSERT INTO core.notifications (id, tenant_id, user_id, kind, source_event_id, data, created_at)
      SELECT recipient.id, $1, recipient.user_id, $2, $3, $4::jsonb, $5::timestamptz
      FROM unnest($6::text[], $7::text[]) AS recipient(id, user_id)
      JOIN core.tenant_member_directory member
        ON member.tenant_id = $1 AND member.user_id = recipient.user_id AND member.workflow_in_app
      ON CONFLICT (tenant_id, user_id, source_event_id) DO NOTHING
      RETURNING tenant_id, user_id
    )
    SELECT pg_catalog.pg_notify('wf_notifications', tenant_id || ':' || user_id) FROM created
  `, [tenantId, kind, source, target, occurredAt, ids.map(() => newId('ntf')), ids])
  return written.length
}

export async function queueWorkflowMemberEmail(tx: OutboxTransaction, { tenantId, kind, target }: Pick<Notification, 'tenantId' | 'kind' | 'target'>,
  ids: readonly string[], authority: SqlExecutor = tx) {
  if (!ids.length || kind === 'note_mentioned') return 0
  const subject = 'taskId' in target ? { type: 'workflow_task', id: target.taskId }
    : 'runId' in target ? { type: 'workflow_run', id: target.runId } : undefined
  if (!subject) return 0
  const recipients = await authority.query(`
    SELECT user_id AS id FROM core.tenant_member_directory
    WHERE tenant_id = $1 AND user_id = ANY($2::text[]) AND status = 'active' AND user_active AND workflow_email
  `, [tenantId, ids])
  for (const { id } of recipients) {
    await tx.emit('core.workflow.member_email_requested', { userId: v.string().parse(id), notice: kind }, { subject })
  }
  return recipients.length
}

export async function queueAssignedWorkflowInbox(tx: OutboxTransaction, authority: SqlExecutor, tenantId: string, runId: string,
  ids: readonly string[]) {
  if (ids.length === 0) return 0
  const recipients = await authority.query(`
    SELECT user_id AS id FROM core.tenant_member_directory
    WHERE tenant_id = $1 AND user_id = ANY($2::text[]) AND status = 'active' AND user_active AND workflow_in_app
  `, [tenantId, ids])
  for (const { id } of recipients) {
    await tx.emit(workflowInboxRequested, { userId: v.string().parse(id) }, { subject: { type: 'workflow_run', id: runId } })
  }
  return recipients.length
}

async function assignedWorkspaceActive(authority: SqlExecutor | undefined, tenantId: string, workspaceId: string) {
  if (!authority) return true
  const [workspace] = await authority.query(`SELECT workspace.id FROM core.workspaces workspace
    JOIN core.tenants tenant ON tenant.id = workspace.tenant_id AND tenant.status = 'active'
    WHERE workspace.tenant_id = $1 AND workspace.id = $2 AND workspace.archived_at IS NULL
    FOR SHARE OF workspace, tenant`, [tenantId, workspaceId])
  return Boolean(workspace)
}

export function registerWorkflowNotifications(consumers: EventConsumers, includeMail = false,
  content?: Pick<TenantContentRouter, 'writeAssignedWorkflowNotice'>): void {
  async function writeWorkflowInbox(tx: OutboxTransaction, authority: SqlExecutor | undefined,
    notification: Notification, ids: readonly string[]) {
    if (authority) {
      if (!content) throw new WfError('db.tenant_target_unavailable', 'The organization’s database is temporarily unavailable')
      await content.writeAssignedWorkflowNotice(notification.tenantId, authority, notification, ids)
    } else {
      await writeInAppNotification(tx, notification, ids)
    }
  }
  async function writeWorkflowNotification(tx: OutboxTransaction, authority: SqlExecutor | undefined,
    notification: Notification, ids: readonly string[]) {
    await writeWorkflowInbox(tx, authority, notification, ids)
    if (includeMail) await queueWorkflowMemberEmail(tx, notification, ids, authority ?? tx)
  }
  consumers.registerCore(workflowInboxRequested, 'deliver-workflow-step-inbox', async (event, { signal, transaction, auditTransaction }) => {
    const { tenantId, subject } = event
    if (!tenantId || subject.type !== 'workflow_run') return
    const { userId } = noticeRecipient.parse(event.data)
    const [row] = await transaction.query(`
      SELECT r.id AS "runId", response.id AS "submissionId", f.id AS "formId", f.workspace_id AS "workspaceId"
      FROM core.workflow_runs r
      JOIN core.submissions response ON response.tenant_id = r.tenant_id AND response.id = r.submission_id
        AND response.deleted_at IS NULL AND response.anonymized_at IS NULL
      JOIN core.forms f ON f.tenant_id = response.tenant_id AND f.id = response.form_id AND f.deleted_at IS NULL AND f.status <> 'archived'
      WHERE r.tenant_id = $1 AND r.id = $2 AND r.status IN ('running','waiting','completed','failed')
      FOR SHARE OF response
    `, [tenantId, subject.id])
    if (!row) return
    const { workspaceId, ...target } = stepNotice.parse(row)
    const authority = auditTransaction ?? transaction
    if (!await assignedWorkspaceActive(authority, tenantId, workspaceId)) return
    const members = await eligibleSubmissionMembers(authority, tenantId, workspaceId, {
      userIds: [userId], permissions: ['submissions:read'], limit: 1,
    })
    if (members.length === 0) return
    signal.throwIfAborted()
    await writeWorkflowInbox(transaction, auditTransaction, { tenantId, kind: 'workflow_notice', target,
      source: event.id, occurredAt: event.occurredAt }, [userId])
  })
  for (const [pattern, kind] of notificationEvents) {
    consumers.registerCore(pattern, 'notify-' + kind.replaceAll('_', '-'), async (event, { signal, transaction, auditTransaction }) => {
      const tenantId = event.tenantId
      if (!tenantId || event.subject.type !== 'workflow_task') return
      const [row] = await transaction.query(`
        SELECT task.id AS "taskId", task.assignee_type AS "assigneeType", task.assignee_id AS "assigneeId",
          response.id AS "submissionId", f.id AS "formId", f.workspace_id AS "workspaceId"
        FROM core.workflow_tasks task
        JOIN core.workflow_runs r ON r.tenant_id = task.tenant_id AND r.id = task.run_id AND r.status IN ('running','waiting')
        JOIN core.submissions response ON response.tenant_id = r.tenant_id AND response.id = r.submission_id
          AND response.deleted_at IS NULL AND response.anonymized_at IS NULL
        JOIN core.forms f ON f.tenant_id = response.tenant_id AND f.id = response.form_id AND f.deleted_at IS NULL AND f.status <> 'archived'
        WHERE task.tenant_id = $1 AND task.id = $2 AND task.status = 'open'
      `, [tenantId, event.subject.id])
      if (!row) return
      const { workspaceId, assigneeType, assigneeId, ...target } = assignment.parse(row)
      if (assigneeType === 'email' || !await assignedWorkspaceActive(auditTransaction, tenantId, workspaceId)) return
      if (kind === 'task_reassigned' && (assigneeType !== 'user' || noticeRecipient.safeParse(event.data).data?.userId !== assigneeId)) return
      const noticeKind = kind === 'task_assigned' && escalatedTask.safeParse(event.data).success ? 'task_escalated' : kind
      const limit = 250
      let after: string | null = null
      do {
        const members = await eligibleSubmissionMembers(auditTransaction ?? transaction, tenantId, workspaceId, {
          permissions: ['submissions:read'], limit, after,
          ...(assigneeType === 'user' ? { userIds: [assigneeId] } : { roleId: assigneeId }),
        })
        signal.throwIfAborted()
        await writeWorkflowNotification(transaction, auditTransaction, { tenantId, kind: noticeKind, target, source: event.id, occurredAt: event.occurredAt }, members.map(member => member.id))
        after = members.length === limit ? members.at(-1)?.id ?? null : null
      } while (after !== null)
    })
  }
  consumers.registerCore('workflow.run.failed', 'notify-run-failed', async (event, { signal, transaction, auditTransaction }) => {
    const tenantId = event.tenantId
    if (!tenantId || event.subject.type !== 'workflow_run') return
    const [row] = await transaction.query(`
      SELECT r.id AS "runId", response.id AS "submissionId", f.id AS "formId", f.workspace_id AS "workspaceId",
        version.published_by AS publisher
      FROM core.workflow_runs r
      JOIN core.workflow_versions version ON version.tenant_id = r.tenant_id AND version.workflow_id = r.workflow_id AND version.version = r.workflow_version
      JOIN core.submissions response ON response.tenant_id = r.tenant_id AND response.id = r.submission_id
        AND response.deleted_at IS NULL AND response.anonymized_at IS NULL
      JOIN core.forms f ON f.tenant_id = response.tenant_id AND f.id = response.form_id AND f.deleted_at IS NULL AND f.status <> 'archived'
      WHERE r.tenant_id = $1 AND r.id = $2 AND r.status = 'failed'
    `, [tenantId, event.subject.id])
    if (!row) return
    const { workspaceId, publisher, ...target } = failure.parse(row)
    if (!await assignedWorkspaceActive(auditTransaction, tenantId, workspaceId)) return
    const authority = auditTransaction ?? transaction
    const [key] = await authority.query(`SELECT created_by FROM core.api_keys WHERE tenant_id = $1 AND id = $2
      AND revoked_at IS NULL AND (expires_at IS NULL OR expires_at > statement_timestamp())`, [tenantId, publisher])
    const recipient = key ? v.string().parse(key.created_by) : publisher
    const members = await eligibleSubmissionMembers(authority, tenantId, workspaceId, {
      userIds: [recipient], permissions: ['submissions:read', 'workflows:manage'], limit: 1,
    })
    signal.throwIfAborted()
    await writeWorkflowNotification(transaction, auditTransaction, { tenantId, kind: 'run_failed', target, source: event.id, occurredAt: event.occurredAt }, members.map(member => member.id))
  })
}

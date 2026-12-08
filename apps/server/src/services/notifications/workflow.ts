import { v } from '@oxog/vld'
import { newId, workflowFailureNoticeTargetSchema, workflowNotificationTargetSchema } from '@wrongform/kernel'
import type { EventConsumers, OutboxTransaction, SqlExecutor, workflowNoticeTargetSchema, workflowNotificationKindSchema } from '@wrongform/kernel'
import { eligibleSubmissionMembers } from '../submissions/assignees.js'

const assignment = workflowNotificationTargetSchema.extend({
  workspaceId: v.string(), assigneeType: v.enum(['user', 'role', 'email']), assigneeId: v.string(),
})
const failure = workflowFailureNoticeTargetSchema.extend({ workspaceId: v.string(), publisher: v.string() })
const escalatedTask = v.object({ reason: v.literal('escalation') })
const reassign = v.object({ userId: v.string() })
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
  ids: readonly string[]) {
  if (!ids.length || kind === 'note_mentioned') return 0
  const subject = 'taskId' in target ? { type: 'workflow_task', id: target.taskId }
    : 'runId' in target ? { type: 'workflow_run', id: target.runId } : undefined
  if (!subject) return 0
  const recipients = await tx.query(`
    SELECT user_id AS id FROM core.tenant_member_directory
    WHERE tenant_id = $1 AND user_id = ANY($2::text[]) AND status = 'active' AND user_active AND workflow_email
  `, [tenantId, ids])
  for (const { id } of recipients) {
    await tx.emit('core.workflow.member_email_requested', { userId: v.string().parse(id), notice: kind }, { subject })
  }
  return recipients.length
}

async function writeWorkflowNotification(tx: OutboxTransaction, notification: Notification, ids: readonly string[], includeMail: boolean) {
  await writeInAppNotification(tx, notification, ids)
  if (includeMail) await queueWorkflowMemberEmail(tx, notification, ids)
}

export function registerWorkflowNotifications(consumers: EventConsumers, includeMail = false): void {
  for (const [pattern, kind] of notificationEvents) {
    consumers.registerCore(pattern, 'notify-' + kind.replaceAll('_', '-'), async (event, { signal, transaction }) => {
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
      if (assigneeType === 'email') return
      if (kind === 'task_reassigned' && (assigneeType !== 'user' || reassign.safeParse(event.data).data?.userId !== assigneeId)) return
      const noticeKind = kind === 'task_assigned' && escalatedTask.safeParse(event.data).success ? 'task_escalated' : kind
      const limit = 250
      let after: string | null = null
      do {
        const members = await eligibleSubmissionMembers(transaction, tenantId, workspaceId, {
          permissions: ['submissions:read'], limit, after,
          ...(assigneeType === 'user' ? { userIds: [assigneeId] } : { roleId: assigneeId }),
        })
        signal.throwIfAborted()
        await writeWorkflowNotification(transaction, { tenantId, kind: noticeKind, target, source: event.id, occurredAt: event.occurredAt }, members.map(member => member.id), includeMail)
        after = members.length === limit ? members.at(-1)?.id ?? null : null
      } while (after !== null)
    })
  }
  consumers.registerCore('workflow.run.failed', 'notify-run-failed', async (event, { signal, transaction }) => {
    const tenantId = event.tenantId
    if (!tenantId || event.subject.type !== 'workflow_run') return
    const [row] = await transaction.query(`
      SELECT r.id AS "runId", response.id AS "submissionId", f.id AS "formId", f.workspace_id AS "workspaceId",
        COALESCE(key.created_by, version.published_by) AS publisher
      FROM core.workflow_runs r
      JOIN core.workflow_versions version ON version.tenant_id = r.tenant_id AND version.workflow_id = r.workflow_id AND version.version = r.workflow_version
      JOIN core.submissions response ON response.tenant_id = r.tenant_id AND response.id = r.submission_id
        AND response.deleted_at IS NULL AND response.anonymized_at IS NULL
      JOIN core.forms f ON f.tenant_id = response.tenant_id AND f.id = response.form_id AND f.deleted_at IS NULL AND f.status <> 'archived'
      LEFT JOIN core.api_keys key ON key.tenant_id = r.tenant_id AND key.id = version.published_by AND key.revoked_at IS NULL
        AND (key.expires_at IS NULL OR key.expires_at > statement_timestamp())
      WHERE r.tenant_id = $1 AND r.id = $2 AND r.status = 'failed'
    `, [tenantId, event.subject.id])
    if (!row) return
    const { workspaceId, publisher, ...target } = failure.parse(row)
    const members = await eligibleSubmissionMembers(transaction, tenantId, workspaceId, {
      userIds: [publisher], permissions: ['submissions:read', 'workflows:manage'], limit: 1,
    })
    signal.throwIfAborted()
    await writeWorkflowNotification(transaction, { tenantId, kind: 'run_failed', target, source: event.id, occurredAt: event.occurredAt }, members.map(member => member.id), includeMail)
  })
}

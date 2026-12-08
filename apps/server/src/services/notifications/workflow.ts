import { v } from '@oxog/vld'
import { newId, workflowNotificationTargetSchema } from '@wrongform/kernel'
import type { EventConsumers } from '@wrongform/kernel'
import { eligibleSubmissionMembers } from '../submissions/assignees.js'

const assignment = workflowNotificationTargetSchema.extend({
  workspaceId: v.string(), assigneeType: v.enum(['user', 'role', 'email']), assigneeId: v.string(),
})
const reassign = v.object({ userId: v.string() })
const notificationEvents = [
  ['workflow.task.created', 'task_assigned'],
  ['workflow.task.reminded', 'task_reminded'],
  ['workflow.task.reassigned', 'task_reassigned'],
] as const

export function registerWorkflowNotifications(consumers: EventConsumers): void {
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
      const limit = 250
      let after: string | null = null
      do {
        const members = await eligibleSubmissionMembers(transaction, tenantId, workspaceId, {
          permissions: ['submissions:read'], limit, after,
          ...(assigneeType === 'user' ? { userIds: [assigneeId] } : { roleId: assigneeId }),
        })
        signal.throwIfAborted()
        if (members.length > 0) await transaction.query(`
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
        `, [tenantId, kind, event.id, target, event.occurredAt, members.map(() => newId('ntf')), members.map(member => member.id)])
        after = members.length === limit ? members.at(-1)?.id ?? null : null
      } while (after !== null)
    })
  }
}

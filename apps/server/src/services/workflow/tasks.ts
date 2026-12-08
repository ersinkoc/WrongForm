import { v } from '@oxog/vld'
import { can, dataKeySchema } from '@wrongform/kernel'
import type { WorkflowTaskRecord, WrongformKernel } from '@wrongform/kernel'
import { workflowTaskIdSchema, workflowTaskListSchema } from '@wrongform/workflow-engine'
import { submissionIdSchema } from '../../api/schemas/submissions.js'
import { jsonResponse } from '../../http/json.js'
import type { HttpRoute } from '../../http/route.js'
import { allowedFormWorkspaces, withFormScope } from '../forms/form-access.js'
import { resolveWorkflowAssignees } from './assignees.js'
import type { Assign } from './effects.js'
import { workflowSlaAt, workflowTaskDueAt } from './sla.js'

export const assignWorkflowTask: Assign = async (tx, scope, task, stepId, evaluate, enteredAt) => {
  const recipients = await resolveWorkflowAssignees(tx, { ...scope, evaluate }, task.assignee)
  const dueAt = await workflowTaskDueAt(tx, scope.tenantId, task, enteredAt)
  const { sla } = task
  const escalationAt = sla?.escalate && await workflowSlaAt(tx, scope.tenantId, sla, sla.escalate.after, enteredAt)
  return recipients.map(recipient => ({ ...recipient, stepId, ...(dueAt !== undefined && { dueAt }),
    ...(escalationAt !== undefined && { escalationAt }) }))
}

export const storedTaskRecord = v.strictObject({
  id: workflowTaskIdSchema, runId: v.string(), stepId: v.string(),
  status: v.enum(['open', 'completed', 'cancelled', 'expired', 'escalated']), decision: v.string().nullable(),
  comment: v.string().nullable(), completedBy: v.string().nullable(), completedAt: v.date().nullable(),
})
const taskForm = v.object({ requireComment: v.enum(['never', 'onReject', 'always']).exactOptional(),
  editableKeys: v.array(v.string()).exactOptional() })
export const taskSettings = v.object({
  allowDelegate: v.boolean().exactOptional(), title: v.record(v.string()), allowedDecisions: v.array(v.string()), form: taskForm.exactOptional(),
})

export function workflowTaskRecord(raw: unknown): WorkflowTaskRecord {
  const { completedAt, ...record } = storedTaskRecord.parse(raw)
  return { ...record, completedAt: completedAt?.toISOString() ?? null }
}

const listRow = v.strictObject({
  id: workflowTaskIdSchema, runId: v.string(), submissionId: submissionIdSchema, formId: v.string(), name: v.string(),
  formTitle: v.string(), workspaceId: v.string(),
  responseNumber: v.string().regex(/^[1-9][0-9]{0,15}$/u).transform(Number),
  spec: taskSettings, delegable: v.boolean(), createdAt: v.date(), dueAt: v.date().nullable(), remindedAt: v.date().nullable(),
})

export function createWorkflowTaskListRoute(kernel: Pick<WrongformKernel, 'requests' | 'events'>): HttpRoute {
  const withScope = withFormScope(kernel)
  return {
    path: '/api/v1/tasks', method: 'get', operationId: 'listMyWorkflowTasks', summary: 'List the current member’s open workflow tasks',
    authentication: 'required', parameters: [
      { in: 'query', name: 'mine', required: false, schema: v.literal('true') },
      { in: 'query', name: 'status', required: false, schema: v.literal('open') },
      { in: 'query', name: 'submissionId', required: false, schema: submissionIdSchema },
    ],
    responses: { 200: { description: 'Open workflow tasks', schema: workflowTaskListSchema } },
    async handler({ request }) {
      const id = new URL(request.url).searchParams.get('submissionId')
      const items = await withScope(async (tx, scope) => {
        if (scope.actor.kind !== 'user') return []
        const workspaces = allowedFormWorkspaces(scope, 'submissions:read')
        const rows = await tx.query(`
          SELECT task.id, task.run_id AS "runId", r.submission_id AS "submissionId", f.id AS "formId", f.title AS "formTitle", w.id AS "workspaceId", response.number::text AS "responseNumber", definition.name,
            task.spec, task.action_token_hash IS NULL AS delegable, task.created_at AS "createdAt", task.due_at AS "dueAt", task.reminded_at AS "remindedAt"
          FROM core.workflow_tasks task
          JOIN core.workflow_runs r ON r.tenant_id = task.tenant_id AND r.id = task.run_id AND r.status IN ('running','waiting')
          JOIN core.workflows definition ON definition.tenant_id = r.tenant_id AND definition.id = r.workflow_id
          JOIN core.submissions response ON response.tenant_id = r.tenant_id AND response.id = r.submission_id
            AND response.deleted_at IS NULL AND response.anonymized_at IS NULL
          JOIN core.forms f ON f.tenant_id = response.tenant_id AND f.id = response.form_id AND f.deleted_at IS NULL AND f.status <> 'archived'
          JOIN core.workspaces w ON w.tenant_id = f.tenant_id AND w.id = f.workspace_id AND w.archived_at IS NULL
          JOIN core.tenant_member_directory member ON member.tenant_id = r.tenant_id AND member.user_id = $2
            AND member.status = 'active' AND member.user_active
          WHERE task.tenant_id = $1 AND task.status = 'open' AND (task.due_at IS NULL OR task.due_at > now())
            AND NOT EXISTS (
              SELECT 1 FROM core.workflow_run_inputs complete WHERE complete.tenant_id = task.tenant_id
                AND complete.run_id = task.run_id AND complete.input_key IN ('task:' || task.token_id, 'cancel')
            )
            AND NOT EXISTS (
              SELECT 1 FROM core.workflow_tasks decided WHERE decided.tenant_id = task.tenant_id AND decided.run_id = task.run_id
                AND decided.token_id = task.token_id AND decided.status = 'completed' AND decided.completed_by = member.user_id
            )
            AND ($3::text[] IS NULL OR w.id = ANY($3)) AND ($4::text IS NULL OR response.id = $4)
            AND ((task.assignee_type = 'user' AND task.assignee_id = member.user_id)
              OR (task.assignee_type = 'role' AND task.assignee_id = member.role_id))
          ORDER BY task.created_at DESC, task.id DESC LIMIT 50
        `, [scope.tenantId, scope.actor.id, workspaces, id])
        return rows.map(raw => {
          const { spec, createdAt, dueAt, remindedAt, delegable, workspaceId, ...row } = listRow.parse(raw)
          const editableKeys = can(scope.permissions, 'submissions:edit', { workspaceId })
            ? spec.form?.editableKeys?.filter(key => dataKeySchema.safeParse(key).success) : undefined
          return { ...row, title: spec.title, allowedDecisions: spec.allowedDecisions, createdAt: createdAt.toISOString(), dueAt: dueAt?.toISOString() ?? null,
            remindedAt: remindedAt?.toISOString() ?? null,
            ...(editableKeys?.length && { editableKeys }),
            canDelegate: delegable && spec.allowDelegate === true, requireComment: spec.form?.requireComment ?? 'never' }
        })
      })
      return jsonResponse(workflowTaskListSchema.parse({ items }), 200, { 'Cache-Control': 'no-store' })
    },
  }
}

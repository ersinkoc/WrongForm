import { v } from '@oxog/vld'
import { can, dataKeySchema, WfError, workflowActionSummaryKeysSchema } from '@wrongform/kernel'
import type { SqlExecutor, TenantContentReader, WorkflowTaskRecord, WrongformKernel } from '@wrongform/kernel'
import { workflowTaskFilterFields, workflowTaskFiltersSchema, workflowTaskIdSchema, workflowTaskListSchema } from '@wrongform/workflow-engine'
import type { WorkflowTaskFilters } from '@wrongform/workflow-engine'
import { submissionIdSchema } from '../../api/schemas/submissions.js'
import { jsonResponse } from '../../http/json.js'
import type { HttpRoute } from '../../http/route.js'
import { allowedFormWorkspaces, withFormReadScope } from '../forms/form-access.js'
import type { FormScope } from '../forms/form-access.js'
import { resolveWorkflowAssignees } from './assignees.js'
import type { Assign } from './effects.js'
import { workflowSlaAt, workflowTaskDueAt } from './sla.js'

export const assignWorkflowTask: Assign = async (tx, scope, task, stepId, evaluate, enteredAt, authority = tx) => {
  const recipients = (await resolveWorkflowAssignees(tx, { ...scope, evaluate }, task.assignee, authority))
    .filter(recipient => recipient.type !== 'email' || (task.kind === 'approval' && task.assignee.kind === 'email'))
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
  allowDelegate: v.boolean().exactOptional(), allowBulk: v.boolean().exactOptional(),
  summaryKeys: workflowActionSummaryKeysSchema.exactOptional(), title: v.record(v.string()), allowedDecisions: v.array(v.string()), form: taskForm.exactOptional(),
  sla: v.object({ onTimeout: v.enum(['outcome', 'none']) }).exactOptional(),
})

export function canApproveInBatch(kind: string, spec: v.infer<typeof taskSettings>): boolean {
  return kind === 'approval' && spec.allowBulk === true && spec.allowedDecisions.includes('approved') && spec.form?.requireComment !== 'always'
}

export function workflowTaskRecord(raw: unknown): WorkflowTaskRecord {
  const { completedAt, ...record } = storedTaskRecord.parse(raw)
  return { ...record, completedAt: completedAt?.toISOString() ?? null }
}

const listRow = v.strictObject({
  id: workflowTaskIdSchema, runId: v.string(), submissionId: submissionIdSchema, formId: v.string(), name: v.string(),
  formTitle: v.string(), workspaceId: v.string(),
  responseNumber: v.string().regex(/^[1-9][0-9]{0,15}$/u).transform(Number),
  spec: taskSettings, delegable: v.boolean(), createdAt: v.date(), dueAt: v.date().nullable(), remindedAt: v.date().nullable(),
  decision: v.string().nullable(), completedAt: v.date().nullable(), kind: v.string(),
})

const eligibility = v.strictObject({ roleId: v.string(), workspaces: v.array(v.string()).nullable() })

const eligibleTasks = `
  SELECT task.id, task.run_id AS "runId", r.submission_id AS "submissionId", f.id AS "formId", f.title AS "formTitle",
    w.id AS "workspaceId", response.number::text AS "responseNumber", definition.name, task.spec, task.decision, task.kind,
    task.action_token_hash IS NULL AS delegable, task.created_at AS "createdAt", task.due_at AS "dueAt",
    task.reminded_at AS "remindedAt", task.completed_at AS "completedAt"
  FROM core.workflow_tasks task
  JOIN core.workflow_runs r ON r.tenant_id = task.tenant_id AND r.id = task.run_id
  JOIN core.workflows definition ON definition.tenant_id = r.tenant_id AND definition.id = r.workflow_id
  JOIN core.submissions response ON response.tenant_id = r.tenant_id AND response.id = r.submission_id
    AND response.deleted_at IS NULL AND response.anonymized_at IS NULL
  JOIN core.forms f ON f.tenant_id = response.tenant_id AND f.id = response.form_id AND f.deleted_at IS NULL AND f.status <> 'archived'
  JOIN core.workspaces w ON w.tenant_id = f.tenant_id AND w.id = f.workspace_id AND w.archived_at IS NULL
  WHERE task.tenant_id = $1 AND ($3::text[] IS NULL OR w.id = ANY($3)) AND ($4::text IS NULL OR response.id = $4)
    AND (($5 = 'open' AND task.status = 'open' AND r.status IN ('running','waiting')
      AND (task.due_at IS NULL OR task.due_at > now() OR task.spec->'sla'->>'onTimeout' = 'none')
      AND NOT EXISTS (
        SELECT 1 FROM core.workflow_run_inputs complete WHERE complete.tenant_id = task.tenant_id
          AND complete.run_id = task.run_id AND complete.input_key IN ('task:' || task.token_id, 'cancel')
      )
      AND NOT EXISTS (
        SELECT 1 FROM core.workflow_tasks decided WHERE decided.tenant_id = task.tenant_id AND decided.run_id = task.run_id
          AND decided.token_id = task.token_id AND decided.status = 'completed' AND decided.completed_by = $2
      )
      AND ((task.assignee_type = 'user' AND task.assignee_id = $2)
        OR (task.assignee_type = 'role' AND task.assignee_id = $6)))
    OR ($5 = 'completed' AND task.status = 'completed' AND task.completed_by = $2))
`

export async function readWorkflowTasks(tx: SqlExecutor, scope: FormScope, authority: SqlExecutor,
  { status = 'open', formId, deadline }: WorkflowTaskFilters, id: string | null, includeForms: boolean) {
  if (scope.actor.kind !== 'user') return { items: [] }
  const allowed = allowedFormWorkspaces(scope, 'submissions:read')
  const [member] = await authority.query(`
    SELECT member.role_id AS "roleId", CASE WHEN $4::boolean THEN ARRAY(
      SELECT id FROM core.workspaces WHERE tenant_id = $1 AND archived_at IS NULL
        AND ($3::text[] IS NULL OR id = ANY($3))
    ) ELSE $3::text[] END AS workspaces
    FROM core.tenant_member_directory member
    WHERE member.tenant_id = $1 AND member.user_id = $2 AND member.status = 'active' AND member.user_active
  `, [scope.tenantId, scope.actor.id, allowed, authority !== tx])
  if (!member) return { items: [], ...(includeForms && { forms: [] }) }
  const { roleId, workspaces } = eligibility.parse(member)
  const bindings = [scope.tenantId, scope.actor.id, workspaces, id, status, roleId]
  const rows = await tx.query(`SELECT * FROM (${eligibleTasks}) eligible
    WHERE ($7::text IS NULL OR "formId" = $7)
      AND ($8::text IS NULL OR ($8 = 'none' AND "dueAt" IS NULL)
        OR ($8 = 'soon' AND "dueAt" > now() AND "dueAt" <= now() + interval '24 hours'))
    ORDER BY COALESCE("completedAt", "createdAt") DESC, id DESC LIMIT 50`, [...bindings, formId ?? null, deadline ?? null])
  const forms = includeForms ? await tx.query(`
    SELECT DISTINCT "formId" AS id, "formTitle" AS title FROM (${eligibleTasks}) eligible
    ORDER BY title, id LIMIT 200
  `, bindings) : undefined
  const items = rows.map(raw => {
    const { spec, createdAt, dueAt, remindedAt, completedAt, decision, kind, delegable, workspaceId, ...row } = listRow.parse(raw)
    const isOpen = status === 'open'
    const editableKeys = isOpen && can(scope.permissions, 'submissions:edit', { workspaceId })
      ? spec.form?.editableKeys?.filter(key => dataKeySchema.safeParse(key).success) : undefined
    return { ...row, title: spec.title, allowedDecisions: spec.allowedDecisions, createdAt: createdAt.toISOString(), dueAt: dueAt?.toISOString() ?? null,
      remindedAt: remindedAt?.toISOString() ?? null,
      ...(completedAt && decision && { completion: { decision, at: completedAt.toISOString() } }),
      ...(editableKeys?.length && { editableKeys }),
      ...(isOpen && canApproveInBatch(kind, spec) && { canApproveInBatch: true as const }),
      canDelegate: isOpen && delegable && spec.allowDelegate === true, requireComment: spec.form?.requireComment ?? 'never' }
  })
  return { items, ...(forms && { forms }) }
}

export function createWorkflowTaskListRoute(kernel: Pick<WrongformKernel, 'requests' | 'events'>,
  content?: Pick<TenantContentReader, 'read'>): HttpRoute {
  const read = withFormReadScope(kernel, content)
  return {
    path: '/api/v1/tasks', method: 'get', operationId: 'listMyWorkflowTasks', summary: 'List the current member’s workflow tasks',
    authentication: 'required',
    parameters: [
      { in: 'query', name: 'mine', required: false, schema: v.literal('true') },
      { in: 'query', name: 'status', required: false, schema: workflowTaskFilterFields.status },
      { in: 'query', name: 'submissionId', required: false, schema: submissionIdSchema },
      { in: 'query', name: 'formId', required: false, schema: workflowTaskFilterFields.formId },
      { in: 'query', name: 'deadline', required: false, schema: workflowTaskFilterFields.deadline },
    ],
    responses: { 200: { description: 'Tasks for the active member', schema: workflowTaskListSchema } },
    async handler({ request }) {
      const params = new URL(request.url).searchParams
      const id = params.get('submissionId')
      const parsed = workflowTaskFiltersSchema.safeParse(Object.fromEntries(
        [...params].filter(([key]) => key === 'status' || key === 'formId' || key === 'deadline'),
      ))
      if (!parsed.success) throw new WfError('validation.workflow_task_filters', 'The task filters are invalid')
      const result = await read((tx, scope, authority) => readWorkflowTasks(tx, scope, authority, parsed.data, id, id === null))
      return jsonResponse(workflowTaskListSchema.parse(result), 200, { 'Cache-Control': 'no-store' })
    },
  }
}

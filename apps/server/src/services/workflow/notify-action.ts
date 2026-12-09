import { v } from '@oxog/vld'
import { workflowAssigneeSchema } from '@wrongform/kernel'
import type { WorkflowStepContext } from '@wrongform/kernel'
import { queueAssignedWorkflowInbox, queueWorkflowMemberEmail, writeInAppNotification } from '../notifications/workflow.js'
import { resolveWorkflowAssignees } from './assignees.js'
import type { InvokeWorkflowStep } from './runtime.js'

const member = workflowAssigneeSchema.refine(assignee => assignee.kind !== 'email' && assignee.kind !== 'submitter',
  'Choose organization members.')
export const workflowMemberNotifyConfig = v.strictObject({
  channel: v.enum(['in-app', 'email']), template: v.literal('workflow'), recipients: v.array(member).min(1), includePdf: v.literal(false).exactOptional(),
})

type Notify = WorkflowStepContext<unknown>['actions']['notify']

export async function notifyWorkflowMembers(input: InvokeWorkflowStep, evaluate: (source: string) => unknown,
  request: Parameters<Notify>[0]): Promise<boolean> {
  const { work, response, tx, authority, signal } = input
  if (work.kind !== 'step' || !workflowMemberNotifyConfig.safeParse(request).success) return false
  const { tenantId, runId, eventId, occurredAt } = work
  const ids = new Set<string>()
  for (const assignee of request.recipients) {
    signal.throwIfAborted()
    const explicit = assignee.kind === 'role' ? { ...assignee, mode: 'each' as const } : assignee
    const recipients = await resolveWorkflowAssignees(tx, { tenantId, workspaceId: response.workspaceId, submissionId: response.id, evaluate }, explicit, authority)
    for (const recipient of recipients) if (recipient.type === 'user') ids.add(recipient.id)
  }
  signal.throwIfAborted()
  const notice = { tenantId, source: eventId, occurredAt, kind: 'workflow_notice',
    target: { runId, submissionId: response.id, formId: response.formId } } as const
  if (request.channel === 'email') return await queueWorkflowMemberEmail(tx, notice, [...ids], authority) > 0
  if (authority) return await queueAssignedWorkflowInbox(tx, authority, tenantId, runId, [...ids]) > 0
  return await writeInAppNotification(tx, notice, [...ids]) > 0
}

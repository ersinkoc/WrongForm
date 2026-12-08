import { v } from '@oxog/vld'
import { workflowAssigneeSchema } from '@wrongform/kernel'
import type { WorkflowStepContext } from '@wrongform/kernel'
import { writeInAppNotification } from '../notifications/workflow.js'
import { resolveWorkflowAssignees } from './assignees.js'
import type { InvokeWorkflowStep } from './runtime.js'

const member = workflowAssigneeSchema.refine(assignee => assignee.kind !== 'email' && assignee.kind !== 'submitter',
  'Choose organization members.')
export const workflowInAppNotifyConfig = v.strictObject({
  channel: v.literal('in-app'), template: v.literal('workflow'), recipients: v.array(member).min(1), includePdf: v.literal(false).exactOptional(),
})

type Notify = WorkflowStepContext<unknown>['actions']['notify']

export async function notifyWorkflowMembers(input: InvokeWorkflowStep, evaluate: (source: string) => unknown,
  request: Parameters<Notify>[0]): Promise<boolean> {
  const { work, response, tx, signal } = input
  if (work.kind !== 'step' || !workflowInAppNotifyConfig.safeParse(request).success) return false
  const { tenantId, runId, eventId, occurredAt } = work
  const ids = new Set<string>()
  for (const assignee of request.recipients) {
    signal.throwIfAborted()
    const explicit = assignee.kind === 'role' ? { ...assignee, mode: 'each' as const } : assignee
    const recipients = await resolveWorkflowAssignees(tx, { tenantId, workspaceId: response.workspaceId, submissionId: response.id, evaluate }, explicit)
    for (const recipient of recipients) if (recipient.type === 'user') ids.add(recipient.id)
  }
  signal.throwIfAborted()
  const written = await writeInAppNotification(tx, {
    tenantId, source: eventId, occurredAt, kind: 'workflow_notice', target: { runId, submissionId: response.id, formId: response.formId },
  }, [...ids])
  return written > 0
}

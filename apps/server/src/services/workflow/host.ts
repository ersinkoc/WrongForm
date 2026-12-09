import { v } from '@oxog/vld'
import { dataKeySchema, formValuesSchema, WfError } from '@wrongform/kernel'
import type { WorkflowStepContext } from '@wrongform/kernel'
import type { AssigneeSpec, WorkflowDefinition } from '@wrongform/workflow-engine'
import { resolveWorkflowAssignees } from './assignees.js'
import type { WorkflowDocumentAction } from './document-action.js'
import type { InvokeWorkflowStep } from './runtime.js'
import { writeWorkflowResponseMetadata } from './response-metadata.js'
import { planWorkflowWebhook, registeredWebhookConfig } from './webhook-action.js'
import { notifyWorkflowMembers, workflowMemberNotifyConfig } from './notify-action.js'
import { planWorkflowClassification } from './classification-action.js'

const internalStepTypes = new Set([
  'workflow-core-steps/condition',
  'workflow-core-steps/ai-classify',
  'workflow-core-steps/generate-document',
  'workflow-core-steps/wait',
  'workflow-core-steps/parallel',
  'workflow-core-steps/join',
  'workflow-core-steps/set-status',
  'workflow-core-steps/set-tags',
  'workflow-core-steps/assign',
])

const memberAssignee = v.object({ kind: v.enum(['user', 'role', 'expr', 'dataset']) })
const approvalAssignee = v.union([memberAssignee, v.object({ kind: v.literal('email') })])
const basicSla = v.object({ escalate: v.object({ to: memberAssignee }).exactOptional() }).exactOptional()
const memberApproval = v.object({ assignees: v.array(approvalAssignee).min(1), editableKeys: v.array(dataKeySchema).exactOptional(), sla: basicSla })
const verifiedReview = v.object({ sla: v.object({ escalate: v.never().exactOptional() }).exactOptional() })
const memberTask = v.object({ assignee: memberAssignee, sla: basicSla })

export function canRunWorkflow(definition: WorkflowDefinition): boolean {
  return Object.values(definition.steps).every(step => {
    if (step.type === 'workflow-core-steps/approval') return memberApproval.safeParse(step.config).success
    if (step.type === 'workflow-core-steps/review') return verifiedReview.safeParse(step.config).success
    if (step.type === 'workflow-core-steps/task') return memberTask.safeParse(step.config).success
    if (step.type === 'workflow-core-steps/notify') return workflowMemberNotifyConfig.safeParse(step.config).success
    if (step.type === 'workflow-core-steps/webhook') return registeredWebhookConfig.safeParse(step.config).success
    return internalStepTypes.has(step.type)
  })
}

export function unavailableWorkflowCapability(): never {
  throw new WfError('workflow.capability_unavailable', 'The workflow capability is unavailable')
}

type Host = Pick<WorkflowStepContext<unknown>, 'actions' | 'services' | 'resolveAssignees'>
type Recipient = Awaited<ReturnType<Host['resolveAssignees']>>[number]

export function internalWorkflowHost(input: InvokeWorkflowStep, evaluate: (source: string) => unknown, document?: WorkflowDocumentAction): Host {
  const { response } = input
  return {
    actions: {
      notify: request => notifyWorkflowMembers(input, evaluate, request),
      generateDocument: request => document ? document(input, request) : unavailableWorkflowCapability(),
      postWebhook: request => planWorkflowWebhook(input, request), classify: () => planWorkflowClassification(input),
    },
    services: {
      notify: { send: unavailableWorkflowCapability },
      documents: { generate: unavailableWorkflowCapability },
      net: { fetch: unavailableWorkflowCapability },
      secrets: { get: unavailableWorkflowCapability },
      ai: { chat: unavailableWorkflowCapability },
      submissions: {
        get: unavailableWorkflowCapability, list: unavailableWorkflowCapability, addNote: unavailableWorkflowCapability,
        async update(id: string, patch: unknown) {
          const updated = await writeWorkflowResponseMetadata(input, id, patch)
          return {
            ...updated, formId: response.formId, formVersionId: response.versionId, number: response.number,
            createdAt: response.createdAt.toISOString(), values: formValuesSchema.parse(response.values), meta: {},
          }
        },
      },
    },
    async resolveAssignees(assignee: AssigneeSpec) {
      const explicit = assignee.kind === 'role' ? { ...assignee, mode: 'each' as const } : assignee
      const recipients = await resolveWorkflowAssignees(input.tx, {
        tenantId: input.work.tenantId, workspaceId: response.workspaceId, submissionId: response.id, evaluate,
      }, explicit, input.authority)
      return recipients.flatMap<Recipient>(recipient => {
        if (recipient.type === 'user') return [{ kind: 'user' as const, userId: recipient.id }]
        if (recipient.type === 'email') return [{ kind: 'email' as const, email: recipient.id }]
        return []
      })
    },
  }
}

import { formValuesSchema, WfError } from '@wrongform/kernel'
import type { WorkflowDefinition } from '@wrongform/workflow-engine'
import type { InvokeWorkflowStep } from './runtime.js'
import { writeWorkflowResponseMetadata } from './response-metadata.js'

const internalStepTypes = new Set([
  'workflow-core-steps/condition',
  'workflow-core-steps/wait',
  'workflow-core-steps/parallel',
  'workflow-core-steps/join',
  'workflow-core-steps/set-status',
  'workflow-core-steps/set-tags',
])

export function canRunWorkflow(definition: WorkflowDefinition): boolean {
  return Object.values(definition.steps).every(step => internalStepTypes.has(step.type))
}

export function unavailableWorkflowCapability(): never {
  throw new WfError('workflow.capability_unavailable', 'The workflow capability is unavailable')
}

export function internalWorkflowHost(input: InvokeWorkflowStep) {
  const { response } = input
  return {
    actions: {
      notify: unavailableWorkflowCapability, generateDocument: unavailableWorkflowCapability,
      postWebhook: unavailableWorkflowCapability, classify: unavailableWorkflowCapability,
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
    resolveAssignees: unavailableWorkflowCapability,
  }
}

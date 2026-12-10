import { v } from '@oxog/vld'
import { newId } from '@wrongform/kernel'
import type { EventConsumers, OutboxTransaction, SqlExecutor, WrongformKernel } from '@wrongform/kernel'
import { initialRunState, workflowDefinitionSchema } from '@wrongform/workflow-engine'
import type { WorkflowDefinition } from '@wrongform/workflow-engine'
import { workflowConditionLock } from '../scripts/workflow-conditions.js'
import type { WorkflowConditionLock } from '../scripts/workflow-conditions.js'
import { acceptWorkflowInput } from './dispatch.js'
import { canRunWorkflow } from './host.js'
import { readWorkflowResponse, workflowEnvironment, workflowFunctions } from './environment.js'
import type { WorkflowResponse } from './environment.js'

const publicationRow = v.strictObject({ id: v.string(), version: v.number().int().positive(), definition: workflowDefinitionSchema,
  scriptLock: workflowConditionLock.exactOptional() })
const changedStatus = v.object({ to: v.string() })

export function matchesCoreWorkflowTrigger(trigger: WorkflowDefinition['trigger'], event: { readonly type: string; readonly data: unknown }) {
  if (trigger.kind === 'submission.created') return event.type === trigger.kind
  if (trigger.kind !== 'submission.status_changed' || event.type !== trigger.kind) return false
  const { data } = changedStatus.safeParse(event.data)
  return Boolean(data && (!trigger.to || trigger.to.includes(data.to)))
}

interface Publication {
  readonly id: string
  readonly version: number
  readonly definition: WorkflowDefinition
  readonly scriptLock?: WorkflowConditionLock | undefined
}

export async function startWorkflowRun(tx: OutboxTransaction, tenantId: string, response: WorkflowResponse,
  publication: Publication, triggerKey: string, occurredAt: string, registries: WrongformKernel['registries'],
  authority: SqlExecutor = tx): Promise<string | undefined> {
  const priorRun = async () => {
    const [existing] = await tx.query(`
      SELECT id FROM core.workflow_runs WHERE tenant_id = $1 AND workflow_id = $2 AND trigger_key = $3 AND submission_id = $4
    `, [tenantId, publication.id, triggerKey, response.id])
    return typeof existing?.id === 'string' ? existing.id : undefined
  }
  const state = initialRunState()
  const condition = publication.definition.condition
  if (condition !== undefined) {
    const functions = await workflowFunctions(tx, tenantId, registries, publication.scriptLock, authority)
    if (workflowEnvironment(response, occurredAt, functions).evaluate(condition, state) !== true) return priorRun()
  }
  const id = newId('wfr')
  const [created] = await tx.query(`
    INSERT INTO core.workflow_runs (id, tenant_id, workflow_id, workflow_version, submission_id, trigger_key, status, state, started_at)
    VALUES ($1,$2,$3,$4,$5,$6,'running',$7::jsonb,$8::timestamptz)
    ON CONFLICT (tenant_id, workflow_id, trigger_key) DO NOTHING RETURNING id
  `, [id, tenantId, publication.id, publication.version, response.id, triggerKey, { ...state }, occurredAt])
  if (!created) return priorRun()
  await acceptWorkflowInput(tx, { tenantId, runId: id }, 'start', { occurredAt, input: { kind: 'start' },
    ...(condition !== undefined && { startConditionAccepted: true }) })
  await tx.emit('workflow.run.started', { submissionId: response.id }, { subject: { type: 'workflow_run', id } })
  return id
}

export function registerWorkflowCoreTriggers(consumers: EventConsumers, registries: WrongformKernel['registries']): void {
  for (const [pattern, name] of [['submission.created', 'workflow-created'], ['submission.status_changed', 'workflow-status']] as const) {
    consumers.registerCore(pattern, name, async (event, { transaction, signal, auditTransaction: authority = transaction }) => {
      if (!event.tenantId || event.subject.type !== 'submission') return
      const { tenantId, occurredAt } = event
      const response = await readWorkflowResponse(transaction, tenantId, event.subject.id, false, authority)
      if (!response) return
      if (authority !== transaction) {
        const [workspace] = await authority.query(`SELECT id FROM core.workspaces
          WHERE tenant_id = $1 AND id = $2 AND archived_at IS NULL FOR SHARE`, [tenantId, response.workspaceId])
        if (!workspace) return
      }
      const publications = await transaction.query(`
        WITH RECURSIVE parents AS (
          SELECT id, NULL::text AS workflow_id, payload ->> 'causationId' AS cause
          FROM core.outbox WHERE tenant_id = $1 AND id = $4
          UNION
          SELECT origin.id, run.workflow_id, origin.payload ->> 'causationId'
          FROM parents parent
          JOIN core.outbox command ON command.tenant_id = $1 AND command.id = parent.cause
            AND command.type IN ('core.workflow.step_requested', 'core.workflow.timer_requested', 'core.workflow.advance_requested')
          JOIN core.workflow_runs run ON run.tenant_id = $1 AND run.id = command.payload #>> '{subject,id}'
            AND run.submission_id = $5
          LEFT JOIN core.outbox origin ON origin.tenant_id = $1 AND origin.id = run.trigger_key
        )
        SELECT w.id, v.version, v.definition, v.script_lock AS "scriptLock" FROM core.workflows w
        JOIN LATERAL (
          SELECT version, definition, script_lock FROM core.workflow_versions
          WHERE tenant_id = w.tenant_id AND workflow_id = w.id AND version <= w.current_version
            AND published_at <= $3::timestamptz
          ORDER BY version DESC LIMIT 1
        ) v ON true
        WHERE w.tenant_id = $1 AND w.form_id = $2 AND w.status = 'published'
          AND NOT EXISTS (SELECT 1 FROM parents WHERE workflow_id = w.id)
        ORDER BY w.id
        FOR SHARE OF w
      `, [tenantId, response.formId, occurredAt, event.id, response.id])
      for (const raw of publications) {
        signal.throwIfAborted()
        const publication = publicationRow.parse(raw)
        if (canRunWorkflow(publication.definition) && matchesCoreWorkflowTrigger(publication.definition.trigger, event)) {
          await startWorkflowRun(transaction, tenantId, response, publication, event.id, occurredAt, registries, authority)
        }
      }
    })
  }
}

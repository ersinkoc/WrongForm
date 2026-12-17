import { v } from '@oxog/vld'
import type { SqlExecutor } from '@wrongform/kernel'
import { reduce, workflowDefinitionSchema, workflowRunInputSchema, workflowRunStateSchema } from '@wrongform/workflow-engine'
import type { Effect, RunInput, RunState, WorkflowEnvironment } from '@wrongform/workflow-engine'

export interface RunScope {
  readonly tenantId: string
  readonly runId: string
}

export type EffectScope = RunScope & { readonly workflowId: string; readonly submissionId: string }

export interface QueuedInput {
  readonly occurredAt: string
  readonly input: RunInput
  readonly startConditionAccepted?: true
}

interface Operations {
  prepare?(input: RunInput, state: RunState, scope: EffectScope, occurredAt: string): Promise<RunInput>
  evaluate(source: string, state: Parameters<WorkflowEnvironment['evaluate']>[1], scope: EffectScope, occurredAt: string): unknown
  persist(tx: SqlExecutor, scope: EffectScope, effects: readonly Effect[], occurredAt: string): Promise<void>
}

const queuedInput = v.strictObject({
  occurredAt: v.iso.datetime({ offset: true }), input: workflowRunInputSchema, startConditionAccepted: v.literal(true).exactOptional(),
})
const runRow = v.strictObject({ workflowId: v.string(), submissionId: v.string(), definition: workflowDefinitionSchema, state: workflowRunStateSchema })
const inputRow = v.strictObject({ inputKey: v.string(), input: queuedInput })

export async function enqueueWorkflowInput(tx: SqlExecutor, scope: RunScope, key: string, entry: QueuedInput): Promise<boolean> {
  const values = [scope.tenantId, scope.runId] as const
  const [run] = await tx.query(`
    SELECT id FROM core.workflow_runs
    WHERE tenant_id = $1 AND id = $2 AND status IN ('running', 'waiting')
    FOR UPDATE
  `, values)
  if (!run) return false
  const [added] = await tx.query(`
    INSERT INTO core.workflow_run_inputs (tenant_id, run_id, input_key, input)
    VALUES ($1,$2,$3,$4::jsonb) ON CONFLICT (tenant_id, run_id, input_key) DO NOTHING RETURNING input_key
  `, [...values, key, queuedInput.parse(entry)])
  return Boolean(added)
}

function runStatus(state: RunState): 'running' | 'waiting' | 'completed' | 'cancelled' | 'failed' {
  if (state.failure) return 'failed'
  if (state.outcome) return state.outcome === 'cancelled' ? 'cancelled' : 'completed'
  return state.tokens.some(token => token.status === 'active') ? 'running' : 'waiting'
}

export async function advanceWorkflowRun(tx: SqlExecutor, scope: RunScope, operations: Operations): Promise<boolean> {
  const values = [scope.tenantId, scope.runId] as const
  const [run] = await tx.query(`
    SELECT r.workflow_id AS "workflowId", r.submission_id AS "submissionId", r.state, v.definition
    FROM core.workflow_runs r JOIN core.workflow_versions v
      ON v.tenant_id = r.tenant_id AND v.workflow_id = r.workflow_id AND v.version = r.workflow_version
    WHERE r.tenant_id = $1 AND r.id = $2 AND r.status IN ('running', 'waiting')
    FOR UPDATE OF r
  `, values)
  if (!run) return false
  const [row] = await tx.query(`
    SELECT input_key AS "inputKey", input FROM core.workflow_run_inputs
    WHERE tenant_id = $1 AND run_id = $2 AND processed_at IS NULL
    ORDER BY ordinal LIMIT 1
  `, values)
  if (!row) return false

  const { workflowId, submissionId, definition, state } = runRow.parse(run)
  const { inputKey, input: { occurredAt, input, startConditionAccepted } } = inputRow.parse(row)
  const effectScope = { ...scope, workflowId, submissionId }
  const { condition, ...published } = definition
  const resolvedCondition = input.kind === 'start' && startConditionAccepted ? undefined : condition
  const resolvedInput = operations.prepare ? await operations.prepare(input, state, effectScope, occurredAt) : input
  const next = reduce({ ...published, ...(resolvedCondition && { condition: resolvedCondition }) }, state, resolvedInput, {
    now: occurredAt, evaluate: (source, current) => operations.evaluate(source, current, effectScope, occurredAt),
  })
  const status = runStatus(next.state)
  const terminal = status === 'completed' || status === 'cancelled' || status === 'failed'
  const stateToSave = workflowRunStateSchema.parse(next.state)
  const enteredAt: Record<string, string> = {}
  for (const { tokenId, stepId } of next.state.history.slice(state.history.length)) {
    const token = state.tokens.find(current => current.id === tokenId)
    if (!token) continue
    let first = token.enteredAt
    if (token.branchOf) {
      for (const branch of state.tokens) {
        if (branch.branchOf === token.branchOf && branch.stepId === stepId && branch.join === 'all'
          && Date.parse(branch.enteredAt) < Date.parse(first)) first = branch.enteredAt
      }
    }
    enteredAt[tokenId] = first
  }
  await operations.persist(tx, effectScope, next.effects, occurredAt)
  await tx.query(`
    UPDATE core.workflow_runs SET state = $3::jsonb, status = $4, completed_at = $5::timestamptz,
      step_started_at = step_started_at || $6::text::jsonb
    WHERE tenant_id = $1 AND id = $2
  `, [...values, { ...stateToSave }, status, terminal ? occurredAt : null, JSON.stringify(enteredAt)])
  await tx.query(`
    UPDATE core.workflow_run_inputs SET processed_at = statement_timestamp()
    WHERE tenant_id = $1 AND run_id = $2 AND input_key = $3
  `, [...values, inputKey])
  return true
}

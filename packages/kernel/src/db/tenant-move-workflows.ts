import { v } from '@oxog/vld'
import { WfError } from '../errors.js'
import type { SqlExecutor } from './pools.js'
import { copyTenantTable, tenantMoveSerializationSettings } from './tenant-move-rows.js'

const tables = [
  ['workflows', ['id']], ['workflow_versions', ['workflow_id', 'version']], ['workflow_runs', ['id']],
  ['workflow_tasks', ['id']], ['workflow_waits', ['id']], ['workflow_run_inputs', ['run_id', 'input_key']],
  ['workflow_webhook_requests', ['id']], ['workflow_classification_requests', ['id']], ['submission_correction_requests', ['id']],
] as const
const ordinalState = v.strictObject({
  maximum: v.string().regex(/^(?:0|[1-9][0-9]*)$/u),
  lastValue: v.string().regex(/^[1-9][0-9]*$/u),
  called: v.boolean(),
})
const largestOrdinal = 9_223_372_036_854_775_807n

async function advanceWorkflowInputOrdinal(target: SqlExecutor, tenantId: string) {
  const [record] = await target.query(`
    SELECT (SELECT COALESCE(max(ordinal), 0)::text FROM core.workflow_run_inputs WHERE tenant_id = $1) AS maximum,
           last_value::text AS "lastValue", is_called AS called
    FROM core.workflow_run_inputs_ordinal_seq`, [tenantId])
  const { maximum, lastValue, called } = ordinalState.parse(record)
  const required = BigInt(maximum) + 1n
  const current = BigInt(lastValue) + (called ? 1n : 0n)
  if (required > largestOrdinal || current > largestOrdinal) {
    throw new WfError('db.tenant_move_workflow_ordinal_exhausted', 'The target workflow input ordinal cannot advance')
  }
  if (required > current) {
    // RESTART is transactional. setval would survive a rollback of the copied rows.
    await target.query(`ALTER TABLE core.workflow_run_inputs ALTER COLUMN ordinal RESTART WITH ${required}`)
  }
}

export async function copyWorkflowContent(source: SqlExecutor, target: SqlExecutor, tenantId: string): Promise<Record<string, number>> {
  await source.query(tenantMoveSerializationSettings)
  await target.query(tenantMoveSerializationSettings)
  await target.query('SET CONSTRAINTS core.workflow_current_version DEFERRED')
  const counts: [string, number][] = []
  for (const [name, keys] of tables) {
    const count = await copyTenantTable(source, target, tenantId, {
      name, keys, ...(name === 'workflow_run_inputs' && { identity: 'ordinal' }),
    })
    counts.push([name, count])
  }
  await target.query('SET CONSTRAINTS core.workflow_current_version IMMEDIATE')
  await advanceWorkflowInputOrdinal(target, tenantId)
  return Object.fromEntries(counts)
}

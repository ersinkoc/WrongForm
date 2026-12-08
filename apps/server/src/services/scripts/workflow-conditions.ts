import { v } from '@oxog/vld'
import type { ExprFunctionDef } from '@wrongform/engine'
import { WfError } from '@wrongform/kernel'
import type { SqlExecutor } from '@wrongform/kernel'
import { createTenantExpressionFunctions, createTenantScriptEvaluator, tenantConditionExpressionSignature } from '@wrongform/script-sandbox'
import { runtimeScriptSourceSchema, tenantScriptRevision } from '../../api/schemas/tenant-scripts.js'
import { activeScriptVersions } from './draft-functions.js'

export const workflowConditionLock = v.record(v.string().regex(/^tenant\.[a-z][a-z0-9_]{0,62}$/u), tenantScriptRevision)
export type WorkflowConditionLock = v.infer<typeof workflowConditionLock>
export { tenantConditionExpressionSignature }

export async function activeWorkflowConditions(tx: SqlExecutor, tenantId: string): Promise<WorkflowConditionLock> {
  const active = await activeScriptVersions(tx, tenantId, 'condition')
  return Object.fromEntries(active.map(({ name, ...revision }) => ['tenant.' + name, revision]))
}

export async function workflowConditionFunctions(tx: SqlExecutor, tenantId: string,
  installed: ReadonlyMap<string, ExprFunctionDef>, lock?: WorkflowConditionLock) {
  if (!lock || Object.keys(lock).length === 0) return installed
  const requested = Object.entries(lock).map(([name, revision]) => ({ name: name.slice('tenant.'.length), ...revision }))
  const sources = v.array(runtimeScriptSourceSchema).parse(await tx.query(`
    SELECT script.name, version.source
    FROM jsonb_to_recordset($2::text::jsonb) AS wanted(name text, id text, version int, "sourceHash" text)
    JOIN core.tenant_scripts script ON script.tenant_id = $1 AND script.id = wanted.id AND script.kind = 'condition' AND script.name = wanted.name
    JOIN core.tenant_script_versions version ON version.tenant_id = script.tenant_id AND version.script_id = script.id
      AND version.version = wanted.version AND version.source_hash = wanted."sourceHash"
    ORDER BY script.name
  `, [tenantId, JSON.stringify(requested)]))
  if (sources.length !== requested.length || Object.keys(lock).some(name => installed.has(name))) {
    throw new WfError('validation.workflow_expression', 'A published workflow condition is unavailable')
  }
  const functions = createTenantExpressionFunctions(sources, await createTenantScriptEvaluator(), 'condition')
  return new Map([...installed, ...functions])
}

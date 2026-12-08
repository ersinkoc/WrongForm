import { v } from '@oxog/vld'
import type { EvaluationDiagnostic } from '@wrongform/engine'
import type { DatabasePools, SqlExecutor } from '@wrongform/kernel'
import { createTenantExpressionFunctions, createTenantScriptEvaluator } from '@wrongform/script-sandbox'
import { runtimeScriptSourceSchema, scriptId } from '../../api/schemas/tenant-scripts.js'
import { unavailableContribution } from '../respondent/published-contributions.js'

const lock = v.record(v.string().regex(/^tenant[./][a-z][a-z0-9_]{0,62}$/u), v.strictObject({
  id: scriptId, version: v.number().int().min(1).max(2_147_483_647), sourceHash: v.string().regex(/^[0-9a-f]{64}$/u),
}))

const storedScript = runtimeScriptSourceSchema.extend({ kind: v.enum(['function', 'validator']) })

export async function readPublishedTenantScripts(tx: SqlExecutor, tenantId: string, input?: Readonly<Record<string, unknown>>) {
  const functions: v.infer<typeof runtimeScriptSourceSchema>[] = []
  const validators: v.infer<typeof runtimeScriptSourceSchema>[] = []
  if (!input || Object.keys(input).length === 0) return { functions, validators }
  const versions = lock.safeParse(input)
  if (!versions.success) return unavailableContribution()
  const records = Object.entries(versions.data).map(([key, value]) => ({
    name: key.slice('tenant.'.length), kind: key.startsWith('tenant.') ? 'function' : 'validator', ...value,
  }))
  const rows = await tx.query(`
    SELECT s.name, s.kind, v.source
    FROM jsonb_to_recordset($2::text::jsonb) AS wanted(name text, kind text, id text, version int, "sourceHash" text)
    JOIN core.tenant_scripts s ON s.tenant_id = $1 AND s.id = wanted.id AND s.kind = wanted.kind AND s.name = wanted.name
    JOIN core.tenant_script_versions v ON v.tenant_id = s.tenant_id AND v.script_id = s.id
      AND v.version = wanted.version AND v.source_hash = wanted."sourceHash"
    ORDER BY s.name, s.kind
  `, [tenantId, JSON.stringify(records)])
  if (rows.length !== records.length) return unavailableContribution()
  for (const row of rows) {
    const { kind, ...script } = storedScript.parse(row)
    const target = kind === 'function' ? functions : validators
    target.push(script)
  }
  return { functions, validators }
}

export async function readPublishedTenantSources(tx: SqlExecutor, tenantId: string, input?: Readonly<Record<string, unknown>>) {
  return (await readPublishedTenantScripts(tx, tenantId, input)).functions
}

export async function readPublishedTenantFunctions(tx: SqlExecutor, tenantId: string, input?: Readonly<Record<string, unknown>>) {
  const sources = await readPublishedTenantSources(tx, tenantId, input)
  return sources.length > 0 ? preparePublishedTenantFunctions(sources) : undefined
}

export async function publishedTenantFunctions(database: Pick<DatabasePools, 'withTenant'> | undefined, tenantId: string,
  input: Readonly<Record<string, unknown>>) {
  if (!database) return unavailableContribution()
  const scripts = await database.withTenant(tenantId, tx => readPublishedTenantSources(tx, tenantId, input))
  return preparePublishedTenantFunctions(scripts)
}

async function preparePublishedTenantFunctions(scripts: Awaited<ReturnType<typeof readPublishedTenantSources>>) {
  const evaluate = await createTenantScriptEvaluator()
  let unavailable = false
  const functions = createTenantExpressionFunctions(scripts, (input, spend) => {
    const result = evaluate(input, spend)
    if (!result.ok) unavailable = true
    return result
  })
  return {
    functions,
    assertAvailable(diagnostics: readonly EvaluationDiagnostic[]) {
      if (unavailable || diagnostics.some(item => item.code === 'engine.budget_exceeded' || item.code === 'expr.tenant_script_failure')) {
        return unavailableContribution()
      }
    },
  }
}

export type PublishedTenantFunctions = Awaited<ReturnType<typeof publishedTenantFunctions>>

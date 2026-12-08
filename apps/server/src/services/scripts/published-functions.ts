import { v } from '@oxog/vld'
import type { EvaluationDiagnostic } from '@wrongform/engine'
import type { DatabasePools, SqlExecutor } from '@wrongform/kernel'
import { createTenantExpressionFunctions, createTenantScriptEvaluator, createTenantValidators } from '@wrongform/script-sandbox'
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

export type PublishedTenantScriptSources = Awaited<ReturnType<typeof readPublishedTenantScripts>>

export function hasPublishedTenantScripts(scripts: PublishedTenantScriptSources) {
  return scripts.functions.length > 0 || scripts.validators.length > 0
}

export async function readPublishedTenantSources(tx: SqlExecutor, tenantId: string, input?: Readonly<Record<string, unknown>>) {
  return (await readPublishedTenantScripts(tx, tenantId, input)).functions
}

export async function readPublishedTenantContributions(tx: SqlExecutor, tenantId: string, input?: Readonly<Record<string, unknown>>) {
  const scripts = await readPublishedTenantScripts(tx, tenantId, input)
  return hasPublishedTenantScripts(scripts) ? preparePublishedTenantContributions(scripts) : undefined
}

export async function publishedTenantContributions(database: Pick<DatabasePools, 'withTenant'> | undefined, tenantId: string,
  input: Readonly<Record<string, unknown>>) {
  if (!database) return unavailableContribution()
  const scripts = await database.withTenant(tenantId, tx => readPublishedTenantScripts(tx, tenantId, input))
  return preparePublishedTenantContributions(scripts)
}

async function preparePublishedTenantContributions(scripts: PublishedTenantScriptSources) {
  const evaluate = await createTenantScriptEvaluator()
  let unavailable = false
  const functions = createTenantExpressionFunctions(scripts.functions, (input, spend) => {
    const result = evaluate(input, spend)
    if (!result.ok) unavailable = true
    return result
  })
  const validators = new Map(createTenantValidators(scripts.validators, evaluate))
  for (const [id, validator] of validators) {
    validators.set(id, {
      ...validator,
      validate(value, params, context) {
        const issue = validator.validate(value, params, context)
        if (issue?.code === 'tenant.validator_unavailable') unavailable = true
        return issue
      },
    })
  }
  return {
    functions,
    validators,
    assertAvailable(diagnostics: readonly EvaluationDiagnostic[]) {
      if (unavailable || diagnostics.some(item => item.code === 'engine.budget_exceeded' || item.code === 'expr.tenant_script_failure')) {
        return unavailableContribution()
      }
    },
  }
}

export type PublishedTenantContributions = Awaited<ReturnType<typeof publishedTenantContributions>>

import { v } from '@oxog/vld'
import type { ExprFunctionDef, ExprFunctionSignature, ExprValue } from '@wrongform/engine'
import type { TenantScriptEvaluator } from './index.js'

export const tenantScriptName = v.string().regex(/^[a-z][a-z0-9_]{0,62}$/u)
const json: v.Schema<ExprValue, unknown, unknown> = v.lazy(() => v.union([
  v.null(), v.boolean(), v.number().refine(Number.isFinite), v.string(), v.array(json), v.record(v.string(), json),
]))
export const tenantExpressionSignature: ExprFunctionSignature = {
  params: [{ type: 'unknown', optional: true }], returns: 'unknown', variadic: true,
}
export const tenantConditionExpressionSignature: ExprFunctionSignature = { ...tenantExpressionSignature, returns: 'boolean' }

export interface TenantScriptSource {
  readonly name: string
  readonly source: string
}

export function createTenantExpressionFunctions(scripts: readonly TenantScriptSource[],
  evaluate: TenantScriptEvaluator, kind: 'function' | 'condition' = 'function'): ReadonlyMap<string, ExprFunctionDef> {
  const functions = new Map<string, ExprFunctionDef>()
  const signature = kind === 'condition' ? tenantConditionExpressionSignature : tenantExpressionSignature
  const response = kind === 'condition' ? v.boolean() : json
  for (const script of scripts) {
    const key = 'tenant.' + tenantScriptName.parse(script.name)
    if (functions.has(key)) throw new Error('Duplicate organization expression function')
    const source = script.source
    functions.set(key, {
      name: key, signature,
      impl(args, context) {
        if (context.spend?.(1_000) === false) return null
        const result = evaluate({ source, inputJson: JSON.stringify(args), locale: context.locale }, context.spend)
        if (result.ok) {
          const output: unknown = JSON.parse(result.outputJson)
          const parsed = response.safeParse(output)
          if (parsed.success) return parsed.data
        }
        context.diagnose('expr.tenant_script_failure')
        return null
      },
    })
  }
  return functions
}

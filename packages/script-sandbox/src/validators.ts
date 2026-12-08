import { v } from '@oxog/vld'
import type { EngineValidator } from '@wrongform/engine'
import { tenantScriptName } from './functions.js'
import type { TenantScriptSource } from './functions.js'
import type { TenantScriptEvaluator } from './index.js'

export const tenantValidatorParamsSchema = v.record(v.json<unknown>())
const input = v.strictObject({ value: v.json<unknown>(), params: tenantValidatorParamsSchema })
const invalid = Object.freeze({ code: 'tenant.validator_invalid', message: 'tenant.validator_invalid' })
const unavailable = Object.freeze({ code: 'tenant.validator_unavailable', message: 'tenant.validator_unavailable' })

export function createTenantValidators(scripts: readonly TenantScriptSource[], evaluate: TenantScriptEvaluator): ReadonlyMap<string, EngineValidator> {
  const validators = new Map<string, EngineValidator>()
  for (const script of scripts) {
    const id = 'tenant/' + tenantScriptName.parse(script.name)
    if (validators.has(id)) throw new Error('Duplicate organization validator')
    const source = script.source
    validators.set(id, {
      paramsSchema: tenantValidatorParamsSchema, appliesTo: 'any',
      validate(value, params, context) {
        const parsed = input.safeParse({ value, params })
        if (!parsed.success) return unavailable
        const result = evaluate({ source, inputJson: JSON.stringify(parsed.data), locale: context.locale })
        if (!result.ok) return unavailable
        if (result.outputJson === 'true') return null
        return result.outputJson === 'false' ? invalid : unavailable
      },
    })
  }
  return validators
}

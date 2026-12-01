import { v } from '@oxog/vld'
import { analyzeForm } from '@wrongform/engine'
import type { AnalysisIssue } from '@wrongform/engine'
import type { formSchema, WrongformKernel } from '@wrongform/kernel'
import { checkIssueSchema } from '../../api/schemas/builder-catalog.js'
import { enabledFields, enabledFunctions, enabledValidators, engineFields } from './contributions.js'

type Draft = v.infer<typeof formSchema>
type CheckIssue = v.infer<typeof checkIssueSchema>
const pluginIssues = v.array(checkIssueSchema)

function freezeSchema(value: unknown): void {
  if (typeof value !== 'object' || value === null || Object.isFrozen(value)) return
  Object.freeze(value)
  for (const child of Object.values(value)) freezeSchema(child)
}

function diagnostic({ code, severity, path, message, start, end, cycle }: AnalysisIssue): CheckIssue {
  return { code, severity, path: [...path], ...(message !== undefined && { message }),
    ...(start !== undefined && { start }), ...(end !== undefined && { end }), ...(cycle !== undefined && { cycle: [...cycle] }) }
}

export function checkDraftSchema(draft: Draft, registries: WrongformKernel['registries'], enabled: ReadonlySet<string>): CheckIssue[] {
  const schema = structuredClone(draft)
  freezeSchema(schema)
  const fields = enabledFields(registries, enabled)
  const definitions = new Map(fields.map(field => [field.entry.fullName, field]))
  const functions = new Map([...enabledFunctions(registries, enabled)].map(([name, item]) => [name, item.signature]))
  const validators = enabledValidators(registries, enabled)
  const analysis = analyzeForm(schema, { fields: engineFields(fields), functions })
  const issues = (analysis.success ? analysis.data.diagnostics : analysis.error).map(diagnostic)
  for (const node of Object.values(schema.nodes)) {
    const field = definitions.get(node.type)
    if (field && field.kind === node.kind && field.version === node.typeVersion
        && 'check' in field.entry && typeof field.entry.check === 'function' && field.propsSchema.safeParse(node.props).success) {
      try {
        issues.push(...pluginIssues.parse(field.entry.check(node, schema)))
      } catch {
        issues.push({ code: 'field.check_failed', severity: 'error', path: ['nodes', node.id] })
      }
    }
    if (node.kind !== 'field') continue
    for (const [index, rule] of (node.validations ?? []).entries()) {
      const path = ['nodes', node.id, 'validations', index]
      const validator = validators.get(rule.id)
      if (!validator) {
        issues.push({ code: 'validator.unknown', severity: 'error', path: [...path, 'id'] })
        continue
      }
      const params = rule.params ?? {}
      // Expression values are evaluated and checked by the runtime against their actual input.
      if (Object.values(params).some(value => typeof value === 'object' && value !== null && '$expr' in value && typeof value.$expr === 'string')) continue
      const parsed = validator.paramsSchema.safeParse(params)
      if (!parsed.success) for (const issue of parsed.error.issues) {
        issues.push({ code: 'validator.params_invalid', severity: 'error',
          path: [...path, 'params', ...issue.path.map(segment => typeof segment === 'number' ? segment : String(segment))] })
      }
    }
  }
  return issues
}

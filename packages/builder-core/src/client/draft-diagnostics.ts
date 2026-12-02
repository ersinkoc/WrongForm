import { analyzeForm } from '@wrongform/engine'
import type { EngineRegistry } from '@wrongform/engine'
import type { FormSchema } from '@wrongform/schema'

function diagnostics(schema: FormSchema, registry: EngineRegistry): readonly string[] {
  const result = analyzeForm(schema, registry)
  return (result.success ? result.data.diagnostics : result.error).filter(issue => issue.severity === 'error')
    .map(({ code, path, message }) => JSON.stringify([code, path, message]))
}

export function introducesAnalysisErrors(before: FormSchema, after: FormSchema, registry: EngineRegistry): boolean {
  const previous = new Set(diagnostics(before, registry))
  return diagnostics(after, registry).some(issue => !previous.has(issue))
}

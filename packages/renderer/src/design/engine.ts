import { analyzeForm, createFormEngine } from '@wrongform/engine'
import type { EngineRegistry, FormContext } from '@wrongform/engine'
import type { FormSchema } from '@wrongform/schema'

export function createDesignEngine(schema: FormSchema, registry: EngineRegistry, context: FormContext) {
  const analysis = analyzeForm(schema, registry)
  return analysis.success ? createFormEngine({ schema, registry, context, analysis: analysis.data }) : null
}

import { analyzeForm, createFormEngine } from '@wrongform/engine'
import type { EngineRegistry, FormContext } from '@wrongform/engine'
import type { FormSchema } from '@wrongform/schema'

export function createRendererEngine(schema: FormSchema, registry: EngineRegistry, context: FormContext,
  initialValues?: Parameters<typeof createFormEngine>[0]['initialValues']) {
  const analysis = analyzeForm(schema, registry)
  return analysis.success ? createFormEngine({ schema, registry, context, analysis: analysis.data,
    ...(initialValues !== undefined && { initialValues }) }) : null
}

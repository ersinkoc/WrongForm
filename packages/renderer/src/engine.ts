import { analyzeForm, createFormEngine } from '@wrongform/engine'
import type { EngineRegistry, FormContext } from '@wrongform/engine'
import type { FormSchema, PageId } from '@wrongform/schema'

export function createRendererEngine(schema: FormSchema, registry: EngineRegistry, context: FormContext,
  initialValues?: Parameters<typeof createFormEngine>[0]['initialValues'], initialPage?: PageId) {
  const analysis = analyzeForm(schema, registry)
  return analysis.success ? createFormEngine({ schema, registry, context, analysis: analysis.data,
    ...(initialValues !== undefined && { initialValues }), ...(initialPage && { initialPage }) }) : null
}

export function createPublishedRendererEngine(schema: FormSchema, registry: EngineRegistry, context: FormContext,
  initialValues?: Parameters<typeof createFormEngine>[0]['initialValues'], initialPage?: PageId) {
  const absent = new Set(Object.values(schema.nodes).filter(node => !registry.fields.has(node.type)).map(node => node.type))
  const fields = new Map(registry.fields)
  // The renderer still has no matching component and displays its unavailable field state.
  for (const type of absent) fields.set(type, { exprType: 'unknown' })
  return {
    engine: createRendererEngine(schema, { ...registry, fields }, context, initialValues, initialPage),
    hasUnavailableFields: absent.size > 0,
  }
}

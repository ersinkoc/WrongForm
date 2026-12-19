import { v } from '@oxog/vld'
import type { PdfLayoutDef } from '@wrongform/plugin-sdk'
import { WfError } from '../errors.js'

const layoutAssets = v.strictObject({
  publishedFileIds: v.array(v.string().min(1).max(128)).max(400),
  tenantLogo: v.boolean(),
  verification: v.boolean(),
})

export function bindPdfLayout<Definition>(definition: PdfLayoutDef<Definition>, requireActive: () => void): PdfLayoutDef {
  if (typeof definition?.name !== 'string' || !/^[a-z][a-z0-9-]{0,62}$/u.test(definition.name) ||
    typeof definition.definitionSchema?.safeParse !== 'function' ||
    (definition.validatePublication !== undefined && typeof definition.validatePublication !== 'function') ||
    (definition.prepareGeneration !== undefined && typeof definition.prepareGeneration !== 'function') ||
    typeof definition.plan !== 'function' || typeof definition.render !== 'function') {
    throw new WfError('plugin.invalid_contribution', 'Expected a named PDF layout with a definition schema, plan and renderer')
  }
  const { name, definitionSchema, validatePublication, prepareGeneration, plan, render } = definition
  function parse(value: unknown): Definition {
    requireActive()
    const result = definitionSchema.safeParse(value)
    if (!result.success) throw new WfError('validation.document_template', 'The PDF layout definition is invalid')
    return result.data
  }
  return {
    name, definitionSchema,
    ...(validatePublication && { validatePublication(value) {
      const accepted = validatePublication(parse(value))
      requireActive()
      if (typeof accepted !== 'boolean') {
        throw new WfError('plugin.invalid_contribution', 'The PDF layout returned an invalid publication result')
      }
      return accepted
    } }),
    ...(prepareGeneration && { prepareGeneration(form: Parameters<NonNullable<PdfLayoutDef['prepareGeneration']>>[0]) {
      requireActive()
      const prepared = prepareGeneration(form)
      if (typeof prepared?.schema?.safeParse !== 'function' || typeof prepared.toDefinition !== 'function') {
        throw new WfError('plugin.invalid_contribution', 'The PDF layout returned an invalid generation contribution')
      }
      return { schema: prepared.schema, toDefinition(value: unknown) {
        requireActive()
        const definition = prepared.toDefinition(value)
        requireActive()
        return definition
      } }
    } }),
    plan(value) {
      const result = layoutAssets.safeParse(plan(parse(value)))
      if (!result.success) throw new WfError('plugin.invalid_contribution', 'The PDF layout returned an invalid asset plan')
      return result.data
    },
    async render(value, source) {
      source.signal?.throwIfAborted()
      const result = await render(parse(value), source)
      requireActive()
      source.signal?.throwIfAborted()
      return result
    },
  }
}

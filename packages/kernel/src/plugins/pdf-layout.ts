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
    typeof definition.plan !== 'function' || typeof definition.render !== 'function') {
    throw new WfError('plugin.invalid_contribution', 'Expected a named PDF layout with a definition schema, plan and renderer')
  }
  const { name, definitionSchema, plan, render } = definition
  function parse(value: unknown): Definition {
    requireActive()
    const result = definitionSchema.safeParse(value)
    if (!result.success) throw new WfError('validation.document_template', 'The PDF layout definition is invalid')
    return result.data
  }
  return {
    name, definitionSchema,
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

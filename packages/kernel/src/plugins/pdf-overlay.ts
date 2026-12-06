import { v } from '@oxog/vld'
import type { PdfOverlayDef } from '@wrongform/plugin-sdk'
import { WfError } from '../errors.js'

const fileId = v.string().regex(/^fil_[0-9A-HJKMNP-TV-Z]{26}$/u)
const planSchema = v.strictObject({ baseFileId: fileId, fontFamily: v.enum(['sans', 'serif', 'mono']), verification: v.boolean() })
const dimension = v.number().finite().positive()
const inspected = v.strictObject({
  pages: v.array(v.strictObject({ index: v.number().int().min(0).max(49), widthPt: dimension, heightPt: dimension })).min(1).max(50),
  fields: v.array(v.strictObject({
    name: v.string().min(1).max(512), kind: v.enum(['text', 'checkbox', 'choice', 'unsupported']), readOnly: v.boolean(),
    options: v.array(v.string().max(512)).max(100).exactOptional(), suggestedKey: v.string().min(1).max(128).exactOptional(),
  })).max(500),
})
const pdfHeader = [0x25, 0x50, 0x44, 0x46, 0x2d]

export function bindPdfOverlay<Definition>(definition: PdfOverlayDef<Definition>, requireActive: () => void): PdfOverlayDef {
  if (typeof definition?.name !== 'string' || !/^[a-z][a-z0-9-]{0,62}$/u.test(definition.name) ||
    typeof definition.definitionSchema?.safeParse !== 'function' || typeof definition.inspect !== 'function' ||
    typeof definition.preview !== 'function' || typeof definition.plan !== 'function' ||
    (definition.validateSource !== undefined && typeof definition.validateSource !== 'function') ||
    typeof definition.render !== 'function') {
    throw new WfError('plugin.invalid_contribution', 'Expected a named PDF overlay provider with source inspection, schema, plan and renderer')
  }
  const { name, definitionSchema, inspect, preview, plan, validateSource, render } = definition
  function parse(value: unknown): Definition {
    requireActive()
    const result = definitionSchema.safeParse(value)
    if (!result.success) throw new WfError('validation.document_template', 'The PDF overlay definition is invalid')
    return result.data
  }
  function verifiedPdf(result: Uint8Array, signal: AbortSignal) {
    requireActive()
    signal.throwIfAborted()
    if (!(result instanceof Uint8Array) || result.length > 32 * 1024 ** 2 || !pdfHeader.every((byte, index) => result[index] === byte)) {
      throw new WfError('plugin.invalid_contribution', 'The PDF overlay returned invalid output')
    }
    return result
  }
  return {
    name, definitionSchema,
    async inspect(source, candidates, signal) {
      requireActive()
      signal.throwIfAborted()
      const keys = new Set(candidates.map(candidate => candidate.key))
      const value = await inspect(source, candidates, signal)
      requireActive()
      signal.throwIfAborted()
      const result = inspected.safeParse(value)
      if (!result.success || !result.data.pages.every((page, index) => page.index === index) ||
        result.data.fields.some(field => field.suggestedKey && !keys.has(field.suggestedKey))) {
        throw new WfError('plugin.invalid_contribution', 'The PDF overlay returned invalid source details')
      }
      const fields = result.data.fields.map(({ options, suggestedKey, ...field }) => ({
        ...field, ...(options && { options }), ...(suggestedKey && { suggestedKey }),
      }))
      return { pages: result.data.pages, fields }
    },
    plan(value) {
      const result = planSchema.safeParse(plan(parse(value)))
      if (!result.success) throw new WfError('plugin.invalid_contribution', 'The PDF overlay returned an invalid source plan')
      return result.data
    },
    async preview(source, page, signal) {
      requireActive()
      signal.throwIfAborted()
      if (!Number.isInteger(page) || page < 0 || page > 49) throw new WfError('validation.pdf_page', 'The PDF source page is invalid')
      return verifiedPdf(await preview(source, page, signal), signal)
    },
    ...(validateSource && {
      async validateSource(value: unknown, source: Uint8Array, signal: AbortSignal) {
        signal.throwIfAborted()
        const valid = await validateSource(parse(value), source, signal)
        requireActive()
        signal.throwIfAborted()
        if (typeof valid !== 'boolean') throw new WfError('plugin.invalid_contribution', 'The PDF overlay returned an invalid source validation')
        return valid
      },
    }),
    async render(value, source) {
      source.signal.throwIfAborted()
      return verifiedPdf(await render(parse(value), source), source.signal)
    },
  }
}

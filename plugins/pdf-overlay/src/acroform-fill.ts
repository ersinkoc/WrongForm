import { PDFCheckBox, PDFDropdown, PDFName, PDFOptionList, PDFRadioGroup, PDFTextField } from 'pdf-lib'
import type { PDFDocument, PDFField, PDFFont, PDFForm, PDFRef } from 'pdf-lib'
import type { ResolvedOverlayBinding } from './bindings.js'
import { ensureOverlayGlyphs } from './fonts.js'
import type { OverlayBinding } from './model.js'

const errors = {
  missing: 'The PDF field was not found', readOnly: 'The PDF field is read-only',
  binding: 'The binding is incompatible with the PDF field', option: 'The value is not a valid choice for the PDF field',
  length: 'The value is too long for the PDF field', xfa: 'The PDF has an unsupported XFA form',
} as const

export class OverlayFieldError extends Error {
  constructor(readonly code: keyof typeof errors, readonly field?: string) {
    super(errors[code])
    this.name = 'OverlayFieldError'
  }
}

function prepareField(field: PDFField, binding: OverlayBinding, value: ResolvedOverlayBinding | undefined, font: PDFFont) {
  const name = field.getName()
  if (field.isReadOnly()) throw new OverlayFieldError('readOnly', name)
  if (field instanceof PDFCheckBox) {
    if (binding.kind !== 'check' || (value && value.kind !== 'mark')) throw new OverlayFieldError('binding', name)
    return () => {
      if (value) field.check()
      else field.uncheck()
      field.defaultUpdateAppearances()
    }
  }
  if ((binding.kind !== 'field' && binding.kind !== 'expr') || (value && value.kind !== 'text')) throw new OverlayFieldError('binding', name)
  const text = value?.value
  if (text) ensureOverlayGlyphs(font, text)
  if (field instanceof PDFTextField) {
    const maxLength = field.getMaxLength()
    if (text && maxLength !== undefined && text.length > maxLength) throw new OverlayFieldError('length', name)
    return () => { field.setText(text); field.defaultUpdateAppearances(font) }
  }
  if (field instanceof PDFDropdown || field instanceof PDFOptionList || field instanceof PDFRadioGroup) {
    if (text && !field.getOptions().includes(text)) throw new OverlayFieldError('option', name)
    return () => {
      if (text) field.select(text)
      else field.clear()
      if (field instanceof PDFRadioGroup) field.defaultUpdateAppearances()
      else field.defaultUpdateAppearances(font)
    }
  }
  throw new OverlayFieldError('binding', name)
}

export function flattenOverlayFields(form: PDFForm) {
  const { context } = form.doc
  let blank: PDFRef | undefined
  for (const field of form.getFields()) {
    for (const widget of field.acroField.getWidgets()) {
      if (widget.getAppearances()?.normal) continue
      blank ??= context.register(context.stream(new Uint8Array(), { Type: 'XObject', Subtype: 'Form', BBox: [0, 0, 1, 1], Resources: {} }))
      widget.setNormalAppearance(blank)
    }
  }
  form.flatten({ updateFieldAppearances: false })
}

export function fillOverlayForm(document: PDFDocument, mapping: Readonly<Record<string, OverlayBinding>>,
  resolve: (binding: OverlayBinding) => ResolvedOverlayBinding | undefined, font: PDFFont) {
  const bindings = Object.entries(mapping)
  const acro = document.catalog.getAcroForm()
  if (!acro) {
    if (bindings.length) throw new OverlayFieldError('missing', bindings[0]?.[0])
    return
  }
  if (acro.dict.has(PDFName.of('XFA'))) {
    if (bindings.length) throw new OverlayFieldError('xfa')
    return
  }
  const form = document.getForm()
  const fields = new Map(form.getFields().map(field => [field.getName(), field]))
  const updates = bindings.map(([name, binding]) => {
    const field = fields.get(name)
    if (!field) throw new OverlayFieldError('missing', name)
    return prepareField(field, binding, resolve(binding), font)
  })
  for (const update of updates) update()
  flattenOverlayFields(form)
}

import { v } from '@oxog/vld'
import { WfError } from '@wrongform/kernel'
import type { PrintModel, WrongformKernel } from '@wrongform/kernel'
import { isDocumentPdf } from './pdf-bytes.js'

const millimeters = v.number().finite().nonnegative().max(500)
const presentation = v.strictObject({ options: v.strictObject({
  showEmpty: v.boolean(), paper: v.enum(['A4', 'A5', 'Letter', 'Legal']), orientation: v.enum(['portrait', 'landscape']),
  marginsMm: v.strictObject({ top: millimeters, right: millimeters, bottom: millimeters, left: millimeters }),
}) })

interface DocumentHookScope {
  readonly tenantId: string
  readonly requestId: string
}

export async function prepareDocumentModel(hooks: WrongformKernel['hooks'], model: PrintModel, template: { readonly id: string; readonly version: number; readonly kind?: 'auto' | 'designed' | 'overlay' },
  scope: DocumentHookScope) {
  const { id, number, status, createdAt } = model.submission
  const original = { options: model.options }
  const result = await hooks.run('document.beforeRender', {
    submission: { id, number, status, createdAt }, template: { ...template, kind: template.kind ?? 'auto' }, model: original,
  }, scope)
  if (result.model === original) return model
  const updated = presentation.safeParse(result.model)
  if (!updated.success) throw new WfError('hook.invalid_result', 'The document hook returned invalid print options')
  return { ...model, options: updated.data.options }
}

export async function finalizeDocumentBytes(hooks: WrongformKernel['hooks'], bytes: Uint8Array,
  document: { readonly id: string; readonly submissionId: string; readonly templateId: string; readonly templateVersion: number; readonly fileId: string },
  scope: DocumentHookScope, preserveArchive = false) {
  if (!isDocumentPdf(bytes)) throw new WfError('document.invalid_output', 'Document generation returned invalid PDF bytes')
  const result = await hooks.run('document.afterRender', { document, bytes }, scope)
  if (!isDocumentPdf(result.bytes)) throw new WfError('hook.invalid_result', 'The document hook returned invalid PDF bytes')
  if (preserveArchive && !Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).equals(result.bytes)) {
    throw new WfError('hook.invalid_result', 'The document hook modified archival PDF bytes')
  }
  return result.bytes
}

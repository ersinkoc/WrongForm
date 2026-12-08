import { localeDirection, WfError } from '@wrongform/kernel'
import type { PrintModel, WrongformKernel } from '@wrongform/kernel'
import { createQrMatrix } from '@wrongform/renderer/print'
import type { PrintSelection } from '@wrongform/renderer/print'
import type { readDocumentTemplate } from './document-template.js'
import type { loadDocumentAssets, readDocumentImages } from './print-assets.js'
import type { loadDocumentPrintSource } from './print-model.js'
import { projectDocumentPrintScope } from './print-projection.js'

type PrintSource = Pick<Awaited<ReturnType<typeof loadDocumentPrintSource>>, 'context' | 'functions' | 'fieldDefinitions' | 'assertScriptAvailable'>
type DesignedTemplate = Extract<Awaited<ReturnType<typeof readDocumentTemplate>>, { kind: 'designed' }>
type Asset = Awaited<ReturnType<typeof readDocumentImages>>[number]
type RenderSource = Parameters<DesignedTemplate['layout']['render']>[1]
type Registries = WrongformKernel['registries']

interface LocalAssets {
  readonly loaded: Awaited<ReturnType<typeof loadDocumentAssets>>
  readonly published: readonly Asset[]
  readonly submission: readonly Asset[]
  readonly logo?: Asset
}

export async function buildDesignedPrintInput(template: Pick<DesignedTemplate, 'layout' | 'definition'>, model: PrintModel, source: PrintSource, selection: PrintSelection,
  registries: Registries, enabled: readonly string[], local: LocalAssets, signal: AbortSignal, verificationUrl?: string) {
  const projection = projectDocumentPrintScope(model, source.fieldDefinitions, selection)
  const { paths, assets } = local.loaded
  const allowedElements = new Map(registries.pdfElements.list({ pluginIds: enabled }).map(entry => [entry.fullName, entry]))

  function printImage(record: Asset | undefined): RenderSource['tenantLogo'] {
    if (!record) return
    const path = paths.get(record.fileId)
    if (!path) return
    const bytes = assets[path]
    if (!bytes) return
    const inline = bytes.length <= 149_000 ? `data:${record.mime};base64,${Buffer.from(bytes).toString('base64')}` : undefined
    return { path, alt: record.name, ...(inline && { inline }) }
  }

  const published = new Map(local.published.map(record => [record.fileId, record]))
  const attachments = new Map(local.submission.map(record => [record.fileId, record]))
  const logo = printImage(local.logo)
  const input = await template.layout.render(template.definition, {
    values: projection.values, context: source.context, functions: source.functions,
    tenant: model.tenant, form: model.form, submission: model.submission, options: model.options,
    defaultLocale: model.schema.settings.defaultLocale, direction: localeDirection(model.form.locale),
    assets, signal, ...(logo && { tenantLogo: logo }), ...(verificationUrl && { verificationUrl }),
    encodeQr: createQrMatrix,
    readField: projection.readField,
    readPublishedImage: id => printImage(published.get(id)),
    readFieldImage(key, scope, use) {
      const field = projection.readField(key, scope)
      if (!field || (use === 'signature' && field.type !== 'core-fields/signature')) return
      for (const ref of field.files) {
        const image = printImage(attachments.get(ref.fileId))
        if (image) return image
      }
    },
    renderElement(name, props, { values, context }) {
      signal.throwIfAborted()
      const element = allowedElements.get(name)
      if (!element) throw new WfError('validation.document_template', 'The selected PDF element is unavailable')
      return element.render(props, { values, context, tenant: model.tenant, form: model.form, submission: model.submission, options: model.options })
    },
  })
  source.assertScriptAvailable?.()
  return input
}

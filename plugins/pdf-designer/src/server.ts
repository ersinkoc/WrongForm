import { defineServer } from '@wrongform/plugin-sdk'
import type { PdfLayoutAssets, PdfLayoutRenderSource } from '@wrongform/plugin-sdk'
import { createDesignedTemplateEvaluator } from './evaluate.js'
import { renderDesignedBody } from './html.js'
import { designedTemplateSchema } from './model.js'
import { prepareGeneratedTemplate } from './generate.js'
import { validateDesignedTemplatePublication } from './publication.js'
import type { DesignedBlock, DesignedTemplate } from './model.js'

function prepareAssets(template: DesignedTemplate): PdfLayoutAssets {
  const files = new Set<string>()
  let tenantLogo = false
  let verification = false

  function visit(blocks: readonly DesignedBlock[]) {
    for (const block of blocks) {
      switch (block.type) {
        case 'image':
          if ('fileId' in block.source) files.add(block.source.fileId)
          if ('tenantLogo' in block.source) tenantLogo = true
          break
        case 'qr':
          if (block.content === 'verify') verification = true
          break
        case 'columns':
          block.columns.forEach(visit)
          break
        case 'conditional':
        case 'repeat':
          visit(block.children)
          break
      }
    }
  }

  visit(template.body)
  visit(template.header)
  visit(template.footer)
  if (template.firstPageHeader) visit(template.firstPageHeader)
  return { publishedFileIds: [...files], tenantLogo, verification }
}

async function prepareDesign(template: DesignedTemplate, source: PdfLayoutRenderSource) {
  const { locale } = source.form
  const evaluator = createDesignedTemplateEvaluator({ values: source.values, context: source.context, locale, functions: source.functions })
  const input = await renderDesignedBody(template, {
    evaluator, locale, defaultLocale: source.defaultLocale, direction: source.direction,
    readField: (key, scope) => source.readField(key, scope),
    renderElement: (name, props, scope) => {
      source.signal?.throwIfAborted()
      return source.renderElement(name, props, scope)
    },
    media: {
      assets: source.assets,
      ...(source.verificationUrl && { verificationUrl: source.verificationUrl }),
      encodeQr: text => source.encodeQr(text),
      readImage: (reference, scope) => {
        if ('fileId' in reference) return source.readPublishedImage(reference.fileId)
        if ('fieldKey' in reference) return source.readFieldImage(reference.fieldKey, scope, 'image')
        return source.tenantLogo
      },
      readSignature: (key, scope) => source.readFieldImage(key, scope, 'signature'),
    },
  })
  return { ...input, metadataAt: source.submission.createdAt }
}

export default defineServer(ctx => {
  ctx.pdfLayouts.register({
    name: 'designed', definitionSchema: designedTemplateSchema, validatePublication: validateDesignedTemplatePublication,
    prepareGeneration: prepareGeneratedTemplate, plan: prepareAssets, render: prepareDesign,
  })
})

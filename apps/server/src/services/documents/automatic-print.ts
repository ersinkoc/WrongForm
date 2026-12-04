import type { PrintModel } from '@wrongform/kernel'
import { AutomaticPrint } from '@wrongform/renderer/print'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'

export function buildAutomaticPrintInput(model: PrintModel) {
  const { paper, orientation, marginsMm } = model.options
  return {
    html: '<!doctype html>' + renderToStaticMarkup(createElement(AutomaticPrint, { model })),
    assets: {}, paper, orientation, marginsMm, metadataAt: model.submission.createdAt,
  }
}

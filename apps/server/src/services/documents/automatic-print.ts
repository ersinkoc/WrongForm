import { v } from '@oxog/vld'
import type { FieldNode } from '@wrongform/builder-core'
import type { PrintModel } from '@wrongform/kernel'
import { AutomaticPrint } from '@wrongform/renderer/print'
import type { PrintSelection } from '@wrongform/renderer/print'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import type { enabledFields } from '../builder-catalog/contributions.js'

const cellFormatter = v.object({
  cells: v.custom<(value: unknown, props: unknown, locale: string) => unknown>(value => typeof value === 'function'),
})
const scalarCells = v.array(v.union([v.string(), v.number(), v.boolean(), v.null()]))

export function buildAutomaticPrintInput(model: PrintModel, fieldDefinitions: Readonly<ReturnType<typeof enabledFields>> = [],
  attachmentPreviews?: { readonly selection: PrintSelection; readonly paths: ReadonlyMap<string, string>;
    readonly assets: Readonly<Record<string, Uint8Array>> }) {
  const { paper, orientation, marginsMm } = model.options
  const fields = new Map(fieldDefinitions.map(definition => [definition.entry.fullName, definition]))
  function readFieldCells(node: FieldNode, value: unknown) {
    const definition = fields.get(node.type)
    if (definition?.kind !== 'field' || definition.version !== node.typeVersion || !('export' in definition.entry)) return
    const formatter = cellFormatter.safeParse(definition.entry.export).data
    if (!formatter) return
    const props = definition.propsSchema.safeParse(node.props)
    if (props.success) return scalarCells.parse(formatter.cells(value, props.data, model.form.locale))
  }
  return {
    html: '<!doctype html>' + renderToStaticMarkup(createElement(AutomaticPrint, { model, readFieldCells,
      ...(attachmentPreviews && { selection: attachmentPreviews.selection, assetPaths: attachmentPreviews.paths }) })),
    assets: attachmentPreviews?.assets ?? {}, paper, orientation, marginsMm, metadataAt: model.submission.createdAt,
  }
}

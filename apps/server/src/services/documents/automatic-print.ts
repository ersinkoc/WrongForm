import { v } from '@oxog/vld'
import type { FieldNode, NodeId, Option } from '@wrongform/builder-core'
import { displayPrintBlockSchema, fieldPrintValueSchema, WfError } from '@wrongform/kernel'
import type { PrintModel } from '@wrongform/kernel'
import { AutomaticPrint, PrintPageBand, selectPrintContent } from '@wrongform/renderer/print'
import type { PrintSelection } from '@wrongform/renderer/print'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import type { enabledFields } from '../builder-catalog/contributions.js'

const cellFormatter = v.object({
  cells: v.custom<(value: unknown, props: unknown, locale: string) => unknown>(value => typeof value === 'function'),
})
const scalarCells = v.array(v.union([v.string(), v.number(), v.boolean(), v.null()]))
const designOnly = v.custom<(props: unknown) => boolean>(value => typeof value === 'function')
const fieldFormatter = v.custom<(value: unknown, props: unknown, context: {
  locale: string; defaultLocale: string; showEmpty: boolean; showAllOptions: boolean; options?: readonly Option[]
  expressionProps?: Readonly<Record<string, unknown>>; fieldData?: PrintModel['fieldData']
}) => unknown>(
  value => typeof value === 'function',
)
const fieldPrint = fieldPrintValueSchema.nullable().optional()
const displayFormatter = v.custom<(props: unknown, locale: string, defaultLocale: string) => unknown>(value => typeof value === 'function')
const displayBlock = displayPrintBlockSchema.optional()
type DisplayBlock = v.infer<typeof displayPrintBlockSchema>
type FieldDefinitions = Readonly<ReturnType<typeof enabledFields>>

export function selectDocumentPrintContent(model: PrintModel, fieldDefinitions: FieldDefinitions) {
  const fields = new Map(fieldDefinitions.map(definition => [definition.entry.fullName, definition]))
  const selection = selectPrintContent(model, node => {
    const definition = fields.get(node.type)
    if (definition?.kind !== 'field' || definition.version !== node.typeVersion || !('designOnly' in definition.entry)) return false
    const hidden = designOnly.safeParse(definition.entry.designOnly).data
    if (!hidden) return false
    const props = definition.propsSchema.safeParse(node.props)
    return !props.success || hidden(props.data)
  })
  if (selection.failedConditions.length) {
    throw new WfError('validation.print_condition', 'A print condition could not be evaluated')
  }
  return selection
}

export function resolveDocumentDisplayBlocks(model: PrintModel, selection: PrintSelection, fieldDefinitions: FieldDefinitions) {
  const fields = new Map(fieldDefinitions.map(definition => [definition.entry.fullName, definition]))
  const blocks = new Map<NodeId, DisplayBlock>()
  for (const [id, node] of selection.displays) {
    const definition = fields.get(node.type)
    if (definition?.kind !== 'display' || definition.version !== node.typeVersion || !('displayPrint' in definition.entry)) continue
    const formatter = displayFormatter.safeParse(definition.entry.displayPrint).data
    if (!formatter) continue
    const props = definition.propsSchema.safeParse(node.props)
    if (!props.success) continue
    const block = displayBlock.parse(formatter(props.data, model.form.locale, model.schema.settings.defaultLocale))
    if (block) blocks.set(id, block)
  }
  return blocks
}

export function createDocumentPrintFormatters(model: PrintModel, fieldDefinitions: FieldDefinitions) {
  const fields = new Map(fieldDefinitions.map(definition => [definition.entry.fullName, definition]))
  function readFieldCells(node: FieldNode, value: unknown) {
    const definition = fields.get(node.type)
    if (definition?.kind !== 'field' || definition.version !== node.typeVersion || !('export' in definition.entry)) return
    const formatter = cellFormatter.safeParse(definition.entry.export).data
    if (!formatter) return
    const props = definition.propsSchema.safeParse(node.props)
    if (props.success) return scalarCells.parse(formatter.cells(value, props.data, model.form.locale))
  }
  function readFieldPrint(node: FieldNode, value: unknown, { options, expressionProps }: {
    readonly options?: readonly Option[] | undefined; readonly expressionProps?: Readonly<Record<string, unknown>> | undefined
  }) {
    const definition = fields.get(node.type)
    if (definition?.kind !== 'field' || definition.version !== node.typeVersion || !('fieldPrint' in definition.entry)) return
    const formatter = fieldFormatter.safeParse(definition.entry.fieldPrint).data
    if (!formatter) return
    const props = definition.propsSchema.safeParse(node.props)
    if (props.success) return fieldPrint.parse(formatter(value ?? undefined, props.data, {
      locale: model.form.locale, defaultLocale: model.schema.settings.defaultLocale, showEmpty: model.options.showEmpty,
      showAllOptions: model.schema.print.showAllOptions ?? false, ...(options && { options }), ...(expressionProps && { expressionProps }),
      ...(model.fieldData && { fieldData: model.fieldData }),
    }))
  }
  return { readFieldCells, readFieldPrint }
}

export function buildAutomaticPrintInput(model: PrintModel, fieldDefinitions: FieldDefinitions = [],
  previews?: { readonly selection: PrintSelection; readonly paths: ReadonlyMap<string, string>;
    readonly assets: Readonly<Record<string, Uint8Array>>; readonly publishedPaths?: ReadonlyMap<string, string>;
    readonly displayBlocks?: ReadonlyMap<NodeId, DisplayBlock> }, verificationUrl?: string) {
  const { paper, orientation, marginsMm } = model.options
  const { readFieldCells, readFieldPrint } = createDocumentPrintFormatters(model, fieldDefinitions)
  const selection = previews?.selection ?? selectDocumentPrintContent(model, fieldDefinitions)
  const blocks = previews?.displayBlocks ?? resolveDocumentDisplayBlocks(model, selection, fieldDefinitions)
  const headerHtml = renderToStaticMarkup(createElement(PrintPageBand, { model, kind: 'header' })) || undefined
  const headerHeight = model.schema.print.header === undefined && model.tenant.logoUrl ? 15 : 10
  const showQr = model.schema.print.showQr && verificationUrl
  const footerHtml = renderToStaticMarkup(createElement(PrintPageBand, { model, kind: 'footer', ...(showQr && { verificationUrl: showQr }) })) || undefined
  return {
    html: '<!doctype html>' + renderToStaticMarkup(createElement(AutomaticPrint, { model, selection, readFieldCells, readFieldPrint,
      readDisplayBlock: node => blocks.get(node.id), ...(previews && { assetPaths: previews.paths }),
      ...(previews?.publishedPaths && { publishedPaths: previews.publishedPaths }) })),
    assets: previews?.assets ?? {}, paper, orientation,
    marginsMm: {
      ...marginsMm, top: headerHtml ? Math.max(marginsMm.top, headerHeight) : marginsMm.top,
      bottom: Math.max(marginsMm.bottom, showQr ? 32 : footerHtml ? 10 : 0),
    },
    ...(headerHtml && { headerHtml }), ...(footerHtml && { footerHtml }), metadataAt: model.submission.createdAt,
  }
}

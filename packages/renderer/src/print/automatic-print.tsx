import type { PrintModel } from '@wrongform/plugin-sdk/client'
import { fileRefSchema, localeDirection, resolveText } from '@wrongform/schema'
import type { DisplayNode, DisplayPrintBlock, FieldNode, FieldPrintValue, FileRef, Node, NodeId, Option, Text } from '@wrongform/schema'
import type { CSSProperties, ReactNode } from 'react'
import { PrintDisplayBlock } from './display-block.js'
import { selectPrintContent } from './print-selection.js'
import type { PrintNode, PrintSelection } from './print-selection.js'

const printStyle = `
  * { box-sizing: border-box }
  body { margin: 0; color: #17243b; font: 10pt/1.5 "Noto Sans", sans-serif }
  main { inline-size: 100% }
  header { border-block-end: 1mm solid #28466e; padding-block-end: 5mm; margin-block-end: 6mm }
  header p { margin: 0; color: #38536c }
  h1 { margin: 1mm 0 2mm; font: 700 24pt/1.2 "Noto Serif", serif; overflow-wrap: anywhere }
  h2 { margin: 0 0 3mm; font-size: 15pt; break-after: avoid }
  h3 { margin: 0 0 2mm; font-size: 11pt; break-after: avoid }
  .page { margin-block-end: 6mm }
  .grid { display: grid; grid-template-columns: repeat(12,minmax(0,1fr)); gap: 2mm }
  .group { border: .22mm solid #c6d1de; border-radius: 2mm; padding: 3mm; margin: 0; min-inline-size: 0; overflow-wrap: anywhere }
  .group dl, .group dd { margin: 0 }
  dt { font-weight: 700; color: #38536c }
  dd { white-space: pre-wrap }
  .repeat { margin-block-start: 2mm; padding-block-start: 2mm; border-block-start: .22mm solid #d6dee7 }
  :is(.repeat-table,.print-answer-table) { inline-size: 100%; table-layout: fixed; border-collapse: collapse }
  :is(.repeat-table,.print-answer-table) > thead { display: table-header-group }
  :is(.repeat-table,.print-answer-table) > :is(thead,tbody) > tr > :is(th,td) {
    border: .22mm solid #d6dee7; padding: 1.5mm; vertical-align: top; overflow-wrap: anywhere
  }
  :is(.repeat-table,.print-answer-table) > thead > tr > th { color: #38536c; background: #edf2f7; text-align: start }
  :is(.repeat-table,.print-answer-table) > tbody > tr > td { white-space: pre-wrap }
  .print-answer-table { margin-block-start: 1mm }
  .print-answer-table thead th:first-child { inline-size: 38% }
  .print-answer-table[data-columns] thead th:first-child { inline-size: 28% }
  .print-answer-table tbody tr { break-inside: avoid }
  .print-answer-table tbody th { font-weight: 600; text-align: start }
  .print-checklist { margin: 0; padding: 0; list-style: none }
  .print-checklist li { display: flex; gap: 1.5mm; align-items: baseline; break-inside: avoid }
  .print-checkmark { position: relative; flex: 0 0 3mm; block-size: 3mm; border: .22mm solid currentColor; border-radius: .4mm }
  .print-checkmark[data-checked="true"]::after {
    position: absolute; content: ''; inset-block-start: .2mm; inset-inline-start: .9mm;
    inline-size: .9mm; block-size: 1.7mm; border: solid currentColor; border-width: 0 .4mm .4mm 0; transform: rotate(45deg)
  }
  .attachments { margin: 0; padding: 0; list-style: none }
  .attachments li { break-inside: avoid; margin-block: 0 2mm }
  .attachments img { display: block; max-inline-size: min(100%, 55mm); max-block-size: 38mm; object-fit: contain; margin-block-end: 1mm }
  .attachment-size { color: #38536c; font-size: 8pt }
  .print-display { min-inline-size: 0; overflow-wrap: anywhere }
  .print-display :is(h1,h2,h3,h4) { margin: 0; font-family: "Noto Sans", sans-serif; font-weight: 700; break-after: avoid }
  .print-display h1 { font-size: 19pt }
  .print-display h2 { font-size: 15pt }
  .print-display h3 { font-size: 12pt }
  .print-display h4 { font-size: 10pt }
  .print-display p { margin: 0; white-space: pre-wrap }
  .print-display aside { background: #edf2f7; border-inline-start: .8mm solid #456581; border-radius: 1mm; padding: 2mm 3mm; white-space: pre-wrap }
  .print-display [data-tone="warning"] { background: #fbf3e4; border-inline-start-color: #926b31 }
  .print-display [data-tone="success"] { background: #e8f4ec; border-inline-start-color: #3e7655 }
  .print-display hr { margin: 1mm 0; border: 0; border-block-start: .22mm solid #c6d1de }
  .print-display figure { margin: 0; display: flex; break-inside: avoid }
  .print-display figure[data-align="center"] { justify-content: center }
  .print-display figure[data-align="end"] { justify-content: flex-end }
  .print-display figure img { max-inline-size: 100%; max-block-size: 70mm; object-fit: contain }
`

type PrintLabel = (input?: Text) => string

interface AutomaticPrintProps {
  readonly model: PrintModel
  readonly selection?: PrintSelection
  readonly assetPaths?: ReadonlyMap<string, string>
  readonly publishedPaths?: ReadonlyMap<string, string>
  readonly readFieldCells?: (node: FieldNode, value: unknown) => readonly (string | number | boolean | null)[] | undefined
  readonly readFieldPrint?: (node: FieldNode, value: unknown,
    state: { readonly options?: readonly Option[] | undefined; readonly expressionProps?: Readonly<Record<string, unknown>> | undefined }) => FieldPrintValue | null | undefined
  readonly readDisplayBlock?: (node: DisplayNode) => DisplayPrintBlock | undefined
}

interface PrintContext extends AutomaticPrintProps {
  readonly label: PrintLabel
}

interface PrintItem {
  readonly id: NodeId
  readonly name: string
  readonly style: CSSProperties
  readonly kind: 'display' | 'field' | 'group'
  readonly content: ReactNode
}

function valueText(value: unknown, label: (input?: Text) => string): string {
  if (value === null || value === undefined) return ''
  if (typeof value === 'string' || typeof value === 'number') return String(value)
  if (typeof value === 'boolean') return value ? label({ en: 'Yes', tr: 'Evet' }) : label({ en: 'No', tr: 'Hayır' })
  if (Array.isArray(value)) return value.map(item => valueText(item, label)).join('\n')
  const file = fileRefSchema.safeParse(value)
  return file.success ? file.data.name : JSON.stringify(value) ?? ''
}

export function formatPrintFieldText(
  { node, value, options }: Extract<PrintNode, { kind: 'field' }>,
  label: PrintLabel,
  readFieldCells?: AutomaticPrintProps['readFieldCells'],
): string {
  const cells = value == null || options?.length ? undefined : readFieldCells?.(node, value)
  const choice = (item: unknown) => label(options?.find(option => option.value === item)?.label) || valueText(item, label)
  return cells?.map(cell => valueText(cell, label)).filter(Boolean).join('\n')
    ?? (Array.isArray(value) ? value.map(choice).join('\n') : choice(value))
}

function groupStyle({ layout, print }: Node): CSSProperties {
  return {
    gridColumn: `${layout.start ?? (layout.newRow ? 1 : 'auto')} / span ${layout.span}`,
    ...(print?.keepTogether && { breakInside: 'avoid' }), ...(print?.pageBreakBefore && { breakBefore: 'page' }),
  }
}

function renderGroups(items: readonly PrintItem[]) {
  return items.map(({ id, name, style, kind, content }) => {
    if (kind === 'display') return <div style={style} key={id}>{content}</div>
    if (kind === 'field') return <div className="group" style={style} key={id}><dl><dt>{name}</dt><dd>{content}</dd></dl></div>
    return <section className="group" style={style} key={id}>{name && <h3>{name}</h3>}{content}</section>
  })
}

function repeatContent(context: PrintContext, repeat: Extract<PrintNode, { kind: 'repeat' }>) {
  const { node } = repeat
  const rows = repeat.rows.flatMap(({ index, children }) => {
    const items = printItems(context, children)
    return items.length ? [{ index, items }] : []
  })
  if (!rows.length) return null
  if (node.props.display !== 'table') return rows.map(({ index, items }) => <section key={index} className="repeat">
    <h3>{index + 1}</h3><div className="grid">{renderGroups(items)}</div>
  </section>)

  const headers = new Map(rows.flatMap(({ items }) => items.map(({ id, name }) => [id, name] as const)))
  const columns = node.children.filter(id => headers.has(id))
  return <table className="repeat-table">
    <thead><tr>{columns.map(id => <th scope="col" key={id}>{headers.get(id)}</th>)}</tr></thead>
    <tbody>{rows.map(({ index, items }) => {
      const cells = new Map(items.map(({ id, content }) => [id, content]))
      return <tr key={index}>{columns.map(id => <td key={id}>{cells.get(id)}</td>)}</tr>
    })}</tbody>
  </table>
}

function AttachmentList({ files, locale, paths }: { readonly files: readonly FileRef[]; readonly locale: string;
  readonly paths: ReadonlyMap<string, string> | undefined }) {
  let language = 'en'
  try { language = Intl.NumberFormat.supportedLocalesOf(locale)[0] ?? language } catch { /* Custom language tags use English units. */ }
  return <ul className="attachments">{files.map(file => {
    const src = paths?.get(file.fileId)
    const divisor = file.size < 1000 ? 1 : file.size < 1_000_000 ? 1000 : 1_000_000
    const unit = divisor === 1 ? 'byte' : divisor === 1000 ? 'kilobyte' : 'megabyte'
    const size = new Intl.NumberFormat(language, { style: 'unit', unit, unitDisplay: divisor === 1 ? 'long' : 'short', maximumFractionDigits: 1 })
    return <li key={file.fileId}>{src && <img src={src} alt="" />}
      <span>{file.name}</span> <span className="attachment-size">{size.format(file.size / divisor)}</span>
    </li>
  })}</ul>
}

function printItems(context: PrintContext, nodes: readonly PrintNode[]): PrintItem[] {
  const { model, label, readFieldCells } = context
  return nodes.flatMap<PrintItem>(entry => {
    const { node } = entry
    const { id } = node
    const name = label(node.print?.label) || label(node.label)
    const style = groupStyle(node)
    if (entry.kind === 'display') {
      const block = context.readDisplayBlock?.(entry.node)
      if (!block) return []
      const source = block.kind === 'image' ? context.publishedPaths?.get(block.fileId) : undefined
      if (block.kind === 'image' && !source && !block.alt.trim()) return []
      return [{ id, name, style, kind: 'display', content: <div className="print-display"><PrintDisplayBlock block={block} source={source} /></div> }]
    }
    if (entry.kind === 'section') {
      const children = printItems(context, entry.children)
      return children.length ? [{ id, name, style, kind: 'group', content: <div className="grid">{renderGroups(children)}</div> }] : []
    }
    if (entry.kind === 'repeat') {
      const content = repeatContent(context, entry)
      return content ? [{ id, name, style, kind: 'group', content }] : []
    }
    const { value, options, files } = entry
    const field = { id, name: name || entry.node.key, style, kind: 'field' as const }
    if (files.length) return [{ ...field, content: <AttachmentList files={files} locale={model.form.locale}
      paths={entry.node.logic?.value === undefined ? context.assetPaths : undefined} /> }]
    const formatted = context.readFieldPrint?.(entry.node, value, { options, expressionProps: entry.expressionProps })
    if (formatted === null) return []
    if (typeof formatted === 'object' && 'items' in formatted) return [{ ...field, content: <ul className="print-checklist">
      {formatted.items.map(({ label: text, checked }, index) => <li key={index}>
        <span className="print-checkmark" role="img" data-checked={checked} aria-label={checked
          ? label({ en: 'Selected', tr: 'Seçildi' }) || 'Selected'
          : label({ en: 'Unselected', tr: 'Seçilmedi' }) || 'Unselected'} />
        <span>{text}</span>
      </li>)}
    </ul> }]
    if (typeof formatted === 'object') return [{ ...field, content: <table className="print-answer-table" aria-label={field.name} data-columns={formatted.columns?.length}>
      <thead><tr><th scope="col">{label({ en: 'Row', tr: 'Satır' }) || 'Row'}</th>
        {(formatted.columns ?? [label({ en: 'Selection', tr: 'Seçim' }) || 'Selection']).map((column, index) => <th scope="col" key={index}>{column}</th>)}</tr></thead>
      <tbody>{formatted.rows.map((row, index) => <tr key={index}><th scope="row">{row.label}</th>
        {(formatted.columns ? row.values : [row.values.join('\n')]).map((cell, column) => <td key={column}>{cell || '—'}</td>)}</tr>)}</tbody>
    </table> }]
    const text = formatted ?? formatPrintFieldText(entry, label, readFieldCells)
    return text || model.options.showEmpty ? [{ ...field, content: text }] : []
  })
}

export function AutomaticPrint(props: AutomaticPrintProps) {
  const { model } = props
  const { locale, title } = model.form
  const { defaultLocale } = model.schema.settings
  const label = (text?: Text) => text ? resolveText(text, locale, defaultLocale) : ''
  const context = { ...props, label }
  const responseLabel = resolveText({ tr: 'Yanıt', en: 'Response' }, locale, 'en')
  const pages = (props.selection ?? selectPrintContent(model)).pages.flatMap(({ id, title: pageTitle, nodes }) => {
    const content = printItems(context, nodes)
    return content.length ? [<section className="page" key={id}>
      {pageTitle && <h2>{label(pageTitle)}</h2>}<div className="grid">{renderGroups(content)}</div>
    </section>] : []
  })
  return <html lang={locale} dir={localeDirection(locale)}>
    <head><meta charSet="utf-8" /><title>{title}</title><style>{printStyle}</style></head>
    <body><main>
      <header><p>{model.tenant.name}</p><h1>{title}</h1>
        <p>{responseLabel} {model.submission.number} · {model.submission.statusLabel}</p>
      </header>
      {pages}
    </main></body>
  </html>
}

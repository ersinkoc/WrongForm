import type { PrintModel } from '@wrongform/plugin-sdk/client'
import { fileRefSchema, localeDirection, resolveText } from '@wrongform/schema'
import type { FieldNode, FileRef, Node, NodeId, Text } from '@wrongform/schema'
import type { CSSProperties, ReactNode } from 'react'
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
  .repeat-table { inline-size: 100%; table-layout: fixed; border-collapse: collapse }
  .repeat-table > thead { display: table-header-group }
  .repeat-table > thead > tr > th, .repeat-table > tbody > tr > td {
    border: .22mm solid #d6dee7; padding: 1.5mm; vertical-align: top; overflow-wrap: anywhere
  }
  .repeat-table > thead > tr > th { color: #38536c; background: #edf2f7; text-align: start }
  .repeat-table > tbody > tr > td { white-space: pre-wrap }
  .attachments { margin: 0; padding: 0; list-style: none }
  .attachments li { break-inside: avoid; margin-block: 0 2mm }
  .attachments img { display: block; max-inline-size: min(100%, 55mm); max-block-size: 38mm; object-fit: contain; margin-block-end: 1mm }
  .attachment-size { color: #38536c; font-size: 8pt }
`

type PrintLabel = (input?: Text) => string

interface AutomaticPrintProps {
  readonly model: PrintModel
  readonly selection?: PrintSelection
  readonly assetPaths?: ReadonlyMap<string, string>
  readonly readFieldCells?: (node: FieldNode, value: unknown) => readonly (string | number | boolean | null)[] | undefined
}

interface PrintContext extends AutomaticPrintProps {
  readonly label: PrintLabel
}

interface PrintItem {
  readonly id: NodeId
  readonly name: string
  readonly style: CSSProperties
  readonly field: boolean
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

function groupStyle({ layout, print }: Node): CSSProperties {
  return {
    gridColumn: `${layout.start ?? (layout.newRow ? 1 : 'auto')} / span ${layout.span}`,
    ...(print?.keepTogether && { breakInside: 'avoid' }), ...(print?.pageBreakBefore && { breakBefore: 'page' }),
  }
}

function renderGroups(items: readonly PrintItem[]) {
  return items.map(({ id, name, style, field, content }) => field
    ? <div className="group" style={style} key={id}><dl><dt>{name}</dt><dd>{content}</dd></dl></div>
    : <section className="group" style={style} key={id}>{name && <h3>{name}</h3>}{content}</section>)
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
    if (entry.kind === 'section') {
      const children = printItems(context, entry.children)
      return children.length ? [{ id, name, style, field: false, content: <div className="grid">{renderGroups(children)}</div> }] : []
    }
    if (entry.kind === 'repeat') {
      const content = repeatContent(context, entry)
      return content ? [{ id, name, style, field: false, content }] : []
    }
    const { value, options, files } = entry
    const field = { id, name: name || entry.node.key, style, field: true }
    if (files.length) return [{ ...field, content: <AttachmentList files={files} locale={model.form.locale}
      paths={entry.node.logic?.value === undefined ? context.assetPaths : undefined} /> }]
    const cells = value == null || options?.length ? undefined : readFieldCells?.(entry.node, value)
    const choice = (item: unknown) => label(options?.find(option => option.value === item)?.label) || valueText(item, label)
    const text = cells?.map(cell => valueText(cell, label)).filter(Boolean).join('\n')
      ?? (Array.isArray(value) ? value.map(choice).join('\n') : choice(value))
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

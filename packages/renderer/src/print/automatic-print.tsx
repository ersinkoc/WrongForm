import type { PrintModel } from '@wrongform/plugin-sdk/client'
import { fileRefSchema, localeDirection, resolveText } from '@wrongform/schema'
import type { Node, NodeId, Text } from '@wrongform/schema'
import type { CSSProperties, ReactNode } from 'react'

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
`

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

function fields(model: PrintModel, label: (input?: Text) => string, ids: readonly NodeId[], values: Readonly<Record<string, unknown>>, path: readonly (string | number)[]): ReactNode[] {
  const suffix = path.length ? `@${path.join('.')}` : ''
  return ids.flatMap(id => {
    const node = model.schema.nodes[id]
    const state = model.state.nodes.get(id + suffix)
    if (!node || !state?.visible || !state.enabled || node.print?.hidden || node.kind === 'display') return []
    const name = label(node.print?.label ?? node.label)
    const style = groupStyle(node)
    if (node.kind === 'section') {
      const children = fields(model, label, node.children, values, path)
      return children.length ? [<section className="group" style={style} key={id}>
        {name && <h3>{name}</h3>}<div className="grid">{children}</div>
      </section>] : []
    }
    const value = node.kind === 'field' && node.logic?.value !== undefined
      ? state.value : Object.hasOwn(values, node.key) ? values[node.key] : undefined
    if (node.kind === 'repeat') {
      const rows = Array.isArray(value) ? value.flatMap((row: unknown, index) => {
        if (!row || typeof row !== 'object' || Array.isArray(row)) return []
        const children = fields(model, label, node.children, Object.fromEntries(Object.entries(row)), [...path, node.key, index])
        return children.length ? [<section key={index} className="repeat">
          <h3>{index + 1}</h3><div className="grid">{children}</div>
        </section>] : []
      }) : []
      return rows.length ? [<section className="group" style={style} key={id}>{name && <h3>{name}</h3>}{rows}</section>] : []
    }
    if (node.sensitive) return []
    const choice = (item: unknown) => label(state.options?.find(option => option.value === item)?.label) || valueText(item, label)
    const text = Array.isArray(value) ? value.map(choice).join('\n') : choice(value)
    return text || model.options.showEmpty ? [<div className="group" style={style} key={id}>
      <dl><dt>{name || node.key}</dt><dd>{text}</dd></dl>
    </div>] : []
  })
}

export function AutomaticPrint({ model }: { readonly model: PrintModel }) {
  const { locale, title } = model.form
  const { defaultLocale, mode } = model.schema.settings
  const label = (text?: Text) => text ? resolveText(text, locale, defaultLocale) : ''
  const responseLabel = resolveText({ tr: 'Yanıt', en: 'Response' }, locale, 'en')
  const pages = model.schema.pages.flatMap(({ id, title: pageTitle, children }) => {
    const state = model.state.pages.get(id)
    if (!state?.visible || (mode === 'wizard' && !state.visited)) return []
    const content = fields(model, label, children, model.values, [])
    return content.length ? [<section className="page" key={id}>
      {pageTitle && <h2>{label(pageTitle)}</h2>}<div className="grid">{content}</div>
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

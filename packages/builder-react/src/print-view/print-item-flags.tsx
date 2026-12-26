import { paletteLabel } from '@wrongform/builder-core'
import type { FormSchema, Node, NodeId } from '@wrongform/builder-core'
import type { FormViewProps } from '@wrongform/renderer'
import { Badge, Button } from '@wrongform/ui'

const printFlags = [['hidden', 'builder.hideInPrint'], ['pageBreakBefore', 'builder.printBreakBefore'],
  ['keepTogether', 'builder.printKeepTogether'], ['label', 'builder.printLabel']] as const

function printItems(schema: FormSchema, children: readonly NodeId[]): Node[] {
  return children.flatMap(id => {
    const node = schema.nodes[id]
    if (!node) return []
    const selected = printFlags.some(([key]) => node.print?.[key]) ? [node] : []
    return 'children' in node ? [...selected, ...printItems(schema, node.children)] : selected
  })
}

export function PrintItemFlags({ schema, language, locate, t }: {
  readonly schema: FormSchema
  readonly language: string
  readonly locate?: (id: NodeId) => void
  readonly t: FormViewProps['t']
}) {
  const items = schema.pages.flatMap(page => printItems(schema, page.children))
  if (!items.length) return null
  return <section className="grid gap-3 border-t border-(--wf-color-control-border)/25 pt-4" aria-label={t('builder.printItemFlags')}>
    <h3 className="m-0 text-sm font-semibold">{t('builder.printItemFlags')}</h3>
    <ul className="m-0 grid list-none gap-2 p-0">
      {items.map(node => {
        const label = node.label && paletteLabel(node.label, language) || ('key' in node ? node.key : t('form.group'))
        return <li key={node.id} className="grid gap-1 rounded-lg bg-(--wf-color-background) p-2">
          {locate ? <Button variant="ghost" className="justify-self-start" onClick={() => locate(node.id)}>{label}</Button>
            : <span className="text-sm font-medium">{label}</span>}
          <div className="flex flex-wrap gap-1">
            {printFlags.map(([key, title]) => node.print?.[key] && <Badge key={key}>
              {t(typeof node.print[key] === 'string' ? 'builder.hideInPrintRule' : title)}
            </Badge>)}
          </div>
        </li>
      })}
    </ul>
  </section>
}

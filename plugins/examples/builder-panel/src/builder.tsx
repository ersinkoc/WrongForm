import { defineBuilder } from '@wrongform/plugin-sdk/client'
import type { BuilderPanelProps } from '@wrongform/plugin-sdk/client'

function overview({ schema, pageId, locale }: BuilderPanelProps) {
  const pageIndex = schema.pages.findIndex(page => page.id === pageId)
  const count = schema.pages[pageIndex]?.children.length ?? 0
  const turkish = locale.toLowerCase().split('-')[0] === 'tr'
  const number = new Intl.NumberFormat(turkish ? 'tr' : 'en')
  return <dl>
    <dt>{turkish ? 'Etkin sayfa' : 'Active page'}</dt>
    <dd>{number.format(pageIndex + 1)} / {number.format(schema.pages.length)}</dd>
    <dt>{turkish ? 'Sayfadaki öğeler' : 'Items on this page'}</dt>
    <dd>{number.format(count)}</dd>
  </dl>
}

function selectionSummary({ selection, schema, locale }: BuilderPanelProps) {
  const turkish = locale.toLowerCase().split('-')[0] === 'tr'
  const nodes = selection.flatMap(id => schema.nodes[id] ? [schema.nodes[id]] : [])
  const label = (text: Readonly<Record<string, string>>) => text[locale] || text[turkish ? 'tr' : 'en'] || Object.values(text)[0]
  return <div>
    <p>{turkish ? `Seçili öğe: ${nodes.length}` : `Selected items: ${nodes.length}`}</p>
    {!!nodes.length && <ul>{nodes.map(node => <li key={node.id}>{node.label && label(node.label) || node.id}</li>)}</ul>}
  </div>
}

export default defineBuilder(ctx => {
  ctx.builderPanels.register({ name: 'overview', label: { en: 'Form overview', tr: 'Form özeti' }, area: 'left', component: overview })
  ctx.builderPanels.register({ name: 'selection', label: { en: 'Selection summary', tr: 'Seçim özeti' }, area: 'right', component: selectionSummary })
})
